import test from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import { setup, login, as, EMAILS } from "./helpers.js";

test("billing: invoice creation, server-side totals, edits, listing filters and access rules", async () => {
  const { app, prisma, data } = await setup();
  const reception = await login(app, EMAILS.reception);
  const accountant = await login(app, EMAILS.accountant);
  const manager = await login(app, EMAILS.manager);
  const managerGul = await login(app, EMAILS.managerGul);
  const labTech = await login(app, EMAILS.labTech);
  const doctor = await login(app, EMAILS.doctor);
  const fatema = await login(app, EMAILS.patientFatema);
  const rahim = await login(app, EMAILS.patient);

  // Only billing staff can create invoices.
  for (const [who, token] of [["lab tech", labTech], ["doctor", doctor], ["patient", fatema]]) {
    const res = await as(app, token).post("/api/v1/invoices").send({ patientId: data.patients.fatema.id, items: [{ description: "X", unitPrice: 10 }] });
    assert.equal(res.status, 403, `${who} cannot create invoices`);
  }
  assert.equal((await request(app).get("/api/v1/invoices")).status, 401);

  // Validation before mutation.
  const badPayloads = [
    { patientId: data.patients.fatema.id, items: [] },
    { patientId: data.patients.fatema.id, items: [{ description: "X", unitPrice: -10 }] },
    { patientId: data.patients.fatema.id, items: [{ description: "X", unitPrice: 100, quantity: 0 }] },
    { patientId: "00000000-0000-4000-8000-000000000000", items: [{ description: "X", unitPrice: 10 }] },
    { patientId: data.patients.fatema.id, items: [{ description: "X", unitPrice: 100 }], discount: 500 },
  ];
  for (const body of badPayloads) {
    const res = await as(app, reception).post("/api/v1/invoices").send(body);
    assert.ok([422, 409].includes(res.status), `invalid invoice payload should fail (got ${res.status} ${JSON.stringify(res.body)})`);
  }
  // Branch-bound staff cannot create for another branch.
  assert.equal((await as(app, reception).post("/api/v1/invoices").send({ patientId: data.patients.fatema.id, branchId: data.branches.gul.id, items: [{ description: "X", unitPrice: 10 }] })).status, 403);
  // Appointment mismatch is rejected.
  assert.equal((await as(app, reception).post("/api/v1/invoices").send({ patientId: data.patients.fatema.id, appointmentId: data.appointments.appt4.id, items: [{ description: "X", unitPrice: 10 }] })).status, 422);

  // Totals are computed server-side in minor units: 2 × 300.50 + 1 × 100 − 51 = 650.00.
  const created = await as(app, reception).post("/api/v1/invoices").send({
    patientId: data.patients.fatema.id,
    items: [
      { description: "Dressing change", quantity: 2, unitPrice: 300.5 },
      { description: "Injection", unitPrice: 100 },
    ],
    discount: 51,
  });
  assert.equal(created.status, 201);
  const inv = created.body.data;
  assert.equal(inv.invoiceNumber.startsWith("INV-"), true);
  assert.equal(inv.branchId, data.branches.dhk.id, "branch defaults to the staff member's branch");
  assert.equal(inv.subtotal, 701);
  assert.equal(inv.discount, 51);
  assert.equal(inv.total, 650);
  assert.equal(inv.paidAmount, 0);
  assert.equal(inv.balance, 650);
  assert.equal(inv.status, "UNPAID");
  assert.equal(inv.items.length, 2);
  assert.equal(inv.items.find((i) => i.description === "Dressing change").total, 601);
  assert.equal(inv.patient.id, data.patients.fatema.id);
  assert.ok(inv.createdBy.fullName);
  assert.ok(await prisma.notification.findFirst({ where: { userId: data.patients.fatema.userId, title: "Invoice issued", resourceId: inv.id } }));
  assert.ok(await prisma.auditLog.findFirst({ where: { action: "INVOICE_CREATED", resourceId: inv.id } }));

  // Accountant and manager can create too; Gulshan manager creates in Gulshan by default.
  const accInv = await as(app, accountant).post("/api/v1/invoices").send({ patientId: data.patients.fatema.id, items: [{ description: "Follow-up", unitPrice: 500 }] });
  assert.equal(accInv.status, 201);
  assert.equal(accInv.body.data.branchId, data.branches.dhk.id);
  const gulInv = await as(app, managerGul).post("/api/v1/invoices").send({ patientId: data.patients.karim.id, items: [{ description: "Gulshan consult", unitPrice: 900 }] });
  assert.equal(gulInv.status, 201);
  assert.equal(gulInv.body.data.branchId, data.branches.gul.id);

  // Editing: discounts can be changed until payments exist; totals recomputed.
  const patch1 = await as(app, reception).patch(`/api/v1/invoices/${inv.id}`).send({ discount: 101 });
  assert.equal(patch1.status, 200);
  assert.equal(patch1.body.data.total, 600);
  assert.equal(patch1.body.data.balance, 600);
  const patchItems = await as(app, reception).patch(`/api/v1/invoices/${inv.id}`).send({ items: [{ description: "Consultation", unitPrice: 400 }, { description: "Nebulisation", quantity: 2, unitPrice: 150 }], discount: 0 });
  assert.equal(patchItems.status, 200);
  assert.equal(patchItems.body.data.subtotal, 700);
  assert.equal(patchItems.body.data.total, 700);
  assert.equal(patchItems.body.data.items.length, 2);
  assert.equal((await as(app, reception).patch(`/api/v1/invoices/${inv.id}`).send({ discount: 1000 })).status, 422);
  // Lab tech / patient cannot edit; reception cannot edit another branch's invoice.
  assert.equal((await as(app, labTech).patch(`/api/v1/invoices/${inv.id}`).send({ discount: 0 })).status, 403);
  assert.equal((await as(app, fatema).patch(`/api/v1/invoices/${inv.id}`).send({ discount: 0 })).status, 403);
  assert.equal((await as(app, reception).patch(`/api/v1/invoices/${gulInv.body.data.id}`).send({ discount: 0 })).status, 403);
  // Paid invoices with recorded payments cannot have their items changed.
  assert.equal((await as(app, reception).patch(`/api/v1/invoices/${data.invoices.invoice1.id}`).send({ items: [{ description: "Cheaper", unitPrice: 100 }] })).status, 409);
  // Partial invoice cannot be discounted below what was already paid.
  assert.equal((await as(app, reception).patch(`/api/v1/invoices/${data.invoices.invoice5.id}`).send({ discount: 800 })).status, 403, "branch mismatch comes first");
  const gulPartialDiscount = await as(app, accountant).patch(`/api/v1/invoices/${data.invoices.invoice5.id}`).send({ discount: 800 });
  assert.equal(gulPartialDiscount.status, 403, "accountant is Dhanmondi-bound");
  const gulManagerPatch = await as(app, managerGul).patch(`/api/v1/invoices/${data.invoices.invoice5.id}`).send({ discount: 800 });
  assert.equal(gulManagerPatch.status, 422, "resulting total 300 is below the 500 already paid");

  // Listing is scoped & filterable.
  const dhkList = await as(app, reception).get("/api/v1/invoices").query({ limit: 50 });
  assert.equal(dhkList.status, 200);
  assert.ok(dhkList.body.data.length >= 7, "5 seeded Dhanmondi invoices + the 2 created in this test");
  assert.ok(dhkList.body.data.every((i) => i.branchId === data.branches.dhk.id));
  assert.ok(!dhkList.body.data.some((i) => i.id === data.invoices.invoice5.id));
  const filtered = await as(app, reception).get("/api/v1/invoices").query({ status: "UNPAID", search: "Fatema", limit: 50 });
  assert.ok(filtered.body.data.length >= 3);
  assert.ok(filtered.body.data.every((i) => i.status === "UNPAID" && /fatema/i.test(i.patient.user.fullName)));
  const allAdmin = await as(app, await login(app, EMAILS.admin)).get("/api/v1/invoices").query({ limit: 100 });
  assert.ok(allAdmin.body.data.some((i) => i.id === data.invoices.invoice5.id));
  const gulOnly = await as(app, managerGul).get("/api/v1/invoices").query({ limit: 50 });
  assert.ok(gulOnly.body.data.length >= 2);
  assert.ok(gulOnly.body.data.every((i) => i.branchId === data.branches.gul.id));
  assert.equal((await as(app, reception).get("/api/v1/invoices").query({ branchId: data.branches.gul.id })).status, 403);

  // Patient views only their own invoices, read-only.
  const fatemaList = await as(app, fatema).get("/api/v1/invoices").query({ limit: 50 });
  assert.ok(fatemaList.body.data.length >= 4, "2 seeded + 2 created in this test");
  assert.ok(fatemaList.body.data.every((i) => i.patientId === data.patients.fatema.id));
  assert.ok(!fatemaList.body.data.some((i) => i.id === data.invoices.invoice1.id));
  assert.equal((await as(app, fatema).get(`/api/v1/invoices/${inv.id}`)).status, 200);
  assert.equal((await as(app, fatema).get(`/api/v1/invoices/${data.invoices.invoice1.id}`)).status, 403);
  assert.equal((await as(app, rahim).get(`/api/v1/invoices/${inv.id}`)).status, 403);
  assert.equal((await as(app, labTech).get(`/api/v1/invoices/${inv.id}`)).status, 403);
});

test("billing: payments validate, update statuses, are idempotent and serialise concurrency", async () => {
  const { app, prisma, data } = await setup();
  const reception = await login(app, EMAILS.reception);
  const accountant = await login(app, EMAILS.accountant);
  const labTech = await login(app, EMAILS.labTech);
  const fatema = await login(app, EMAILS.patientFatema);
  const invoice3 = data.invoices.invoice3; // UNPAID, total 1000, Fatema, Dhanmondi
  const invoice4 = data.invoices.invoice4; // UNPAID, total 750, Fatema, Dhanmondi
  const invoice1 = data.invoices.invoice1; // PAID, total 800

  // Guards.
  for (const [who, token] of [["patient", fatema], ["lab tech", labTech]]) {
    assert.equal((await as(app, token).post(`/api/v1/invoices/${invoice3.id}/payments`).send({ amount: 100, method: "CASH" })).status, 403, `${who} cannot record payments`);
  }
  assert.equal((await as(app, reception).post("/api/v1/invoices/00000000-0000-4000-8000-000000000000/payments").send({ amount: 100, method: "CASH" })).status, 404);
  // Body validation.
  for (const body of [{ amount: 0, method: "CASH" }, { amount: -5, method: "CASH" }, { amount: 100, method: "BITCOIN" }, { amount: "abc", method: "CASH" }]) {
    assert.equal((await as(app, reception).post(`/api/v1/invoices/${invoice3.id}/payments`).send(body)).status, 422);
  }
  // Overpayment and paying a fully paid invoice.
  assert.equal((await as(app, reception).post(`/api/v1/invoices/${invoice3.id}/payments`).send({ amount: 1000.01, method: "CASH" })).status, 422);
  assert.equal((await as(app, reception).post(`/api/v1/invoices/${invoice1.id}/payments`).send({ amount: 1, method: "CASH" })).status, 409);

  // Partial payment.
  const p1 = await as(app, reception).post(`/api/v1/invoices/${invoice3.id}/payments`).send({ amount: 400, method: "CASH", note: "First instalment" });
  assert.equal(p1.status, 201);
  assert.equal(p1.body.data.payment.amount, 400);
  assert.equal(p1.body.data.payment.status, "COMPLETED");
  assert.equal(p1.body.data.invoice.status, "PARTIAL");
  assert.equal(p1.body.data.invoice.paidAmount, 400);
  assert.equal(p1.body.data.invoice.balance, 600);
  assert.ok(await prisma.notification.findFirst({ where: { userId: data.patients.fatema.userId, title: "Payment received", resourceId: invoice3.id } }));
  assert.ok(await prisma.auditLog.findFirst({ where: { action: "PAYMENT_RECORDED", resourceId: p1.body.data.payment.id } }));
  const afterFirst = await prisma.invoice.findUnique({ where: { id: invoice3.id }, include: { payments: true } });
  assert.equal(Number(afterFirst.paidAmount), 400);
  assert.equal(afterFirst.payments.length, 1);

  // Idempotent replay with the same header key: 200, same payment, no double credit, no duplicate notification/audit.
  const replay = await as(app, reception).post(`/api/v1/invoices/${invoice3.id}/payments`).set("Idempotency-Key", "pay-key-1").send({ amount: 200, method: "BKASH" });
  assert.equal(replay.status, 201);
  const replay2 = await as(app, reception).post(`/api/v1/invoices/${invoice3.id}/payments`).set("Idempotency-Key", "pay-key-1").send({ amount: 200, method: "BKASH" });
  assert.equal(replay2.status, 200);
  assert.equal(replay2.body.data.payment.id, replay.body.data.payment.id);
  assert.equal(replay2.body.message, "Payment already recorded (idempotent replay)");
  assert.equal(replay2.body.data.invoice.paidAmount, 600);
  assert.equal(replay2.body.data.invoice.balance, 400);
  const afterReplay = await prisma.invoice.findUnique({ where: { id: invoice3.id }, include: { payments: true } });
  assert.equal(afterReplay.payments.length, 2);
  assert.equal(afterReplay.payments.filter((p) => p.id === replay.body.data.payment.id).length, 1);
  const notesForKey = await prisma.notification.count({ where: { userId: data.patients.fatema.userId, title: "Payment received", resourceId: invoice3.id } });
  assert.equal(notesForKey, 2, "one notification per real payment, none for the replay");

  // Reusing the same key on a different invoice is a conflict, not a silent replay.
  const conflict = await as(app, accountant).post(`/api/v1/invoices/${invoice4.id}/payments`).set("Idempotency-Key", "pay-key-1").send({ amount: 100, method: "CASH" });
  assert.equal(conflict.status, 409);
  assert.equal(conflict.body.code, "IDEMPOTENCY_CONFLICT");

  // Body idempotency key works as well; full payment turns invoice PAID and an extra payment is refused.
  const bodyKey = await as(app, accountant).post(`/api/v1/invoices/${invoice3.id}/payments`).send({ amount: 400, method: "CARD", idempotencyKey: "pay-key-2" });
  assert.equal(bodyKey.status, 201);
  assert.equal(bodyKey.body.data.invoice.status, "PAID");
  assert.equal(bodyKey.body.data.invoice.balance, 0);
  const bodyKeyReplay = await as(app, accountant).post(`/api/v1/invoices/${invoice3.id}/payments`).send({ amount: 400, method: "CARD", idempotencyKey: "pay-key-2" });
  assert.equal(bodyKeyReplay.status, 200);
  assert.equal(bodyKeyReplay.body.data.payment.id, bodyKey.body.data.payment.id);
  assert.equal((await as(app, reception).post(`/api/v1/invoices/${invoice3.id}/payments`).send({ amount: 1, method: "CASH" })).status, 409);

  // Concurrent same-key retries on invoice4: one real payment, all requests succeed, exactly one row.
  const parallelSameKey = await Promise.all(
    Array.from({ length: 4 }, () =>
      as(app, reception).post(`/api/v1/invoices/${invoice4.id}/payments`).set("Idempotency-Key", "storm-key").send({ amount: 250, method: "NAGAD" })
    )
  );
  assert.deepEqual(parallelSameKey.map((r) => r.status).sort(), [200, 200, 200, 201]);
  assert.equal(new Set(parallelSameKey.map((r) => r.body.data.payment.id)).size, 1);
  assert.ok(parallelSameKey.every((r) => r.body.data.invoice.paidAmount === 250 && r.body.data.invoice.balance === 500 && r.body.data.invoice.status === "PARTIAL"));
  const rows = await prisma.payment.findMany({ where: { idempotencyKey: "storm-key" } });
  assert.equal(rows.length, 1);

  // Concurrent payments with different keys cannot overpay: 4 × 250 against a remaining 500 balance.
  const parallelDistinct = await Promise.all(
    Array.from({ length: 4 }, (_, i) =>
      as(app, reception).post(`/api/v1/invoices/${invoice4.id}/payments`).set("Idempotency-Key", `distinct-${i}`).send({ amount: 250, method: "CASH" })
    )
  );
  assert.equal(parallelDistinct.filter((r) => r.status === 201).length, 2);
  assert.equal(parallelDistinct.filter((r) => r.status === 409 || r.status === 422).length, 2);
  const finalInv = await prisma.invoice.findUnique({ where: { id: invoice4.id }, include: { payments: true } });
  assert.equal(Number(finalInv.paidAmount), 750);
  assert.equal(Number(finalInv.balance), 0);
  assert.equal(finalInv.status, "PAID");
  assert.equal(finalInv.payments.length, 3, "storm-key payment + two real distinct payments");

  // Invoice with payments can no longer have items replaced, but discount above paid amount still allowed if total >= paid.
  const patches = await as(app, reception).patch(`/api/v1/invoices/${invoice4.id}`).send({ items: [{ description: "Replace", unitPrice: 300 }] });
  assert.equal(patches.status, 409);
  assert.equal((await as(app, reception).patch(`/api/v1/invoices/${invoice4.id}`).send({ discount: 1 })).status, 422, "discount cannot push total below paid amount");
});

test("billing: refund request, approval, rejection, full refund and branch scoping", async () => {
  const { app, prisma, data } = await setup();
  const reception = await login(app, EMAILS.reception);
  const receptionGul = await login(app, EMAILS.receptionGul);
  const accountant = await login(app, EMAILS.accountant);
  const admin = await login(app, EMAILS.admin);
  const labTech = await login(app, EMAILS.labTech);
  const rahim = await login(app, EMAILS.patient);
  const fatema = await login(app, EMAILS.patientFatema);
  const refund1 = data.refunds.refund1; // REQUESTED 100 on invoice1 (PAID 800)
  const invoice1 = data.invoices.invoice1;
  const invoice2 = data.invoices.invoice2; // PAID 1300
  const invoice4 = data.invoices.invoice4; // UNPAID 750

  // Listing & permission guards.
  assert.equal((await request(app).get("/api/v1/refunds")).status, 401);
  for (const [who, token] of [["lab tech", labTech], ["patient", rahim]]) {
    assert.equal((await as(app, token).get("/api/v1/refunds")).status, 403, `${who} cannot list refunds`);
    assert.equal((await as(app, token).post(`/api/v1/refunds/${refund1.id}/approve`).send({})).status, 403, `${who} cannot approve refunds`);
    assert.equal((await as(app, token).post(`/api/v1/invoices/${invoice1.id}/refunds`).send({ amount: 10, reason: "Test reason" })).status, 403, `${who} cannot request refunds`);
  }
  const list = await as(app, accountant).get("/api/v1/refunds");
  assert.equal(list.status, 200);
  assert.ok(list.body.data.some((r) => r.id === refund1.id && r.status === "REQUESTED"));
  assert.ok(list.body.data.every((r) => r.invoice.branchId === data.branches.dhk.id));

  // Request validation.
  assert.equal((await as(app, reception).post(`/api/v1/invoices/${invoice1.id}/refunds`).send({ amount: 0, reason: "Zero refund" })).status, 422);
  assert.equal((await as(app, reception).post(`/api/v1/invoices/${invoice1.id}/refunds`).send({ amount: 10, reason: "x" })).status, 422);
  assert.equal((await as(app, reception).post(`/api/v1/invoices/${invoice1.id}/refunds`).send({ amount: 900, reason: "More than paid" })).status, 422);
  const wrongPayment = await as(app, reception).post(`/api/v1/invoices/${invoice1.id}/refunds`).send({ amount: 10, reason: "Wrong payment", paymentId: (await prisma.payment.findFirst({ where: { invoiceId: invoice2.id } })).id });
  assert.equal(wrongPayment.status, 422);
  // Other-branch staff cannot request a refund on a Dhanmondi invoice.
  assert.equal((await as(app, receptionGul).post(`/api/v1/invoices/${invoice1.id}/refunds`).send({ amount: 10, reason: "Cross branch" })).status, 403);

  // Approve seed refund1 → COMPLETED; invoice becomes PARTIAL (700 paid, 100 balance).
  const approved = await as(app, reception).post(`/api/v1/refunds/${refund1.id}/approve`).send({ note: "Approved" });
  assert.equal(approved.status, 200);
  assert.equal(approved.body.data.refund.status, "COMPLETED");
  assert.equal(approved.body.data.invoice.paidAmount, 700);
  assert.equal(approved.body.data.invoice.balance, 100);
  assert.equal(approved.body.data.invoice.status, "PARTIAL");
  const r1 = await prisma.refund.findUnique({ where: { id: refund1.id } });
  assert.equal(r1.status, "COMPLETED");
  assert.ok(r1.reviewedById);
  const inv1 = await prisma.invoice.findUnique({ where: { id: invoice1.id }, include: { payments: true } });
  assert.equal(Number(inv1.paidAmount), 700);
  assert.equal(Number(inv1.balance), 100);
  assert.equal(inv1.status, "PARTIAL");
  assert.equal(inv1.payments.length, 1);
  assert.equal(inv1.payments[0].status, "REFUNDED");
  assert.ok(await prisma.notification.findFirst({ where: { userId: data.patients.rahim.userId, title: "Refund completed", resourceId: invoice1.id } }));
  assert.ok(await prisma.auditLog.findFirst({ where: { action: "REFUND_COMPLETED", resourceId: refund1.id } }));
  assert.equal((await as(app, accountant).post(`/api/v1/refunds/${refund1.id}/approve`).send({})).status, 409);
  assert.equal((await as(app, accountant).post(`/api/v1/refunds/${refund1.id}/reject`).send({})).status, 409);
  // A second refund on the same invoice cannot exceed the remaining paid amount.
  const request2 = await as(app, reception).post(`/api/v1/invoices/${invoice1.id}/refunds`).send({ amount: 700, reason: "Patient requested remaining refund" });
  assert.equal(request2.status, 201);
  assert.equal(request2.body.data.status, "REQUESTED");
  assert.equal(request2.body.data.amount, 700);
  assert.ok(await prisma.auditLog.findFirst({ where: { action: "REFUND_REQUESTED", resourceId: request2.body.data.id } }));
  const approved2 = await as(app, accountant).post(`/api/v1/refunds/${request2.body.data.id}/approve`).send({ note: "Balance refunded" });
  assert.equal(approved2.status, 200);
  assert.equal(approved2.body.data.refund.status, "COMPLETED");
  assert.equal(approved2.body.data.invoice.paidAmount, 0);
  assert.equal(approved2.body.data.invoice.balance, 800);
  assert.equal(approved2.body.data.invoice.status, "REFUNDED");
  assert.equal((await as(app, reception).post(`/api/v1/invoices/${invoice1.id}/refunds`).send({ amount: 1, reason: "Nothing left to refund" })).status, 422);

  // Reject flow on invoice2: invoice untouched, refund REJECTED and reviewable.
  const reqReject = await as(app, reception).post(`/api/v1/invoices/${invoice2.id}/refunds`).send({ amount: 200, reason: "Requested in error" });
  assert.equal(reqReject.status, 201);
  const rejected = await as(app, accountant).post(`/api/v1/refunds/${reqReject.body.data.id}/reject`).send({ note: "Outside refund window" });
  assert.equal(rejected.status, 200);
  assert.equal(rejected.body.data.refund.status, "REJECTED");
  assert.ok(rejected.body.data.refund.reviewedById);
  const inv2 = await prisma.invoice.findUnique({ where: { id: invoice2.id } });
  assert.equal(Number(inv2.paidAmount), 1300);
  assert.equal(inv2.status, "PAID");
  assert.equal((await as(app, accountant).post(`/api/v1/refunds/${reqReject.body.data.id}/approve`).send({})).status, 409);
  const rejectedList = await as(app, accountant).get("/api/v1/refunds").query({ status: "REJECTED" });
  assert.ok(rejectedList.body.data.some((r) => r.id === reqReject.body.data.id));

  // Full refund on invoice4: pay 750, request 750, approve as Gulshan-bound? no — invoice4 is Dhanmondi, admin can approve any branch.
  const payFull = await as(app, reception).post(`/api/v1/invoices/${invoice4.id}/payments`).send({ amount: 750, method: "CASH" });
  assert.equal(payFull.status, 201);
  const reqFull = await as(app, reception).post(`/api/v1/invoices/${invoice4.id}/refunds`).send({ amount: 750, reason: "Service not rendered", paymentId: payFull.body.data.payment.id });
  assert.equal(reqFull.status, 201);
  // Dhanmondi accountant handles it; super admin sees all branches.
  const fullApprove = await as(app, admin).post(`/api/v1/refunds/${reqFull.body.data.id}/approve`).send({ note: "Full refund approved by admin" });
  assert.equal(fullApprove.status, 200);
  assert.equal(fullApprove.body.data.refund.status, "COMPLETED");
  assert.equal(fullApprove.body.data.refund.paymentId, payFull.body.data.payment.id);
  assert.equal(fullApprove.body.data.invoice.status, "REFUNDED");
  assert.equal(fullApprove.body.data.invoice.paidAmount, 0);
  assert.equal((await as(app, admin).get("/api/v1/refunds").query({ branchId: data.branches.gul.id })).body.data.every((r) => r.invoice.branchId === data.branches.gul.id), true);
  // Patients can read the updated refunded/partial invoice through their own invoice endpoints.
  const fatemaInv = await as(app, fatema).get(`/api/v1/invoices/${invoice4.id}`);
  assert.equal(fatemaInv.status, 200);
  assert.equal(fatemaInv.body.data.status, "REFUNDED");
  assert.equal(fatemaInv.body.data.refunds.length >= 1, true);
});
