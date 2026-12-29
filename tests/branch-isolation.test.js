import test from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import { setup, login, as, EMAILS } from "./helpers.js";

test("branch isolation: patients, appointments and consultations are scoped to the caller", async () => {
  const { app, data } = await setup();
  const managerDhk = await login(app, EMAILS.manager);
  const managerGul = await login(app, EMAILS.managerGul);
  const admin = await login(app, EMAILS.admin);
  const doctorAyesha = await login(app, EMAILS.doctor);
  const doctorKabir = await login(app, EMAILS.doctorKabir);
  const patientKarim = await login(app, EMAILS.patientKarim);
  const patientRahim = await login(app, EMAILS.patient);

  // Dhanmondi manager only sees Dhanmondi patients; Gulshan patient is invisible and forbidden by id.
  const patients = await as(app, managerDhk).get("/api/v1/patients").query({ limit: 50 });
  assert.equal(patients.status, 200);
  assert.ok(patients.body.data.length > 0);
  assert.ok(patients.body.data.every((p) => p.branchId === data.branches.dhk.id));
  assert.ok(!patients.body.data.some((p) => p.id === data.patients.karim.id));

  const foreignPatient = await as(app, managerDhk).get(`/api/v1/patients/${data.patients.karim.id}`);
  assert.equal(foreignPatient.status, 403);
  const crossBranchQuery = await as(app, managerDhk).get("/api/v1/patients").query({ branchId: data.branches.gul.id });
  assert.equal(crossBranchQuery.status, 403);
  const foreignEdit = await as(app, managerDhk).patch(`/api/v1/patients/${data.patients.karim.id}`).send({ bloodGroup: "O+" });
  assert.equal(foreignEdit.status, 403);
  // Manager cannot move their own patient to another branch.
  const moveAttempt = await as(app, managerDhk).patch(`/api/v1/patients/${data.patients.fatema.id}`).send({ branchId: data.branches.gul.id });
  assert.equal(moveAttempt.status, 403);

  // Super admin sees everything and may move patients / filter by branch.
  const allPatients = await as(app, admin).get("/api/v1/patients").query({ limit: 50 });
  assert.ok(allPatients.body.data.length >= 5);
  const gulPatients = await as(app, admin).get("/api/v1/patients").query({ branchId: data.branches.gul.id });
  assert.ok(gulPatients.body.data.every((p) => p.branchId === data.branches.gul.id));
  assert.ok(gulPatients.body.data.some((p) => p.id === data.patients.karim.id));
  assert.equal((await as(app, admin).get(`/api/v1/patients/${data.patients.karim.id}`)).status, 200);

  // Appointments: Dhk manager's list only contains Dhk appointments (seed appt4 is Gulshan).
  const appts = await as(app, managerDhk).get("/api/v1/appointments").query({ limit: 100 });
  assert.equal(appts.status, 200);
  assert.ok(appts.body.data.length > 0);
  assert.ok(appts.body.data.every((a) => a.branchId === data.branches.dhk.id));
  assert.ok(!appts.body.data.some((a) => a.id === data.appointments.appt4.id));
  assert.equal((await as(app, managerDhk).get("/api/v1/appointments").query({ branchId: data.branches.gul.id })).status, 403);
  assert.equal((await as(app, managerDhk).get(`/api/v1/appointments/${data.appointments.appt4.id}`)).status, 403);
  const gulAppts = await as(app, managerGul).get("/api/v1/appointments").query({ limit: 100 });
  assert.ok(gulAppts.body.data.every((a) => a.branchId === data.branches.gul.id));
  assert.ok(gulAppts.body.data.some((a) => a.id === data.appointments.appt4.id));

  // Booking at another branch is forbidden for branch-bound staff.
  const fakeBranchBooking = await as(app, managerDhk).post("/api/v1/appointments").send({
    doctorId: data.doctors.sadia.doctor.id, branchId: data.branches.gul.id, date: "2030-01-01", startTime: "18:00", patientId: data.patients.fatema.id,
  });
  assert.equal(fakeBranchBooking.status, 403);
  const fakeHold = await as(app, managerDhk).post("/api/v1/appointments/holds").send({
    doctorId: data.doctors.sadia.doctor.id, branchId: data.branches.gul.id, date: "2030-01-01", startTime: "18:00", patientId: data.patients.fatema.id,
  });
  assert.equal(fakeHold.status, 403);

  // Patients only ever see their own appointments.
  const rahimAppts = await as(app, patientRahim).get("/api/v1/appointments").query({ limit: 100 });
  assert.ok(rahimAppts.body.data.length > 0);
  assert.ok(rahimAppts.body.data.every((a) => a.patientId === data.patients.rahim.id));
  assert.equal((await as(app, patientRahim).get(`/api/v1/appointments/${data.appointments.appt4.id}`)).status, 403);
  assert.equal((await as(app, patientKarim).get(`/api/v1/appointments/${data.appointments.appt7.id}`)).status, 403);
  // Patient cannot book on behalf of someone else.
  const impersonate = await as(app, patientRahim).post("/api/v1/appointments").send({
    doctorId: data.doctors.ayesha.doctor.id, branchId: data.branches.dhk.id, date: "2030-01-01", startTime: "09:00", patientId: data.patients.fatema.id,
  });
  assert.equal(impersonate.status, 403);

  // Doctors only see their own appointments and patients they have treated.
  const ayeshaAppts = await as(app, doctorAyesha).get("/api/v1/appointments").query({ limit: 100 });
  assert.ok(ayeshaAppts.body.data.length > 0);
  assert.ok(ayeshaAppts.body.data.every((a) => a.doctorId === data.doctors.ayesha.doctor.id));
  assert.equal((await as(app, doctorAyesha).get(`/api/v1/appointments/${data.appointments.appt4.id}`)).status, 403);
  assert.equal((await as(app, doctorAyesha).get(`/api/v1/patients/${data.patients.karim.id}`)).status, 403);
  assert.equal((await as(app, doctorAyesha).get(`/api/v1/patients/${data.patients.rahim.id}`)).status, 200);

  // Consultations: Ayesha may view her own, Kabir may not; patient only their own.
  const consult1 = await as(app, managerDhk).get("/api/v1/consultations").query({ limit: 100 });
  assert.ok(consult1.body.data.every((c) => c.appointment.branch.id === data.branches.dhk.id));
  assert.equal((await as(app, doctorKabir).get("/api/v1/consultations")).status, 200);
  assert.equal((await as(app, doctorKabir).get("/api/v1/consultations")).body.data.length, 0);
  assert.equal((await as(app, patientKarim).get(`/api/v1/consultations`)).body.data.length, 1, "Karim has one consultation with Dr. Mahmud at Gulshan");
  const rahimConsults = await as(app, patientRahim).get("/api/v1/consultations");
  assert.ok(rahimConsults.body.data.every((c) => c.patientId === data.patients.rahim.id));
  const foreignConsult = await as(app, managerGul).get(`/api/v1/consultations`);
  assert.ok(foreignConsult.body.data.every((c) => c.appointment.branch.id === data.branches.gul.id));
  const consultId = rahimConsults.body.data[0].id;
  assert.equal((await as(app, managerGul).get(`/api/v1/consultations/${consultId}`)).status, 403);
  assert.equal((await as(app, patientKarim).get(`/api/v1/consultations/${consultId}`)).status, 403);
  assert.equal((await as(app, doctorKabir).get(`/api/v1/consultations/${consultId}`)).status, 403);
  assert.equal((await as(app, doctorAyesha).get(`/api/v1/consultations/${consultId}`)).status, 200);
});

test("branch isolation: queue, billing, analytics, audit and reports never leak across branches", async () => {
  const { app, data } = await setup();
  const managerDhk = await login(app, EMAILS.manager);
  const managerGul = await login(app, EMAILS.managerGul);
  const receptionDhk = await login(app, EMAILS.reception);
  const receptionGul = await login(app, EMAILS.receptionGul);
  const accountantDhk = await login(app, EMAILS.accountant);
  const labTechDhk = await login(app, EMAILS.labTech);
  const labReviewerDhk = await login(app, EMAILS.labReviewer);
  const admin = await login(app, EMAILS.admin);

  // Queue board isolation.
  const dhkQueue = await as(app, receptionDhk).get("/api/v1/queue");
  assert.equal(dhkQueue.status, 200);
  assert.ok(dhkQueue.body.data.every((q) => q.branchId === data.branches.dhk.id));
  assert.equal((await as(app, receptionDhk).get("/api/v1/queue").query({ branchId: data.branches.gul.id })).status, 403);
  // Guided query: reception at Gulshan sees no Dhk queue rows.
  const gulQueue = await as(app, receptionGul).get("/api/v1/queue");
  assert.ok(gulQueue.body.data.every((q) => q.branchId === data.branches.gul.id));

  // Invoices: Dhk accountant / manager cannot list, fetch or mutate Gulshan invoices.
  const invoices = await as(app, accountantDhk).get("/api/v1/invoices").query({ limit: 100 });
  assert.equal(invoices.status, 200);
  assert.ok(invoices.body.data.length > 0);
  assert.ok(invoices.body.data.every((i) => i.branchId === data.branches.dhk.id));
  assert.ok(!invoices.body.data.some((i) => i.id === data.invoices.invoice5.id));
  assert.equal((await as(app, accountantDhk).get("/api/v1/invoices").query({ branchId: data.branches.gul.id })).status, 403);
  assert.equal((await as(app, managerDhk).get(`/api/v1/invoices/${data.invoices.invoice5.id}`)).status, 403);
  assert.equal(
    (await as(app, accountantDhk).post(`/api/v1/invoices/${data.invoices.invoice5.id}/payments`).send({ amount: 100, method: "CASH" })).status,
    403
  );
  assert.equal(
    (await as(app, receptionGul).post(`/api/v1/invoices/${data.invoices.invoice3.id}/payments`).send({ amount: 100, method: "CASH" })).status,
    403
  );
  assert.equal((await as(app, receptionGul).post("/api/v1/invoices").send({ patientId: data.patients.karim.id, items: [{ description: "X", unitPrice: 10 }] })).body.data.branchId, data.branches.gul.id);

  // Refunds are branch scoped too: Dhk accountant cannot approve a Gulshan refund.
  const gulInvoice = await as(app, receptionGul).post("/api/v1/invoices").send({ patientId: data.patients.karim.id, items: [{ description: "Consult", unitPrice: 300 }] });
  assert.equal(gulInvoice.status, 201);
  const payGul = await as(app, receptionGul).post(`/api/v1/invoices/${gulInvoice.body.data.id}/payments`).send({ amount: 300, method: "CASH" });
  assert.equal(payGul.status, 201);
  const refundGul = await as(app, receptionGul).post(`/api/v1/invoices/${gulInvoice.body.data.id}/refunds`).send({ amount: 50, reason: "Overcharged" });
  assert.equal(refundGul.status, 201);
  assert.equal((await as(app, accountantDhk).post(`/api/v1/refunds/${refundGul.body.data.id}/approve`).send({})).status, 403);
  const refundsDhk = await as(app, accountantDhk).get("/api/v1/refunds");
  assert.ok(refundsDhk.body.data.every((r) => r.invoice.branchId === data.branches.dhk.id));
  assert.ok(!refundsDhk.body.data.some((r) => r.id === refundGul.body.data.id));
  assert.equal((await as(app, receptionGul).post(`/api/v1/refunds/${refundGul.body.data.id}/approve`).send({})).status, 200);

  // Analytics: manager's branch is forced; requesting another branch is rejected.
  const analytics = await as(app, managerDhk).get("/api/v1/analytics/summary");
  assert.equal(analytics.status, 200);
  assert.equal(analytics.body.data.scope.branchId, data.branches.dhk.id);
  assert.equal(analytics.body.data.topDoctors.every((d) => d.doctorId !== data.doctors.mahmud.doctor.id), true);
  assert.equal((await as(app, managerDhk).get("/api/v1/analytics/summary").query({ branchId: data.branches.gul.id })).status, 403);
  assert.equal((await as(app, accountantDhk).get("/api/v1/analytics/summary").query({ branchId: data.branches.gul.id })).status, 403);
  assert.equal((await as(app, accountantDhk).get("/api/v1/analytics/summary")).body.data.scope.branchId, data.branches.dhk.id);

  // Audit logs: Dhk manager only sees Dhk entries (seed contains Gulshan entries).
  const auditDhk = await as(app, managerDhk).get("/api/v1/audit-logs").query({ limit: 100 });
  assert.equal(auditDhk.status, 200);
  assert.ok(auditDhk.body.data.length > 0);
  assert.ok(auditDhk.body.data.every((l) => l.branchId === data.branches.dhk.id));
  assert.ok(!auditDhk.body.data.some((l) => l.branchId === data.branches.gul.id));
  assert.equal((await as(app, managerDhk).get("/api/v1/audit-logs").query({ branchId: data.branches.gul.id })).status, 403);
  const auditAdmin = await as(app, admin).get("/api/v1/audit-logs").query({ branchId: data.branches.gul.id, limit: 100 });
  assert.ok(auditAdmin.body.data.length > 0);
  assert.ok(auditAdmin.body.data.every((l) => l.branchId === data.branches.gul.id));

  // Lab: create a Gulshan order as admin, then confirm Dhanmondi staff cannot touch it.
  const catalog = await as(app, receptionDhk).get("/api/v1/diagnostics/catalog");
  const cbc = catalog.body.data.flatMap((c) => c.tests).find((t) => t.code === "CBC");
  const gulOrder = await as(app, admin).post("/api/v1/diagnostic-orders").send({
    patientId: data.patients.karim.id, branchId: data.branches.gul.id, testIds: [cbc.id], notes: "Gulshan order",
  });
  assert.equal(gulOrder.status, 201);
  assert.equal(gulOrder.body.data.branchId, data.branches.gul.id);
  // Dhk lab tech cannot even see it in list or by id.
  const dhkOrders = await as(app, labTechDhk).get("/api/v1/diagnostic-orders").query({ limit: 100 });
  assert.ok(dhkOrders.body.data.every((o) => o.branchId === data.branches.dhk.id));
  assert.equal((await as(app, labTechDhk).get(`/api/v1/diagnostic-orders/${gulOrder.body.data.id}`)).status, 403);
  assert.equal((await as(app, labTechDhk).post(`/api/v1/diagnostic-orders/${gulOrder.body.data.id}/collect-sample`).send({ sampleType: "Blood" })).status, 403);
  // Dhk reviewer cannot review a Gulshan report (seed report3 is Dhk; create a quick Gulshan review flow via DB is heavy, so create one via API instead below).
  // Dhk receptionist cannot list Gulshan orders with a branchId override.
  assert.equal((await as(app, receptionDhk).get("/api/v1/diagnostic-orders").query({ branchId: data.branches.gul.id })).status, 403);

  // Reports isolation: seed report1 belongs to Dhk; Dhk reviewer can access, Gulshan manager cannot.
  const report1Id = data.reports.report1.id;
  assert.equal((await as(app, labReviewerDhk).get(`/api/v1/reports/${report1Id}`)).status, 200);
  assert.equal((await as(app, managerDhk).get(`/api/v1/reports/${report1Id}`)).status, 200);
  assert.equal((await as(app, managerGul).get(`/api/v1/reports/${report1Id}`)).status, 403);
  assert.equal((await as(app, managerGul).get("/api/v1/reports").query({ branchId: data.branches.dhk.id })).status, 403);

  // Branches: manager can only update own branch; cannot rename or deactivate; other branch forbidden.
  const ownBranchUpdate = await as(app, managerDhk).patch(`/api/v1/branches/${data.branches.dhk.id}`).send({ phone: "+880 1711-000999" });
  assert.equal(ownBranchUpdate.status, 200);
  assert.equal(ownBranchUpdate.body.data.phone, "+880 1711-000999");
  assert.equal((await as(app, managerDhk).patch(`/api/v1/branches/${data.branches.gul.id}`).send({ phone: "x" })).status, 403);
  assert.equal((await as(app, managerDhk).patch(`/api/v1/branches/${data.branches.dhk.id}`).send({ name: "Renamed" })).status, 403);
  assert.equal((await as(app, managerDhk).patch(`/api/v1/branches/${data.branches.dhk.id}`).send({ isActive: false })).status, 403);
  assert.equal((await as(app, receptionDhk).patch(`/api/v1/branches/${data.branches.dhk.id}`).send({ phone: "x" })).status, 403);

  // Patients only access their own invoices: Karim can see Gulshan invoices, Rahim cannot see Karim's invoice.
  const karimToken = await login(app, EMAILS.patientKarim);
  const rahimToken = await login(app, EMAILS.patient);
  const karimInvoices = await as(app, karimToken).get("/api/v1/invoices");
  assert.equal(karimInvoices.status, 200);
  assert.ok(karimInvoices.body.data.length >= 2);
  assert.ok(karimInvoices.body.data.every((i) => i.patientId === data.patients.karim.id));
  assert.equal((await as(app, rahimToken).get(`/api/v1/invoices/${karimInvoices.body.data[0].id}`)).status, 403);
});
