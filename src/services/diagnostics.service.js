import { ApiError } from "../utils/api-response.js";
import { makeReference } from "../utils/auth.js";
import { toCents, fromCents } from "../utils/money.js";
import { createInvoiceInTx } from "./billing.service.js";

/**
 * Create a diagnostic order (and its UNPAID invoice) inside an existing transaction.
 * Used by both walk-in order creation and consultation completion.
 */
export async function createDiagnosticOrderInTx(
  tx,
  { patientId, branchId, doctorId = null, consultationId = null, appointmentId = null, testIds = [], notes = "", createdByUserId = null, createInvoice = true }
) {
  const uniqueIds = [...new Set(testIds.filter(Boolean))];
  if (!uniqueIds.length) throw new ApiError(422, "At least one diagnostic test is required");

  const tests = await tx.diagnosticTest.findMany({ where: { id: { in: uniqueIds }, isActive: true } });
  if (tests.length !== uniqueIds.length) {
    throw new ApiError(422, "One or more selected diagnostic tests are invalid or inactive");
  }
  const orderedTests = uniqueIds.map((id) => tests.find((t) => t.id === id));
  const totalCents = orderedTests.reduce((sum, test) => sum + toCents(test.price), 0);

  const order = await tx.diagnosticOrder.create({
    data: {
      orderCode: makeReference("ORD"),
      patientId,
      branchId,
      doctorId,
      consultationId,
      appointmentId,
      notes,
      totalAmount: fromCents(totalCents),
      status: "REQUESTED",
      items: {
        create: orderedTests.map((test) => ({
          testId: test.id,
          price: fromCents(toCents(test.price)),
          status: "REQUESTED",
        })),
      },
    },
    include: { items: { include: { test: { include: { category: true } } } } },
  });

  let invoice = null;
  if (createInvoice) {
    invoice = await createInvoiceInTx(tx, {
      patientId,
      branchId,
      orderId: order.id,
      items: orderedTests.map((test) => ({ description: `Diagnostic: ${test.name}`, quantity: 1, unitPrice: test.price })),
      createdById: createdByUserId,
    });
  }

  return { order, invoice };
}

const ORDER_INCLUDE = {
  patient: { include: { user: { select: { id: true, fullName: true, email: true, phone: true } } } },
  doctor: { include: { user: { select: { id: true, fullName: true } }, specialization: true } },
  branch: { select: { id: true, name: true, code: true, timezone: true } },
  items: { include: { test: { include: { category: true } }, result: true } },
  samples: { include: { collectedBy: { select: { id: true, fullName: true } } } },
  report: { include: { reviewedBy: { select: { id: true, fullName: true } }, revisions: { orderBy: { revisionNo: "desc" } } } },
  invoice: { include: { items: true, payments: true, refunds: true } },
};

export { ORDER_INCLUDE };
