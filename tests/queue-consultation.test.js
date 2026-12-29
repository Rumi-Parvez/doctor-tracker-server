import test from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import { setup, login, as, EMAILS } from "./helpers.js";

test("queue: public display is masked, patient sees own status, and check-in creates a numbered queue entry", async () => {
  const { app, prisma, data } = await setup();
  const reception = await login(app, EMAILS.reception);
  const receptionGul = await login(app, EMAILS.receptionGul);
  const doctorNusrat = await login(app, EMAILS.doctorNusrat);
  const doctorAyesha = await login(app, EMAILS.doctor);
  const patientFatema = await login(app, EMAILS.patientFatema);
  const patientRahim = await login(app, EMAILS.patient);

  // Public waiting-room display: no auth, masked patient names only.
  const pub = await request(app).get("/api/v1/queue/public").query({ branchId: data.branches.dhk.id });
  assert.equal(pub.status, 200);
  assert.equal(pub.body.data.branch.id, data.branches.dhk.id);
  assert.equal(pub.body.data.date, data.today);
  assert.equal(pub.body.data.waiting.length, 1);
  assert.equal(pub.body.data.waiting[0].patientName, "Fatema B.", "public display masks surnames");
  assert.equal(pub.body.data.waiting[0].queueNumber, 2);
  assert.equal(pub.body.data.waiting[0].doctorName, "Ayesha Rahman");
  assert.ok(!JSON.stringify(pub.body.data).includes("Fatema Begum"), "full patient name never leaks publicly");
  assert.ok(!JSON.stringify(pub.body.data).includes("patient@careguid.com"), "no contact details leak publicly");
  assert.equal((await request(app).get("/api/v1/queue/public")).status, 422, "branchId required");
  assert.equal((await request(app).get("/api/v1/queue/public").query({ branchId: "00000000-0000-4000-8000-000000000000" })).status, 404);

  // Patient personal queue status.
  const myFatema = await as(app, patientFatema).get("/api/v1/queue/my");
  assert.equal(myFatema.status, 200);
  assert.equal(myFatema.body.data.length, 1);
  assert.equal(myFatema.body.data[0].status, "WAITING");
  assert.equal(myFatema.body.data[0].appointment.id, data.appointments.appt2.id);
  const myRahim = await as(app, patientRahim).get("/api/v1/queue/my");
  assert.equal(myRahim.body.data[0].status, "COMPLETED");
  assert.equal((await as(app, reception).get("/api/v1/queue/my")).status, 403);

  // Queue board: receptionist sees own branch only; doctor sees own patients only.
  const board = await as(app, reception).get("/api/v1/queue");
  assert.equal(board.status, 200);
  assert.equal(board.body.data.length, 2);
  assert.equal(board.body.meta.date, data.today);
  assert.equal(board.body.meta.counts.COMPLETED, 1);
  assert.equal(board.body.meta.counts.WAITING, 1);
  assert.equal((await as(app, reception).get("/api/v1/queue").query({ branchId: data.branches.gul.id })).status, 403);
  const ayeshaQueue = await as(app, doctorAyesha).get("/api/v1/queue");
  assert.ok(ayeshaQueue.body.data.every((q) => q.doctorId === data.doctors.ayesha.doctor.id));
  const nusratQueue = await as(app, doctorNusrat).get("/api/v1/queue");
  assert.equal(nusratQueue.body.data.length, 0);
  assert.equal((await as(app, doctorNusrat).get("/api/v1/queue").query({ branchId: data.branches.gul.id })).status, 403);

  // Check-in: Dr. Nusrat's confirmed appointment today (appt3) gets queue number 1 for her.
  const checkIn = await as(app, reception).post(`/api/v1/appointments/${data.appointments.appt3.id}/check-in`).send({});
  assert.equal(checkIn.status, 200);
  assert.equal(checkIn.body.data.status, "CHECKED_IN");
  assert.ok(checkIn.body.data.checkedInAt);
  assert.equal(checkIn.body.data.queueEntry.queueNumber, 1);
  assert.equal(checkIn.body.data.queueEntry.status, "WAITING");
  // Check-in is idempotent — a second call does not create a duplicate queue entry.
  const checkInAgain = await as(app, reception).post(`/api/v1/appointments/${data.appointments.appt3.id}/check-in`).send({});
  assert.equal(checkInAgain.status, 200);
  assert.equal(checkInAgain.body.data.queueEntry.id, checkIn.body.data.queueEntry.id);
  const queueRows = await prisma.queueEntry.findMany({ where: { appointmentId: data.appointments.appt3.id } });
  assert.equal(queueRows.length, 1);
  // Notifications: patient told they checked in? (doctor is notified; no duplicate on retry)
  const doctorNotes = await prisma.notification.findMany({ where: { userId: data.doctors.nusrat.user.id, type: "QUEUE" } });
  assert.equal(doctorNotes.length, 1);

  // Check-in authorisation and state rules.
  assert.equal((await as(app, reception).post(`/api/v1/appointments/${data.appointments.appt4.id}/check-in`).send({})).status, 403, "cannot check in another branch's appointment");
  assert.equal((await as(app, reception).post(`/api/v1/appointments/${data.appointments.appt1.id}/check-in`).send({})).status, 409, "completed appointment cannot be checked in");
  assert.equal((await as(app, patientFatema).post(`/api/v1/appointments/${data.appointments.appt3.id}/check-in`).send({})).status, 403, "patients cannot self check-in");
  assert.equal((await as(app, receptionGul).post(`/api/v1/appointments/${data.appointments.appt3.id}/check-in`).send({})).status, 403);
  assert.equal((await as(app, reception).post("/api/v1/appointments/00000000-0000-4000-8000-000000000000/check-in").send({})).status, 404);
});

test("queue: call, start, skip and complete transitions with role checks and notifications", async () => {
  const { app, prisma, data } = await setup();
  const reception = await login(app, EMAILS.reception);
  const doctorAyesha = await login(app, EMAILS.doctor);
  const doctorNusrat = await login(app, EMAILS.doctorNusrat);
  const receptionGul = await login(app, EMAILS.receptionGul);
  const patientFatema = await login(app, EMAILS.patientFatema);

  const waitingEntry = await prisma.queueEntry.findUnique({ where: { appointmentId: data.appointments.appt2.id } });
  assert.equal(waitingEntry.status, "WAITING");
  assert.equal(waitingEntry.queueNumber, 2);

  // Patients and other-branch staff cannot mutate queue entries.
  for (const [who, token] of [["patient", patientFatema], ["other branch reception", receptionGul], ["unrelated doctor", doctorNusrat]]) {
    const res = await as(app, token).post(`/api/v1/queue/${waitingEntry.id}/call`).send({});
    assert.equal(res.status, 403, `${who} cannot call queue entry`);
  }

  // Call: WAITING -> CALLED, patient notified, audit written.
  const called = await as(app, reception).post(`/api/v1/queue/${waitingEntry.id}/call`).send({});
  assert.equal(called.status, 200);
  assert.equal(called.body.data.status, "CALLED");
  assert.ok(called.body.data.calledAt);
  const callNote = await prisma.notification.findFirst({ where: { userId: data.patients.fatema.userId, title: "You are being called", resourceId: waitingEntry.id } });
  assert.ok(callNote, "patient gets a 'being called' notification");
  const audit = await prisma.auditLog.findFirst({ where: { action: "QUEUE_CALLED", resourceId: waitingEntry.id } });
  assert.ok(audit);
  const callAgain = await as(app, reception).post(`/api/v1/queue/${waitingEntry.id}/call`).send({});
  assert.equal(callAgain.status, 409);

  // The treating doctor (Ayesha) can start the consultation from the queue; state moves to IN_CONSULTATION.
  const started = await as(app, doctorAyesha).post(`/api/v1/queue/${waitingEntry.id}/start`).send({});
  assert.equal(started.status, 200);
  assert.equal(started.body.data.entry.status, "IN_CONSULTATION");
  assert.equal(started.body.data.appointment.status, "IN_CONSULTATION");
  const startedAgain = await as(app, doctorAyesha).post(`/api/v1/queue/${waitingEntry.id}/start`).send({});
  assert.equal(startedAgain.status, 409);
  // Skipping is not allowed once the consultation has started.
  assert.equal((await as(app, reception).post(`/api/v1/queue/${waitingEntry.id}/skip`).send({})).status, 409);

  // Public display now lists the entry as "serving" (called / in consultation).
  const pub = await request(app).get("/api/v1/queue/public").query({ branchId: data.branches.dhk.id });
  assert.equal(pub.body.data.serving.length, 1);
  assert.equal(pub.body.data.serving[0].queueNumber, 2);
  assert.equal(pub.body.data.serving[0].status, "IN_CONSULTATION");
  assert.equal(pub.body.data.waiting.length, 0);

  // Complete from the queue.
  const completed = await as(app, doctorAyesha).post(`/api/v1/queue/${waitingEntry.id}/complete`).send({});
  assert.equal(completed.status, 200);
  assert.equal(completed.body.data.status, "COMPLETED");
  const appt = await prisma.appointment.findUnique({ where: { id: data.appointments.appt2.id } });
  assert.equal(appt.status, "COMPLETED");
  assert.equal((await as(app, reception).post(`/api/v1/queue/${waitingEntry.id}/complete`).send({})).status, 409);

  // Skip: check in a new patient (appt3, Dr. Nusrat), call, then skip → appointment becomes NO_SHOW.
  const ci = await as(app, reception).post(`/api/v1/appointments/${data.appointments.appt3.id}/check-in`).send({});
  assert.equal(ci.status, 200);
  const entry3 = ci.body.data.queueEntry;
  assert.equal((await as(app, reception).post(`/api/v1/queue/${entry3.id}/call`).send({})).status, 200);
  const skipped = await as(app, reception).post(`/api/v1/queue/${entry3.id}/skip`).send({});
  assert.equal(skipped.status, 200);
  assert.equal(skipped.body.data.status, "SKIPPED");
  assert.ok(skipped.body.data.completedAt);
  const appt3 = await prisma.appointment.findUnique({ where: { id: data.appointments.appt3.id } });
  assert.equal(appt3.status, "NO_SHOW");
  assert.equal((await as(app, reception).post(`/api/v1/queue/${entry3.id}/skip`).send({})).status, 409);
  assert.equal((await as(app, reception).post("/api/v1/queue/00000000-0000-4000-8000-000000000000/call").send({})).status, 404);

  // Queue date filter validation and counts.
  assert.equal((await as(app, reception).get("/api/v1/queue").query({ date: "bad" })).status, 422);
  const after = await as(app, reception).get("/api/v1/queue");
  assert.equal(after.body.meta.counts.COMPLETED, 2, "seed completed entry + the one completed in this test");
  assert.equal(after.body.meta.counts.SKIPPED, 1);
  assert.equal(after.body.meta.counts.WAITING, undefined);
});

test("consultation: doctor records diagnosis, auto-generates invoice and optional lab order; only the treating doctor may edit", async () => {
  const { app, prisma, data } = await setup();
  const reception = await login(app, EMAILS.reception);
  const doctorNusrat = await login(app, EMAILS.doctorNusrat);
  const doctorAyesha = await login(app, EMAILS.doctor);
  const patientNusrat = await login(app, EMAILS.patientNusrat);
  const apptId = data.appointments.appt3.id;

  // appt3 is CONFIRMED for Dr. Nusrat today; consultation requires check-in first.
  const tooEarly = await as(app, doctorNusrat).post(`/api/v1/appointments/${apptId}/consultation`).send({ diagnosis: "Migraine" });
  assert.equal(tooEarly.status, 409);
  // Only the appointed doctor can record it; reception is rejected by role guard, other doctor by ownership.
  assert.equal((await as(app, reception).post(`/api/v1/appointments/${apptId}/consultation`).send({ diagnosis: "Migraine" })).status, 403);
  assert.equal((await as(app, doctorAyesha).post(`/api/v1/appointments/${apptId}/consultation`).send({ diagnosis: "Migraine" })).status, 403);

  const ci = await as(app, reception).post(`/api/v1/appointments/${apptId}/check-in`).send({});
  assert.equal(ci.status, 200);
  // Validation: diagnosis must be at least 2 characters, test ids must be UUIDs, bad dates rejected.
  assert.equal((await as(app, doctorNusrat).post(`/api/v1/appointments/${apptId}/consultation`).send({ diagnosis: "x" })).status, 422);
  assert.equal((await as(app, doctorNusrat).post(`/api/v1/appointments/${apptId}/consultation`).send({ diagnosis: "Migraine", diagnosticTestIds: ["nope"] })).status, 422);
  assert.equal((await as(app, doctorNusrat).post(`/api/v1/appointments/${apptId}/consultation`).send({ diagnosis: "Migraine", followUpDate: "tomorrow" })).status, 422);

  // Record with two lab tests ordered from the catalogue.
  const cbc = data.tests.CBC;
  const esr = data.tests.ESR;
  const payload = {
    symptoms: "Throbbing unilateral headache with nausea for 2 days",
    diagnosis: "Migraine without aura",
    notes: "Neuro exam normal. Trigger: sleep deprivation.",
    followUpInstructions: "Keep a headache diary; return if frequency increases.",
    followUpDate: "2031-01-15",
    diagnosticTestIds: [cbc.id, esr.id],
    orderNotes: "Baseline workup",
  };
  const recorded = await as(app, doctorNusrat).post(`/api/v1/appointments/${apptId}/consultation`).send(payload);
  assert.equal(recorded.status, 201);
  const { consultation, invoice, order } = recorded.body.data;
  assert.equal(consultation.diagnosis, "Migraine without aura");
  assert.equal(consultation.patient.id, data.patients.nusratA.id);
  assert.equal(consultation.doctor.id, data.doctors.nusrat.doctor.id);
  assert.ok(consultation.followUpDate.startsWith("2031-01-15"));
  assert.equal(consultation.orders.length, 1, "consultation embeds the created diagnostic order");

  // Auto-generated consultation invoice.
  assert.equal(invoice.appointmentId, apptId);
  assert.equal(invoice.subtotal, 1000);
  assert.equal(invoice.total, 1000);
  assert.equal(invoice.balance, 1000);
  assert.equal(invoice.status, "UNPAID");
  assert.equal(invoice.items.length, 1);
  assert.match(invoice.items[0].description, /Consultation - Dermatology with Dr\. Nusrat Jahan/);

  // Lab order + separate lab invoice covering both tests at catalogue prices (CBC 500 + ESR 250).
  assert.equal(order.status, "REQUESTED");
  assert.equal(order.patient.id, data.patients.nusratA.id);
  assert.equal(order.branch.id, data.branches.dhk.id);
  assert.equal(order.items.length, 2);
  assert.deepEqual(order.items.map((i) => i.test.code).sort(), ["CBC", "ESR"]);
  assert.equal(order.totalAmount, 750);
  const labInvoices = await prisma.invoice.findMany({ where: { orderId: order.id }, include: { items: true } });
  assert.equal(labInvoices.length, 1);
  assert.equal(Number(labInvoices[0].total), 750);
  assert.equal(labInvoices[0].items.length, 2);

  // Appointment and queue are completed atomically; notifications/audit recorded.
  const apptAfter = await prisma.appointment.findUnique({ where: { id: apptId }, include: { queueEntry: true, history: { orderBy: { createdAt: "asc" } } } });
  assert.equal(apptAfter.status, "COMPLETED");
  assert.ok(apptAfter.completedAt);
  assert.equal(apptAfter.queueEntry.status, "COMPLETED");
  assert.deepEqual(apptAfter.history.map((h) => h.toStatus), ["CONFIRMED", "CHECKED_IN", "COMPLETED"]);
  assert.ok(await prisma.notification.findFirst({ where: { userId: data.patients.nusratA.userId, title: "Consultation completed", resourceId: consultation.id } }));
  assert.ok(await prisma.notification.findFirst({ where: { userId: data.patients.nusratA.userId, title: "Diagnostic tests ordered", resourceId: order.id } }));
  assert.ok(await prisma.auditLog.findFirst({ where: { action: "CONSULTATION_COMPLETED", resourceId: consultation.id } }));
  assert.ok(await prisma.auditLog.findFirst({ where: { action: "DIAGNOSTIC_ORDER_CREATED", resourceId: order.id } }), "lab order creation is audited");

  // Duplicate recording is rejected.
  const duplicate = await as(app, doctorNusrat).post(`/api/v1/appointments/${apptId}/consultation`).send({ diagnosis: "Second opinion" });
  assert.equal(duplicate.status, 409);

  // Read access and scoping.
  const patientList = await as(app, patientNusrat).get("/api/v1/consultations");
  assert.equal(patientList.status, 200);
  const mine = patientList.body.data.find((c) => c.id === consultation.id);
  assert.ok(mine);
  assert.equal(mine.orders[0].items.length, 2);
  assert.equal((await as(app, doctorAyesha).get(`/api/v1/consultations/${consultation.id}`)).status, 403);
  assert.equal((await as(app, doctorNusrat).get(`/api/v1/consultations/${consultation.id}`)).status, 200);

  // Treating doctor can update the note; another doctor / patient cannot.
  const patched = await as(app, doctorNusrat).patch(`/api/v1/consultations/${consultation.id}`).send({ notes: "Updated plan: start preventive therapy." });
  assert.equal(patched.status, 200);
  assert.equal(patched.body.data.notes, "Updated plan: start preventive therapy.");
  assert.equal((await as(app, doctorAyesha).patch(`/api/v1/consultations/${consultation.id}`).send({ notes: "Hacked" })).status, 403);
  assert.equal((await as(app, patientNusrat).patch(`/api/v1/consultations/${consultation.id}`).send({ notes: "Self edit" })).status, 403);
  assert.equal((await as(app, doctorNusrat).patch(`/api/v1/consultations/${consultation.id}`).send({ diagnosis: "" })).status, 422);
});
