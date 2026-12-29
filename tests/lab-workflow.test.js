import test from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import { setup, login, as, EMAILS } from "./helpers.js";

test("diagnostics: catalogue is public, staff can manage tests, and duplicate/invalid input is rejected", async () => {
  const { app, data } = await setup();
  const admin = await login(app, EMAILS.admin);
  const manager = await login(app, EMAILS.manager);
  const reception = await login(app, EMAILS.reception);
  const labTech = await login(app, EMAILS.labTech);

  const catalog = await request(app).get("/api/v1/diagnostics/catalog");
  assert.equal(catalog.status, 200);
  assert.equal(catalog.body.data.length, 6);
  const allTests = catalog.body.data.flatMap((c) => c.tests);
  assert.equal(allTests.length, 20);
  assert.ok(allTests.every((t) => typeof t.price === "number"));
  const cbc = allTests.find((t) => t.code === "CBC");
  assert.equal(cbc.price, 500);
  const heme = catalog.body.data.find((c) => c.tests.some((t) => t.code === "CBC"));
  assert.equal(heme.name, "Hematology");
  assert.ok(catalog.body.data.every((c) => c.tests.every((t) => t.isActive !== false)));

  // Only super admin / branch managers manage the catalogue.
  const catId = catalog.body.data[0].id;
  assert.equal((await as(app, reception).post("/api/v1/diagnostics/tests").send({ categoryId: catId, code: "ZZ", name: "Zed", price: 10 })).status, 403);
  assert.equal((await as(app, labTech).post("/api/v1/diagnostics/categories").send({ name: "Nope" })).status, 403);
  assert.equal((await as(app, reception).patch(`/api/v1/diagnostics/tests/${cbc.id}`).send({ price: 1 })).status, 403);

  // Manager creates a category and test (code normalised to uppercase).
  const newCat = await as(app, manager).post("/api/v1/diagnostics/categories").send({ name: "Molecular Lab", description: "PCR based tests" });
  assert.equal(newCat.status, 201);
  assert.equal(newCat.body.data.slug, "molecular-lab");
  const newTest = await as(app, manager).post("/api/v1/diagnostics/tests").send({ categoryId: newCat.body.data.id, code: "pcr-dengue", name: "Dengue PCR", price: 1500, turnaroundHours: 12 });
  assert.equal(newTest.status, 201);
  assert.equal(newTest.body.data.code, "PCR-DENGUE");
  assert.equal(newTest.body.data.price, 1500);
  // Duplicate code → 409; invalid payloads → 422.
  assert.equal((await as(app, manager).post("/api/v1/diagnostics/tests").send({ categoryId: newCat.body.data.id, code: "PCR-DENGUE", name: "Duplicate", price: 100 })).status, 409);
  assert.equal((await as(app, manager).post("/api/v1/diagnostics/tests").send({ categoryId: newCat.body.data.id, code: "X", name: "X", price: -5 })).status, 422);
  assert.equal((await as(app, manager).post("/api/v1/diagnostics/tests").send({ categoryId: "00000000-0000-4000-8000-000000000000", code: "NOCAT", name: "No category", price: 10 })).status, 422);
  // Update price and deactivate; public catalogue hides inactive tests, staff "all=true" shows them.
  const updated = await as(app, manager).patch(`/api/v1/diagnostics/tests/${newTest.body.data.id}`).send({ price: 1750, isActive: false });
  assert.equal(updated.status, 200);
  assert.equal(updated.body.data.price, 1750);
  assert.equal(updated.body.data.isActive, false);
  const publicAfter = await request(app).get("/api/v1/diagnostics/catalog");
  assert.ok(!publicAfter.body.data.flatMap((c) => c.tests).some((t) => t.code === "PCR-DENGUE"));
  const managerAll = await as(app, manager).get("/api/v1/diagnostics/catalog").query({ all: "true" });
  assert.ok(managerAll.body.data.flatMap((c) => c.tests).some((t) => t.code === "PCR-DENGUE" && t.isActive === false));
  const patientAll = await as(app, await login(app, EMAILS.patient)).get("/api/v1/diagnostics/catalog").query({ all: "true" });
  assert.ok(!patientAll.body.data.flatMap((c) => c.tests).some((t) => t.code === "PCR-DENGUE"));
  assert.equal((await as(app, manager).patch("/api/v1/diagnostics/tests/00000000-0000-4000-8000-000000000000").send({ price: 10 })).status, 404);

  // Admin can create and manage too.
  const adminTest = await as(app, admin).post("/api/v1/diagnostics/tests").send({ categoryId: catId, code: "VITD", name: "Vitamin D", price: 2200 });
  assert.equal(adminTest.status, 201);
  assert.ok(data.tests.CBC.id);
});

test("lab: order creation, authorization, sample collection, result entry and report drafting", async () => {
  const { app, prisma, data } = await setup();
  const reception = await login(app, EMAILS.reception);
  const labTech = await login(app, EMAILS.labTech);
  const labReviewer = await login(app, EMAILS.labReviewer);
  const manager = await login(app, EMAILS.manager);
  const managerGul = await login(app, EMAILS.managerGul);
  const patientFatema = await login(app, EMAILS.patientFatema);
  const patientRahim = await login(app, EMAILS.patient);
  const doctor = await login(app, EMAILS.doctor);

  const cbcId = data.tests.CBC.id;
  const esrId = data.tests.ESR.id;

  // Validation & role guards on order creation.
  assert.equal((await as(app, reception).post("/api/v1/diagnostic-orders").send({ patientId: data.patients.fatema.id, branchId: data.branches.dhk.id, testIds: [] })).status, 422);
  assert.equal((await as(app, reception).post("/api/v1/diagnostic-orders").send({ patientId: data.patients.fatema.id, branchId: data.branches.dhk.id, testIds: [cbcId, "00000000-0000-4000-8000-000000000000"] })).status, 422);
  assert.equal((await as(app, reception).post("/api/v1/diagnostic-orders").send({ patientId: data.patients.fatema.id, branchId: data.branches.gul.id, testIds: [cbcId] })).status, 403);
  assert.equal((await as(app, patientFatema).post("/api/v1/diagnostic-orders").send({ patientId: data.patients.fatema.id, branchId: data.branches.dhk.id, testIds: [cbcId] })).status, 403);

  // Doctor creates an order for their own patient from a completed/any appointment; a doctor cannot order for a patient at an unassigned branch.
  const docOrder = await as(app, doctor).post("/api/v1/diagnostic-orders").send({ patientId: data.patients.rahim.id, branchId: data.branches.dhk.id, testIds: [data.tests.FBS.id], notes: "Doctor ordered" });
  assert.equal(docOrder.status, 201);
  assert.equal(docOrder.body.data.doctor.id, data.doctors.ayesha.doctor.id);
  assert.equal(docOrder.body.data.totalAmount, 300);
  const crossBranchDocOrder = await as(app, doctor).post("/api/v1/diagnostic-orders").send({ patientId: data.patients.karim.id, branchId: data.branches.ctg.id, testIds: [cbcId] });
  assert.equal(crossBranchDocOrder.status, 403);

  // Reception creates a walk-in order (duplicate test IDs are de-duplicated).
  const created = await as(app, reception).post("/api/v1/diagnostic-orders").send({ patientId: data.patients.fatema.id, branchId: data.branches.dhk.id, testIds: [cbcId, esrId, cbcId], notes: "Fever workup" });
  assert.equal(created.status, 201);
  const order = created.body.data;
  assert.equal(order.status, "REQUESTED");
  assert.equal(order.items.length, 2);
  assert.deepEqual(order.items.map((i) => i.test.code).sort(), ["CBC", "ESR"]);
  assert.equal(order.totalAmount, 750);
  assert.equal(order.invoice.status, "UNPAID");
  assert.equal(order.invoice.total, 750);
  assert.equal(order.branch.id, data.branches.dhk.id);
  assert.equal(order.patient.id, data.patients.fatema.id);
  assert.ok(await prisma.notification.findFirst({ where: { userId: data.patients.fatema.userId, title: "Diagnostic order created", resourceId: order.id } }));
  assert.ok(await prisma.auditLog.findFirst({ where: { action: "DIAGNOSTIC_ORDER_CREATED", resourceId: order.id } }));

  // Visibility: own patient only; other patients get 403; Dhk lab sees it, Gulshan does not.
  assert.equal((await as(app, patientFatema).get(`/api/v1/diagnostic-orders/${order.id}`)).status, 200);
  assert.equal((await as(app, patientRahim).get(`/api/v1/diagnostic-orders/${order.id}`)).status, 403);
  const fatemaOrders = await as(app, patientFatema).get("/api/v1/diagnostic-orders");
  assert.ok(fatemaOrders.body.data.every((o) => o.patientId === data.patients.fatema.id));
  assert.ok(fatemaOrders.body.data.some((o) => o.id === order.id));
  assert.equal((await as(app, managerGul).get(`/api/v1/diagnostic-orders/${order.id}`)).status, 403);

  // Authorization: lab tech/reception cannot authorize; other-branch manager cannot; own manager can.
  assert.equal((await as(app, labTech).post(`/api/v1/diagnostic-orders/${order.id}/authorize`).send({})).status, 403);
  assert.equal((await as(app, reception).post(`/api/v1/diagnostic-orders/${order.id}/authorize`).send({})).status, 403);
  assert.equal((await as(app, managerGul).post(`/api/v1/diagnostic-orders/${order.id}/authorize`).send({})).status, 403);
  // Results cannot be entered on a REQUESTED order, and the report cannot be prepared without results.
  const firstItem = order.items[0];
  assert.equal((await as(app, labTech).post(`/api/v1/diagnostic-orders/${order.id}/items/${firstItem.id}/result`).send({ value: "12.0" })).status, 409);
  assert.equal((await as(app, labTech).post(`/api/v1/diagnostic-orders/${order.id}/report`).send({ summary: "Premature report" })).status, 422);

  const authorized = await as(app, manager).post(`/api/v1/diagnostic-orders/${order.id}/authorize`).send({});
  assert.equal(authorized.status, 200);
  assert.equal(authorized.body.data.status, "AUTHORIZED");
  assert.ok(authorized.body.data.items.every((i) => i.status === "AUTHORIZED"));
  assert.equal((await as(app, manager).post(`/api/v1/diagnostic-orders/${order.id}/authorize`).send({})).status, 409);
  // Reception cannot collect samples (no lab.manage in this route's guard).
  assert.equal((await as(app, reception).post(`/api/v1/diagnostic-orders/${order.id}/collect-sample`).send({ sampleType: "Blood" })).status, 403);

  const collected = await as(app, labTech).post(`/api/v1/diagnostic-orders/${order.id}/collect-sample`).send({ sampleType: "Whole blood" });
  assert.equal(collected.status, 200);
  assert.equal(collected.body.data.status, "SAMPLE_COLLECTED");
  assert.equal(collected.body.data.samples.length, 1);
  assert.equal(collected.body.data.samples[0].sampleType, "Whole blood");
  assert.equal(collected.body.data.samples[0].status, "COLLECTED");
  assert.ok(collected.body.data.samples[0].collectedBy.id === (await as(app, labTech).get("/api/v1/auth/me")).body.data.id);
  assert.equal((await as(app, labTech).post(`/api/v1/diagnostic-orders/${order.id}/collect-sample`).send({})).status, 409);
  assert.equal((await as(app, labTech).post(`/api/v1/diagnostic-orders/${order.id}/collect-sample`).send({ sampleType: "x" })).status, 422, "sampleType must be at least 2 characters");

  // Result entry validation and ownership.
  const [itemA, itemB] = collected.body.data.items;
  assert.equal((await as(app, labTech).post(`/api/v1/diagnostic-orders/${order.id}/items/${itemA.id}/result`).send({ value: "" })).status, 422);
  assert.equal((await as(app, labTech).post(`/api/v1/diagnostic-orders/${order.id}/items/${itemA.id}/result`).send({ value: "5.1", flag: "SUPERHIGH" })).status, 422);
  assert.equal((await as(app, labTech).post(`/api/v1/diagnostic-orders/${order.id}/items/${data.orders.order1.items[0].id}/result`).send({ value: "999" })).status, 404, "item must belong to the order");

  const r1 = await as(app, labTech).post(`/api/v1/diagnostic-orders/${order.id}/items/${itemA.id}/result`).send({ value: "13.5 g/dL", unit: "g/dL", referenceRange: "12-16", flag: "NORMAL" });
  assert.equal(r1.status, 200);
  assert.equal(r1.body.data.status, "PROCESSING");
  assert.equal(r1.body.data.items.find((i) => i.id === itemA.id).result.value, "13.5 g/dL");
  assert.equal(r1.body.data.items.find((i) => i.id === itemA.id).result.flag, "NORMAL");
  const r2 = await as(app, labTech).post(`/api/v1/diagnostic-orders/${order.id}/items/${itemB.id}/result`).send({ value: "28 mm/hr", unit: "mm/hr", referenceRange: "0-20", flag: "HIGH" });
  assert.equal(r2.status, 200);
  assert.equal(r2.body.data.status, "RESULT_ENTERED");
  // Result can be corrected before report; status stays RESULT_ENTERED.
  const r2fix = await as(app, labTech).post(`/api/v1/diagnostic-orders/${order.id}/items/${itemB.id}/result`).send({ value: "18 mm/hr", unit: "mm/hr", referenceRange: "0-20", flag: "NORMAL" });
  assert.equal(r2fix.body.data.status, "RESULT_ENTERED");
  assert.equal(r2fix.body.data.items.find((i) => i.id === itemB.id).result.value, "18 mm/hr");
  assert.equal((await as(app, labTech).get(`/api/v1/diagnostic-orders/${order.id}`)).body.data.items.filter((i) => i.result).length, 2);
  assert.ok(await prisma.auditLog.findFirst({ where: { action: "LAB_RESULT_ENTERED", resourceId: order.id } }));

  // Report drafting: only lab.publish (lab tech / manager / admin); patient and reviewer can't.
  const tooShort = await as(app, labTech).post(`/api/v1/diagnostic-orders/${order.id}/report`).send({ summary: "x" });
  assert.equal(tooShort.status, 422);
  assert.equal((await as(app, labReviewer).post(`/api/v1/diagnostic-orders/${order.id}/report`).send({ summary: "Reviewer shouldn't draft" })).status, 403);
  assert.equal((await as(app, patientFatema).post(`/api/v1/diagnostic-orders/${order.id}/report`).send({ summary: "Patient draft" })).status, 403);
  const drafted = await as(app, labTech).post(`/api/v1/diagnostic-orders/${order.id}/report`).send({ summary: "CBC and ESR are within normal limits.", findings: "No evidence of anaemia or active inflammation." });
  assert.equal(drafted.status, 201);
  const report = drafted.body.data;
  assert.equal(report.status, "UNDER_REVIEW");
  assert.equal(report.reportCode.length > 0, true);
  assert.equal(report.revisions.length, 1);
  assert.equal(report.revisions[0].revisionNo, 1);
  assert.equal(report.revisions[0].content.results.length, 2);
  assert.equal(report.revisions[0].content.results.find((r) => r.testCode === "ESR").value, "18 mm/hr");
  assert.ok(await prisma.auditLog.findFirst({ where: { action: "REPORT_SUBMITTED", resourceId: report.id } }));
  // Order status is now UNDER_REVIEW; a second report draft is refused while under review.
  const orderAfterDraft = await as(app, labTech).get(`/api/v1/diagnostic-orders/${order.id}`);
  assert.equal(orderAfterDraft.body.data.status, "UNDER_REVIEW");
  assert.equal((await as(app, labTech).post(`/api/v1/diagnostic-orders/${order.id}/report`).send({ summary: "Overwrite attempt" })).status, 409);

  // Patient cannot see an unpublished report anywhere; staff can.
  const myReports = await as(app, patientFatema).get("/api/v1/reports");
  assert.ok(!myReports.body.data.some((r) => r.id === report.id));
  assert.equal((await as(app, patientFatema).get(`/api/v1/reports/${report.id}`)).status, 404);
  const reviewerReports = await as(app, labReviewer).get("/api/v1/reports").query({ status: "UNDER_REVIEW" });
  assert.ok(reviewerReports.body.data.some((r) => r.id === report.id));
  const gulReports = await as(app, managerGul).get("/api/v1/reports");
  assert.ok(!gulReports.body.data.some((r) => r.id === report.id));
});

test("lab: review approve/publish/reject workflow with role, branch and notification guarantees", async () => {
  const { app, prisma, data } = await setup();
  const labTech = await login(app, EMAILS.labTech);
  const labReviewer = await login(app, EMAILS.labReviewer);
  const manager = await login(app, EMAILS.manager);
  const reception = await login(app, EMAILS.reception);
  const patientNusrat = await login(app, EMAILS.patientNusrat);
  const patientFatema = await login(app, EMAILS.patientFatema);
  const doctorAyesha = await login(app, EMAILS.doctor);
  const doctorKabir = await login(app, EMAILS.doctorKabir);

  const report3 = data.reports.report3;
  const order3 = data.orders.order3;

  // Guard checks on review actions.
  assert.equal((await as(app, labTech).post(`/api/v1/reports/${report3.id}/approve`).send({})).status, 403, "lab tech lacks lab.review");
  assert.equal((await as(app, reception).post(`/api/v1/reports/${report3.id}/approve`).send({})).status, 403);
  assert.equal((await as(app, patientNusrat).post(`/api/v1/reports/${report3.id}/approve`).send({})).status, 403);
  assert.equal((await as(app, await login(app, EMAILS.managerGul)).post(`/api/v1/reports/${report3.id}/approve`).send({})).status, 403, "other branch manager cannot review");
  assert.equal((await as(app, labReviewer).post(`/api/v1/reports/${report3.id}/publish`).send({})).status, 409, "cannot publish before approval");
  assert.equal((await as(app, labReviewer).post(`/api/v1/reports/${report3.id}/reject`).send({ note: "x" })).status, 422, "rejection reason is required");

  // Reject → REJECTED; patient still cannot see it; lab tech resubmits a revision → UNDER_REVIEW.
  const rejected = await as(app, labReviewer).post(`/api/v1/reports/${report3.id}/reject`).send({ note: "Please add the reference ranges." });
  assert.equal(rejected.status, 200);
  assert.equal(rejected.body.data.status, "REJECTED");
  assert.equal(rejected.body.data.reviewNote, "Please add the reference ranges.");
  assert.equal((await prisma.diagnosticOrder.findUnique({ where: { id: order3.id } })).status, "REJECTED");
  assert.equal((await as(app, labReviewer).post(`/api/v1/reports/${report3.id}/approve`).send({})).status, 409);
  assert.equal((await as(app, patientNusrat).get(`/api/v1/reports/${report3.id}`)).status, 404);
  const revised = await as(app, labTech).post(`/api/v1/diagnostic-orders/${order3.id}/report`).send({ summary: "Routine screening panel within normal limits (revised).", findings: "Reference ranges added." });
  assert.equal(revised.status, 201);
  assert.equal(revised.body.data.status, "UNDER_REVIEW");
  assert.equal(revised.body.data.revisions.length, 2, "revision history is preserved");
  assert.equal(revised.body.data.revisions[0].revisionNo, 2);
  assert.equal(revised.body.data.revisions[1].revisionNo, 1);
  assert.equal(revised.body.data.reviewedById, null, "prior review is cleared on resubmission");

  // Approve by reviewer (same branch) → APPROVED, then publish → PUBLISHED.
  const approved = await as(app, labReviewer).post(`/api/v1/reports/${report3.id}/approve`).send({ note: "Verified against ranges." });
  assert.equal(approved.status, 200);
  assert.equal(approved.body.data.status, "APPROVED");
  assert.equal(approved.body.data.reviewNote, "Verified against ranges.");
  assert.ok(approved.body.data.reviewedById);
  assert.equal((await as(app, manager).post(`/api/v1/reports/${report3.id}/approve`).send({})).status, 409);
  assert.equal((await as(app, labTech).post(`/api/v1/reports/${report3.id}/publish`).send({})).status, 403, "lab tech cannot publish");
  const published = await as(app, labReviewer).post(`/api/v1/reports/${report3.id}/publish`).send({});
  assert.equal(published.status, 200);
  assert.equal(published.body.data.status, "PUBLISHED");
  assert.ok(published.body.data.publishedAt);
  const publishedOrder = await prisma.diagnosticOrder.findUnique({ where: { id: order3.id }, include: { items: true } });
  assert.equal(publishedOrder.status, "PUBLISHED");
  assert.ok(publishedOrder.items.every((i) => i.status === "PUBLISHED"));
  assert.equal((await as(app, labReviewer).post(`/api/v1/reports/${report3.id}/publish`).send({})).status, 409);
  assert.equal((await as(app, labReviewer).post(`/api/v1/reports/${report3.id}/approve`).send({})).status, 409);

  // Patient notification and visibility after publishing.
  assert.ok(await prisma.notification.findFirst({ where: { userId: data.patients.nusratA.userId, title: "Medical report published", resourceId: report3.id } }));
  assert.ok(await prisma.notification.findFirst({ where: { userId: data.doctors.ayesha.user.id, title: "Report published", resourceId: report3.id } }));
  const patientView = await as(app, patientNusrat).get(`/api/v1/reports/${report3.id}`);
  assert.equal(patientView.status, 200);
  assert.equal(patientView.body.data.status, "PUBLISHED");
  assert.equal(patientView.body.data.order.items.length, 3);
  const patientList = await as(app, patientNusrat).get("/api/v1/reports");
  assert.ok(patientList.body.data.every((r) => r.status === "PUBLISHED" && r.patientId === data.patients.nusratA.id));
  assert.ok(patientList.body.data.some((r) => r.id === report3.id));
  // Another patient cannot read it; an unrelated doctor cannot either.
  assert.equal((await as(app, patientFatema).get(`/api/v1/reports/${report3.id}`)).status, 403);
  assert.equal((await as(app, doctorKabir).get(`/api/v1/reports/${report3.id}`)).status, 403);
  assert.equal((await as(app, doctorAyesha).get(`/api/v1/reports/${report3.id}`)).status, 200);
  assert.ok(await prisma.auditLog.findFirst({ where: { action: "REPORT_APPROVED", resourceId: report3.id } }));
  assert.ok(await prisma.auditLog.findFirst({ where: { action: "REPORT_PUBLISHED", resourceId: report3.id } }));

  // Seed report1 is already PUBLISHED and visible to its owner (Rahim) with revisions and results.
  const rahim = await login(app, EMAILS.patient);
  const rahimReports = await as(app, rahim).get("/api/v1/reports");
  assert.ok(rahimReports.body.data.some((r) => r.id === data.reports.report1.id));
  assert.equal(rahimReports.body.data.every((r) => r.status === "PUBLISHED"), true);
  const r1 = await as(app, rahim).get(`/api/v1/reports/${data.reports.report1.id}`);
  assert.equal(r1.status, 200);
  assert.equal(r1.body.data.revisions.length, 2);
  assert.equal(r1.body.data.order.items.length, 2);
  assert.equal(r1.body.data.order.items[0].result.flag, "NORMAL");
});
