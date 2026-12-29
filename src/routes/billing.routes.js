import { Router } from "express";
import { z } from "zod";
import { prisma } from "../config/prisma.js";
import { authenticate, requirePermission } from "../middlewares/auth.js";
import { validate, parsePagination, buildMeta, parseDateRangeFilter } from "../middlewares/validate.js";
import { ApiError, asyncHandler, sendSuccess } from "../utils/api-response.js";
import { makeReference } from "../utils/auth.js";
import { toCents, fromCents, money } from "../utils/money.js";
import { serializeInvoice } from "../utils/serializers.js";
import { calculateInvoiceTotals, createInvoiceInTx, addPaymentInTx, decideRefundInTx } from "../services/billing.service.js";
import { writeAudit } from "../services/audit.service.js";
import { notify } from "../services/notification.service.js";
import { emitToRoom } from "../realtime/socket.js";

const router = Router();

const INVOICE_INCLUDE = {
  patient: { include: { user: { select: { id: true, fullName: true, email: true, phone: true, avatar: true } } } },
  branch: { select: { id: true, name: true, code: true } },
  appointment: { select: { id: true, appointmentCode: true, startsAt: true, status: true } },
  order: { select: { id: true, orderCode: true, status: true } },
  createdBy: { select: { id: true, fullName: true } },
  items: true,
  payments: { include: { receivedBy: { select: { id: true, fullName: true } } }, orderBy: { paidAt: "desc" } },
  refunds: { include: { requestedBy: { select: { id: true, fullName: true } }, reviewedBy: { select: { id: true, fullName: true } } }, orderBy: { createdAt: "desc" } },
};

const REFUND_INCLUDE = {
  invoice: { include: INVOICE_INCLUDE },
  payment: true,
  requestedBy: { select: { id: true, fullName: true } },
  reviewedBy: { select: { id: true, fullName: true } },
};

function serializeRefund(refund) {
  if (!refund) return null;
  return {
    ...refund,
    amount: Number(refund.amount),
    payment: refund.payment ? { ...refund.payment, amount: Number(refund.payment.amount) } : refund.payment,
    invoice: refund.invoice ? serializeInvoice(refund.invoice) : refund.invoice,
  };
}

function canAccessInvoice(auth, invoice) {
  if (auth.role === "SUPER_ADMIN") return true;
  if (auth.role === "PATIENT") return auth.patientId === invoice.patientId;
  if (["BRANCH_MANAGER", "RECEPTIONIST", "ACCOUNTANT"].includes(auth.role)) return auth.branchId === invoice.branchId;
  return false;
}

function invoiceBranchScope(req, { requireForSuperAdmin = false } = {}) {
  const auth = req.auth;
  if (auth.role === "SUPER_ADMIN") {
    const requested = req.query.branchId ? String(req.query.branchId) : null;
    if (requireForSuperAdmin && !requested) throw new ApiError(422, "branchId is required");
    return requested;
  }
  if (!auth.branchId) throw new ApiError(403, "Your account is not assigned to a branch");
  if (req.query.branchId && String(req.query.branchId) !== auth.branchId) throw new ApiError(403, "You can only access billing data for your branch");
  return auth.branchId;
}

/* --------------------------------- Invoices -------------------------------- */

router.get("/invoices", authenticate, asyncHandler(async (req, res) => {
  const auth = req.auth;
  const { page, limit, skip } = parsePagination(req.query);
  const where = {};

  if (auth.role === "PATIENT") {
    where.patientId = auth.patientId;
  } else if (["SUPER_ADMIN", "BRANCH_MANAGER", "RECEPTIONIST", "ACCOUNTANT"].includes(auth.role)) {
    const branchId = invoiceBranchScope(req);
    if (branchId) where.branchId = branchId;
    if (req.query.patientId) where.patientId = String(req.query.patientId);
  } else {
    throw new ApiError(403, "You do not have permission to view invoices");
  }

  if (req.query.status) where.status = String(req.query.status).toUpperCase();
  const createdAt = parseDateRangeFilter(req.query);
  if (createdAt) where.createdAt = createdAt;
  if (req.query.search) {
    const q = String(req.query.search).trim();
    where.OR = [
      { invoiceNumber: { contains: q, mode: "insensitive" } },
      { patient: { user: { fullName: { contains: q, mode: "insensitive" } } } },
      { patient: { patientCode: { contains: q, mode: "insensitive" } } },
    ];
  }

  const [items, total] = await Promise.all([
    prisma.invoice.findMany({ where, include: INVOICE_INCLUDE, orderBy: { createdAt: "desc" }, skip, take: limit }),
    prisma.invoice.count({ where }),
  ]);
  sendSuccess(res, { data: items.map(serializeInvoice), meta: buildMeta({ page, limit, total }) });
}));

const createInvoiceSchema = z.object({
  patientId: z.string().uuid(),
  branchId: z.string().uuid().optional(),
  appointmentId: z.string().uuid().optional().nullable(),
  items: z.array(z.object({
    description: z.string().trim().min(1).max(200),
    quantity: z.coerce.number().int().min(1).max(999).optional().default(1),
    unitPrice: z.coerce.number().min(0).max(10000000),
  })).min(1, "At least one invoice item is required"),
  discount: z.coerce.number().min(0).max(10000000).optional().default(0),
});

router.post("/invoices", authenticate, requirePermission("billing.manage"), validate({ body: createInvoiceSchema }), asyncHandler(async (req, res) => {
  const auth = req.auth;
  const body = req.body;
  let branchId = body.branchId || null;
  if (["BRANCH_MANAGER", "RECEPTIONIST", "ACCOUNTANT"].includes(auth.role)) {
    if (!auth.branchId) throw new ApiError(403, "Your account is not assigned to a branch");
    if (branchId && branchId !== auth.branchId) throw new ApiError(403, "You can only create invoices for your own branch");
    branchId = auth.branchId;
  }
  const patient = await prisma.patient.findUnique({ where: { id: body.patientId }, include: { user: true } });
  if (!patient || patient.user.status !== "ACTIVE") throw new ApiError(422, "Patient not found or inactive");
  if (!branchId) branchId = patient.branchId;
  if (!branchId) throw new ApiError(422, "branchId is required");
  const branch = await prisma.branch.findUnique({ where: { id: branchId } });
  if (!branch || !branch.isActive) throw new ApiError(422, "Branch not found or inactive");
  if (body.appointmentId) {
    const appt = await prisma.appointment.findUnique({ where: { id: body.appointmentId } });
    if (!appt || appt.patientId !== patient.id || appt.branchId !== branch.id) throw new ApiError(422, "Appointment does not match patient and branch");
  }

  const invoice = await prisma.$transaction((tx) =>
    createInvoiceInTx(tx, {
      patientId: patient.id,
      branchId,
      appointmentId: body.appointmentId || null,
      items: body.items,
      discount: body.discount,
      createdById: auth.id,
    })
  );
  const full = await prisma.invoice.findUnique({ where: { id: invoice.id }, include: INVOICE_INCLUDE });
  await notify({
    userId: patient.userId,
    title: "Invoice issued",
    message: `Invoice ${invoice.invoiceNumber} for ${Number(invoice.total).toFixed(2)} has been issued at ${branch.name}.`,
    type: "BILLING",
    resourceType: "invoice",
    resourceId: invoice.id,
    channels: ["IN_APP", "EMAIL"],
  });
  await writeAudit({ req, action: "INVOICE_CREATED", resourceType: "Invoice", resourceId: invoice.id, branchId, description: `Invoice ${invoice.invoiceNumber} created`, metadata: { total: Number(invoice.total) } });
  sendSuccess(res, { status: 201, message: "Invoice created", data: serializeInvoice(full) });
}));

router.get("/invoices/:id", authenticate, asyncHandler(async (req, res) => {
  const invoice = await prisma.invoice.findUnique({ where: { id: req.params.id }, include: INVOICE_INCLUDE });
  if (!invoice) throw new ApiError(404, "Invoice not found");
  if (!canAccessInvoice(req.auth, invoice)) throw new ApiError(403, "You do not have access to this invoice");
  sendSuccess(res, { data: serializeInvoice(invoice) });
}));

router.patch("/invoices/:id", authenticate, requirePermission("billing.manage"), validate({
  body: z.object({
    discount: z.coerce.number().min(0).max(10000000).optional(),
    items: z.array(z.object({
      description: z.string().trim().min(1).max(200),
      quantity: z.coerce.number().int().min(1).max(999).optional().default(1),
      unitPrice: z.coerce.number().min(0).max(10000000),
    })).min(1).optional(),
  }),
}), asyncHandler(async (req, res) => {
  const auth = req.auth;
  const invoice = await prisma.invoice.findUnique({ where: { id: req.params.id }, include: { items: true, payments: true, refunds: true } });
  if (!invoice) throw new ApiError(404, "Invoice not found");
  if (!canAccessInvoice(auth, invoice) || auth.role === "PATIENT") throw new ApiError(403, "You cannot modify this invoice");
  if (invoice.status === "CANCELLED") throw new ApiError(409, "Cannot modify a cancelled invoice");
  if (req.body.items && invoice.payments.length > 0) throw new ApiError(409, "Invoice items cannot be changed after payments have been recorded");

  const sourceItems = req.body.items || invoice.items.map((i) => ({ description: i.description, quantity: i.quantity, unitPrice: Number(i.unitPrice) }));
  const discount = req.body.discount !== undefined ? req.body.discount : Number(invoice.discount);
  const totals = calculateInvoiceTotals(sourceItems, discount);
  const paidCents = toCents(invoice.paidAmount);
  if (totals.totalCents < paidCents) throw new ApiError(422, "Updated total cannot be less than the amount already paid");
  const balanceCents = totals.totalCents - paidCents;
  const status = paidCents <= 0 ? "UNPAID" : balanceCents === 0 ? "PAID" : "PARTIAL";

  const updated = await prisma.$transaction(async (tx) => {
    if (req.body.items) {
      await tx.invoiceItem.deleteMany({ where: { invoiceId: invoice.id } });
      await tx.invoiceItem.createMany({
        data: totals.normalizedItems.map((i) => ({
          invoiceId: invoice.id,
          description: i.description,
          quantity: i.quantity,
          unitPrice: fromCents(i.unitPriceCents),
          total: fromCents(i.totalCents),
        })),
      });
    }
    return tx.invoice.update({
      where: { id: invoice.id },
      data: {
        subtotal: fromCents(totals.subtotalCents),
        discount: fromCents(totals.discountCents),
        total: fromCents(totals.totalCents),
        balance: fromCents(balanceCents),
        status,
      },
      include: INVOICE_INCLUDE,
    });
  });
  await writeAudit({ req, action: "INVOICE_UPDATED", resourceType: "Invoice", resourceId: invoice.id, branchId: invoice.branchId, description: `Invoice ${invoice.invoiceNumber} updated`, metadata: { discount, total: totals.totalCents / 100 } });
  sendSuccess(res, { message: "Invoice updated", data: serializeInvoice(updated) });
}));

/* --------------------------------- Payments -------------------------------- */

router.post("/invoices/:id/payments", authenticate, requirePermission("billing.manage"), validate({
  body: z.object({
    amount: z.coerce.number().positive("Amount must be greater than zero").max(10000000),
    method: z.enum(["CASH", "CARD", "BKASH", "NAGAD", "BANK"]),
    note: z.string().trim().max(500).optional().default(""),
    idempotencyKey: z.string().trim().max(120).optional(),
  }),
}), asyncHandler(async (req, res) => {
  const auth = req.auth;
  const invoice = await prisma.invoice.findUnique({ where: { id: req.params.id }, include: { branch: true, patient: { include: { user: { select: { id: true } } } } } });
  if (!invoice) throw new ApiError(404, "Invoice not found");
  if (!canAccessInvoice(auth, invoice) || auth.role === "PATIENT") throw new ApiError(403, "You cannot record payments for this invoice");
  const idempotencyKey = req.header("Idempotency-Key") || req.body.idempotencyKey || null;

  const result = await prisma.$transaction((tx) =>
    addPaymentInTx(tx, {
      invoiceId: invoice.id,
      amount: req.body.amount,
      method: req.body.method,
      note: req.body.note,
      receivedById: auth.id,
      idempotencyKey,
    })
  );

  if (!result.duplicate) {
    await notify({
      userId: invoice.patient.user.id,
      title: "Payment received",
      message: `Payment of ${req.body.amount.toFixed(2)} received for invoice ${invoice.invoiceNumber}. Remaining balance: ${Number(result.invoice.balance).toFixed(2)}.`,
      type: "BILLING",
      resourceType: "invoice",
      resourceId: invoice.id,
    });
    await writeAudit({
      req,
      action: "PAYMENT_RECORDED",
      resourceType: "Payment",
      resourceId: result.payment.id,
      branchId: invoice.branchId,
      description: `Payment ${result.payment.paymentNumber} of ${req.body.amount.toFixed(2)} recorded for invoice ${invoice.invoiceNumber}`,
      metadata: { invoiceId: invoice.id, method: req.body.method },
    });
    emitToRoom(`branch:${invoice.branchId}`, "invoice:updated", { invoiceId: invoice.id, status: result.invoice.status });
  }

  sendSuccess(res, {
    status: result.duplicate ? 200 : 201,
    message: result.duplicate ? "Payment already recorded (idempotent replay)" : "Payment recorded",
    data: {
      payment: { ...result.payment, amount: Number(result.payment.amount) },
      invoice: serializeInvoice(result.invoice),
    },
  });
}));

/* --------------------------------- Refunds --------------------------------- */

router.post("/invoices/:id/refunds", authenticate, requirePermission("billing.manage"), validate({
  body: z.object({
    amount: z.coerce.number().positive("Refund amount must be greater than zero").max(10000000),
    reason: z.string().trim().min(3, "Reason is required").max(500),
    paymentId: z.string().uuid().optional().nullable(),
  }),
}), asyncHandler(async (req, res) => {
  const auth = req.auth;
  const invoice = await prisma.invoice.findUnique({ where: { id: req.params.id }, include: { patient: { include: { user: { select: { id: true } } } } } });
  if (!invoice) throw new ApiError(404, "Invoice not found");
  if (!canAccessInvoice(auth, invoice) || auth.role === "PATIENT") throw new ApiError(403, "You cannot request refunds for this invoice");
  if (toCents(req.body.amount) > toCents(invoice.paidAmount)) {
    throw new ApiError(422, `Refund exceeds the paid amount (${Number(invoice.paidAmount).toFixed(2)})`);
  }
  if (req.body.paymentId) {
    const payment = await prisma.payment.findUnique({ where: { id: req.body.paymentId } });
    if (!payment || payment.invoiceId !== invoice.id) throw new ApiError(422, "Payment does not belong to this invoice");
  }
  const refund = await prisma.refund.create({
    data: {
      refundNumber: makeReference("RFD"),
      invoiceId: invoice.id,
      paymentId: req.body.paymentId || null,
      amount: money(req.body.amount),
      reason: req.body.reason,
      status: "REQUESTED",
      requestedById: auth.id,
    },
  });
  await writeAudit({ req, action: "REFUND_REQUESTED", resourceType: "Refund", resourceId: refund.id, branchId: invoice.branchId, description: `Refund ${refund.refundNumber} requested for ${Number(refund.amount).toFixed(2)} on invoice ${invoice.invoiceNumber}` });
  await notify({
    userId: invoice.patient.user.id,
    title: "Refund request received",
    message: `A refund request of ${Number(refund.amount).toFixed(2)} has been submitted for invoice ${invoice.invoiceNumber}.`,
    type: "BILLING",
    resourceType: "invoice",
    resourceId: invoice.id,
  });
  sendSuccess(res, { status: 201, message: "Refund request submitted", data: { ...refund, amount: Number(refund.amount) } });
}));

router.get("/refunds", authenticate, requirePermission("billing.manage"), asyncHandler(async (req, res) => {
  const auth = req.auth;
  const { page, limit, skip } = parsePagination(req.query);
  const where = {};
  if (auth.role === "SUPER_ADMIN") {
    if (req.query.branchId) where.invoice = { branchId: String(req.query.branchId) };
  } else {
    if (!auth.branchId) throw new ApiError(403, "Your account is not assigned to a branch");
    where.invoice = { branchId: auth.branchId };
  }
  if (req.query.status) where.status = String(req.query.status).toUpperCase();
  const [items, total] = await Promise.all([
    prisma.refund.findMany({ where, include: REFUND_INCLUDE, orderBy: { createdAt: "desc" }, skip, take: limit }),
    prisma.refund.count({ where }),
  ]);
  sendSuccess(res, { data: items.map(serializeRefund), meta: buildMeta({ page, limit, total }) });
}));

async function loadRefundForDecision(req) {
  const refund = await prisma.refund.findUnique({ where: { id: req.params.id }, include: { invoice: true } });
  if (!refund) throw new ApiError(404, "Refund not found");
  const auth = req.auth;
  if (auth.role !== "SUPER_ADMIN" && refund.invoice.branchId !== auth.branchId) {
    throw new ApiError(403, "You can only process refunds for your own branch");
  }
  return refund;
}

router.post("/refunds/:id/approve", authenticate, requirePermission("billing.manage"), validate({
  body: z.object({ note: z.string().trim().max(500).optional().default("") }),
}), asyncHandler(async (req, res) => {
  const refund = await loadRefundForDecision(req);
  if (refund.status !== "REQUESTED") throw new ApiError(409, `Refund has already been ${refund.status.toLowerCase()}`);
  const result = await prisma.$transaction((tx) => decideRefundInTx(tx, { refundId: refund.id, approve: true, note: req.body.note, reviewerId: req.auth.id }));
  const invoice = await prisma.invoice.findUnique({ where: { id: result.invoice.id }, include: INVOICE_INCLUDE });
  const fullRefund = await prisma.refund.findUnique({ where: { id: refund.id }, include: REFUND_INCLUDE });
  const patientUserId = invoice.patient.user.id;
  await notify({
    userId: patientUserId,
    title: "Refund completed",
    message: `Refund ${refund.refundNumber} of ${Number(refund.amount).toFixed(2)} has been processed for invoice ${invoice.invoiceNumber}.`,
    type: "BILLING",
    resourceType: "invoice",
    resourceId: invoice.id,
  });
  await writeAudit({ req, action: "REFUND_COMPLETED", resourceType: "Refund", resourceId: refund.id, branchId: invoice.branchId, description: `Refund ${refund.refundNumber} completed`, metadata: { amount: Number(refund.amount) } });
  emitToRoom(`branch:${invoice.branchId}`, "invoice:updated", { invoiceId: invoice.id, status: invoice.status });
  sendSuccess(res, { message: "Refund approved and completed", data: { refund: serializeRefund(fullRefund), invoice: serializeInvoice(invoice) } });
}));

router.post("/refunds/:id/reject", authenticate, requirePermission("billing.manage"), validate({
  body: z.object({ note: z.string().trim().max(500).optional().default("") }),
}), asyncHandler(async (req, res) => {
  const refund = await loadRefundForDecision(req);
  if (refund.status !== "REQUESTED") throw new ApiError(409, `Refund has already been ${refund.status.toLowerCase()}`);
  const result = await prisma.$transaction((tx) => decideRefundInTx(tx, { refundId: refund.id, approve: false, note: req.body.note, reviewerId: req.auth.id }));
  const fullRefund = await prisma.refund.findUnique({ where: { id: refund.id }, include: REFUND_INCLUDE });
  await writeAudit({ req, action: "REFUND_REJECTED", resourceType: "Refund", resourceId: refund.id, branchId: refund.invoice.branchId, description: `Refund ${refund.refundNumber} rejected` });
  sendSuccess(res, { message: "Refund rejected", data: { refund: serializeRefund(fullRefund) } });
}));

export default router;
