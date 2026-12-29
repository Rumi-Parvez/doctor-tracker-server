import { prisma } from "../config/prisma.js";
import { ApiError } from "../utils/api-response.js";
import { toCents, fromCents, decToNumber } from "../utils/money.js";
import { makeReference } from "../utils/auth.js";

export function calculateInvoiceTotals(items = [], discount = 0) {
  let subtotalCents = 0;
  const normalizedItems = items.map((item) => {
    const quantity = Math.max(1, Number.parseInt(item.quantity, 10) || 1);
    const unitCents = toCents(item.unitPrice);
    if (unitCents < 0) throw new ApiError(422, "Item price cannot be negative");
    const totalCents = unitCents * quantity;
    subtotalCents += totalCents;
    return {
      description: String(item.description || "Item").trim().slice(0, 200),
      quantity,
      unitPriceCents: unitCents,
      totalCents,
    };
  });
  const discountCents = Math.max(0, toCents(discount));
  if (discountCents > subtotalCents) throw new ApiError(422, "Discount cannot exceed subtotal");
  const totalCents = subtotalCents - discountCents;
  return { normalizedItems, subtotalCents, discountCents, totalCents };
}

export async function createInvoiceInTx(tx, { patientId, branchId, appointmentId = null, orderId = null, items, discount = 0, createdById = null }) {
  const { normalizedItems, subtotalCents, discountCents, totalCents } = calculateInvoiceTotals(items, discount);
  if (!normalizedItems.length) throw new ApiError(422, "Invoice must contain at least one item");
  return tx.invoice.create({
    data: {
      invoiceNumber: makeReference("INV"),
      patientId,
      branchId,
      appointmentId,
      orderId,
      subtotal: fromCents(subtotalCents),
      discount: fromCents(discountCents),
      total: fromCents(totalCents),
      paidAmount: fromCents(0),
      balance: fromCents(totalCents),
      status: "UNPAID",
      createdById,
      items: {
        create: normalizedItems.map((i) => ({
          description: i.description,
          quantity: i.quantity,
          unitPrice: fromCents(i.unitPriceCents),
          total: fromCents(i.totalCents),
        })),
      },
    },
    include: { items: true, payments: true, refunds: true },
  });
}

/**
 * Record a payment idempotently inside an open transaction.
 * Locks the invoice row to serialise concurrent payments.
 */
export async function addPaymentInTx(tx, { invoiceId, amount, method, note = "", receivedById = null, idempotencyKey = null }) {
  // Lock the invoice first so concurrent retries with the same idempotency key serialise,
  // and check for an existing payment only after the lock is held.
  await tx.$queryRaw`SELECT "id" FROM "Invoice" WHERE "id" = ${invoiceId} FOR UPDATE`;
  const invoice = await tx.invoice.findUnique({ where: { id: invoiceId }, include: { items: true, payments: true, refunds: true } });
  if (!invoice) throw new ApiError(404, "Invoice not found");
  if (invoice.status === "CANCELLED") throw new ApiError(409, "Cannot pay a cancelled invoice");

  if (idempotencyKey) {
    const existing = await tx.payment.findUnique({ where: { idempotencyKey } });
    if (existing) {
      if (existing.invoiceId !== invoiceId) {
        throw new ApiError(409, "Idempotency key was already used for a different invoice", null, "IDEMPOTENCY_CONFLICT");
      }
      return { payment: existing, invoice, duplicate: true };
    }
  }

  const amountCents = toCents(amount);
  if (amountCents <= 0) throw new ApiError(422, "Payment amount must be greater than zero");
  const balanceCents = toCents(invoice.balance);
  if (balanceCents <= 0) throw new ApiError(409, "Invoice is already fully paid");
  if (amountCents > balanceCents) {
    throw new ApiError(422, `Payment exceeds outstanding balance of ${(balanceCents / 100).toFixed(2)}`);
  }

  const paidCents = toCents(invoice.paidAmount);
  const newPaidCents = paidCents + amountCents;
  const newBalanceCents = balanceCents - amountCents;

  const payment = await tx.payment.create({
    data: {
      paymentNumber: makeReference("PAY"),
      invoiceId,
      amount: fromCents(amountCents),
      method,
      idempotencyKey: idempotencyKey || null,
      receivedById,
      note,
    },
  });

  const updated = await tx.invoice.update({
    where: { id: invoiceId },
    data: {
      paidAmount: fromCents(newPaidCents),
      balance: fromCents(newBalanceCents),
      status: newBalanceCents === 0 ? "PAID" : "PARTIAL",
    },
    include: { items: true, payments: true, refunds: true },
  });

  return { payment, invoice: updated, duplicate: false };
}

export async function decideRefundInTx(tx, { refundId, approve, note = "", reviewerId }) {
  await tx.$queryRaw`SELECT "id" FROM "Refund" WHERE "id" = ${refundId} FOR UPDATE`;
  const refund = await tx.refund.findUnique({ where: { id: refundId } });
  if (!refund) throw new ApiError(404, "Refund not found");
  if (refund.status !== "REQUESTED") throw new ApiError(409, "Refund has already been processed");

  if (!approve) {
    const rejected = await tx.refund.update({
      where: { id: refundId },
      data: { status: "REJECTED", reviewedById: reviewerId, reviewedAt: new Date() },
    });
    return { refund: rejected };
  }

  await tx.$queryRaw`SELECT "id" FROM "Invoice" WHERE "id" = ${refund.invoiceId} FOR UPDATE`;
  const invoice = await tx.invoice.findUnique({
    where: { id: refund.invoiceId },
    include: { items: true, payments: true, refunds: true },
  });
  if (!invoice) throw new ApiError(404, "Invoice not found");

  const refundCents = toCents(refund.amount);
  const paidCents = toCents(invoice.paidAmount);
  if (refundCents > paidCents) {
    throw new ApiError(422, `Refund exceeds the paid amount (${(paidCents / 100).toFixed(2)})`);
  }

  const newPaidCents = paidCents - refundCents;
  const totalCents = toCents(invoice.total);
  const newBalanceCents = totalCents - newPaidCents;
  const newStatus = newPaidCents <= 0 ? "REFUNDED" : newBalanceCents > 0 ? "PARTIAL" : "PAID";

  const completed = await tx.refund.update({
    where: { id: refundId },
    data: { status: "COMPLETED", reviewedById: reviewerId, reviewedAt: new Date() },
  });

  if (refund.paymentId) {
    await tx.payment.update({ where: { id: refund.paymentId }, data: { status: "REFUNDED" } });
  }

  const updatedInvoice = await tx.invoice.update({
    where: { id: invoice.id },
    data: {
      paidAmount: fromCents(newPaidCents),
      balance: fromCents(newBalanceCents),
      status: newStatus,
    },
    include: { items: true, payments: true, refunds: true },
  });

  return { refund: completed, invoice: updatedInvoice, note };
}

export { prisma };
