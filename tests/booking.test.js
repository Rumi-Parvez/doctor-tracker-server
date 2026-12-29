import test from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import { setup, login, as, addDays, firstAvailableSlot, EMAILS } from "./helpers.js";

/** Grab a seed context, a far-future date and the main doctor/branch IDs. */
async function ctx() {
  const s = await setup();
  const { data } = s;
  const doctorId = data.doctors.ayesha.doctor.id;
  const branchId = data.branches.dhk.id;
  const date = addDays(data.today, 30);
  return { ...s, data, doctorId, branchId, date };
}

test("availability: backend generates slots for a doctor/branch/day and month", async () => {
  const { app, data, doctorId, branchId, date } = await ctx();

  const res = await request(app).get(`/api/v1/doctors/${doctorId}/availability`).query({ date, branchId });
  assert.equal(res.status, 200);
  const day = res.body.data;
  assert.equal(day.date, date);
  assert.equal(day.disabled, false);
  assert.equal(day.doctor.fullName, "Ayesha Rahman");
  assert.equal(day.branch.id, branchId);
  assert.equal(day.slots.length, 16, "two 4-hour windows of 30-minute slots");
  assert.deepEqual(
    day.slots.map((s) => s.startTime),
    ["09:00", "09:30", "10:00", "10:30", "11:00", "11:30", "12:00", "12:30", "17:00", "17:30", "18:00", "18:30", "19:00", "19:30", "20:00", "20:30"]
  );
  assert.ok(day.slots.every((s) => s.status === "available" && s.available === true));
  assert.match(day.slots[0].startsAt, /T03:00:00\.000Z$/, "09:00 Dhaka = 03:00 UTC");

  // Alias endpoint returns the same payload.
  const alias = await request(app).get(`/api/v1/availability/doctors/${doctorId}/slots`).query({ date, branchId });
  assert.equal(alias.status, 200);
  assert.deepEqual(alias.body.data.slots, day.slots);

  // Month view.
  const month = date.slice(0, 7);
  const monthRes = await request(app).get(`/api/v1/doctors/${doctorId}/availability/month`).query({ month, branchId });
  assert.equal(monthRes.status, 200);
  assert.equal(monthRes.body.data.month, month);
  const target = monthRes.body.data.days.find((d) => d.date === date);
  assert.equal(target.availableCount, 16);
  assert.equal(target.totalCount, 16);
  assert.equal(target.disabled, false);
  const monthAlias = await request(app).get(`/api/v1/availability/doctors/${doctorId}/month`).query({ month, branchId });
  assert.equal(monthAlias.status, 200);
  assert.equal(monthAlias.body.data.days.length, monthRes.body.data.days.length);

  // Validation.
  assert.equal((await request(app).get(`/api/v1/doctors/${doctorId}/availability`).query({ date: "bad", branchId })).status, 422);
  assert.equal((await request(app).get(`/api/v1/doctors/${doctorId}/availability`).query({ branchId })).status, 422);
  // Branch is optional and defaults to the doctor's first active assignment; an invalid month is rejected.
  assert.equal((await request(app).get(`/api/v1/doctors/${doctorId}/availability/month`).query({ month })).status, 200);
  assert.ok([400, 422].includes((await request(app).get(`/api/v1/doctors/${doctorId}/availability/month`).query({ month: "2026-13" })).status));
  assert.equal((await request(app).get(`/api/v1/doctors/${doctorId}/availability/month`)).status, 422);
  assert.equal((await request(app).get(`/api/v1/doctors/00000000-0000-4000-8000-000000000000/availability`).query({ date, branchId })).status, 404);
  // Doctor not assigned to that branch.
  assert.equal((await request(app).get(`/api/v1/doctors/${doctorId}/availability`).query({ date, branchId: data.branches.ctg.id })).status, 400);
  assert.equal((await request(app).get(`/api/v1/doctors/${doctorId}/availability/month`).query({ month, branchId: data.branches.ctg.id })).status, 400);
});

test("booking: hold → held slot → confirm → booked slot, release and expiry", async () => {
  const { app, prisma, doctorId, branchId, date } = await ctx();
  const rahim = await login(app, EMAILS.patient);
  const fatema = await login(app, EMAILS.patientFatema);

  // Hold 10:00 as Rahim.
  const holdRes = await as(app, rahim).post("/api/v1/appointments/holds").send({ doctorId, branchId, date, startTime: "10:00" });
  assert.equal(holdRes.status, 201);
  const hold = holdRes.body.data;
  assert.ok(hold.id);
  assert.ok(hold.expiresInSeconds > 0 && hold.expiresInSeconds <= 300);
  assert.equal(hold.status, "ACTIVE");

  // Availability marks the slot as held (still visible, not bookable).
  let slots = (await request(app).get(`/api/v1/doctors/${doctorId}/availability`).query({ date, branchId })).body.data.slots;
  assert.equal(slots.find((s) => s.startTime === "10:00").status, "held");

  // Another patient cannot hold or book the held slot.
  const fatemaHold = await as(app, fatema).post("/api/v1/appointments/holds").send({ doctorId, branchId, date, startTime: "10:00" });
  assert.equal(fatemaHold.status, 409);
  assert.equal(fatemaHold.body.code, "SLOT_HELD");
  const fatemaBook = await as(app, fatema).post("/api/v1/appointments").send({ doctorId, branchId, date, startTime: "10:00" });
  assert.equal(fatemaBook.status, 409);
  assert.equal(fatemaBook.body.code, "SLOT_HELD");
  // Using someone else's reservation id is forbidden.
  const steal = await as(app, fatema).post("/api/v1/appointments").send({ doctorId, branchId, date, startTime: "10:00", reservationId: hold.id });
  assert.equal(steal.status, 403);

  // Owner confirms using the reservation.
  const booked = await as(app, rahim).post("/api/v1/appointments").send({ doctorId, branchId, date, startTime: "10:00", reservationId: hold.id, notes: "First visit" });
  assert.equal(booked.status, 201);
  const appt = booked.body.data;
  assert.equal(appt.status, "CONFIRMED");
  assert.equal(appt.consultationFee, 800);
  assert.equal(appt.patient.id, (await as(app, rahim).get("/api/v1/patients/me")).body.data.id);
  assert.equal(appt.doctor.id, doctorId);
  assert.ok(appt.history.some((h) => h.toStatus === "CONFIRMED" && /hold/i.test(h.note)));
  const storedHold = await prisma.slotReservation.findUnique({ where: { id: hold.id } });
  assert.equal(storedHold.status, "CONVERTED");

  // Slot now shows booked; rebooking or holding is rejected.
  slots = (await request(app).get(`/api/v1/doctors/${doctorId}/availability`).query({ date, branchId })).body.data.slots;
  assert.equal(slots.find((s) => s.startTime === "10:00").status, "booked");
  const again = await as(app, fatema).post("/api/v1/appointments").send({ doctorId, branchId, date, startTime: "10:00" });
  assert.equal(again.status, 409);
  assert.equal(again.body.code, "SLOT_TAKEN");
  const holdBooked = await as(app, fatema).post("/api/v1/appointments/holds").send({ doctorId, branchId, date, startTime: "10:00" });
  assert.equal(holdBooked.status, 409);
  assert.equal(holdBooked.body.code, "SLOT_TAKEN");

  // Release: Fatema holds 10:30, changes her mind and releases it; the slot becomes available to Rahim.
  const redeemHold = await as(app, fatema).post("/api/v1/appointments/holds").send({ doctorId, branchId, date, startTime: "10:30" });
  assert.equal(redeemHold.status, 201);
  // Rahim cannot release Fatema's hold.
  assert.equal((await as(app, rahim).delete(`/api/v1/appointments/holds/${redeemHold.body.data.id}`)).status, 403);
  const released = await as(app, fatema).delete(`/api/v1/appointments/holds/${redeemHold.body.data.id}`);
  assert.equal(released.status, 200);
  assert.equal(released.body.data.status, "RELEASED");
  slots = (await request(app).get(`/api/v1/doctors/${doctorId}/availability`).query({ date, branchId })).body.data.slots;
  assert.equal(slots.find((s) => s.startTime === "10:30").status, "available");
  const rahimTakes = await as(app, rahim).post("/api/v1/appointments").send({ doctorId, branchId, date, startTime: "10:30" });
  assert.equal(rahimTakes.status, 201);

  // Expiry: Fatema holds 11:00, time passes (simulated), slot frees up and stale hold id is rejected.
  const expiring = await as(app, fatema).post("/api/v1/appointments/holds").send({ doctorId, branchId, date, startTime: "11:00" });
  assert.equal(expiring.status, 201);
  await prisma.slotReservation.update({ where: { id: expiring.body.data.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
  slots = (await request(app).get(`/api/v1/doctors/${doctorId}/availability`).query({ date, branchId })).body.data.slots;
  assert.equal(slots.find((s) => s.startTime === "11:00").status, "available", "expired holds no longer block availability");
  const stale = await as(app, fatema).post("/api/v1/appointments").send({ doctorId, branchId, date, startTime: "11:00", reservationId: expiring.body.data.id });
  assert.equal(stale.status, 409);
  assert.equal(stale.body.code, "RESERVATION_EXPIRED");
  const afterExpiry = await as(app, rahim).post("/api/v1/appointments/holds").send({ doctorId, branchId, date, startTime: "11:00" });
  assert.equal(afterExpiry.status, 201, "slot can be held again once the previous hold expires");
});

test("booking: idempotency keys make hold and booking retries safe", async () => {
  const { app, prisma, doctorId, branchId, date } = await ctx();
  const rahim = await login(app, EMAILS.patient);

  const hold1 = await as(app, rahim).post("/api/v1/appointments/holds").set("Idempotency-Key", "hold-key-1").send({ doctorId, branchId, date, startTime: "12:00" });
  assert.equal(hold1.status, 201);
  const hold2 = await as(app, rahim).post("/api/v1/appointments/holds").set("Idempotency-Key", "hold-key-1").send({ doctorId, branchId, date, startTime: "12:00" });
  assert.equal(hold2.status, 201);
  assert.equal(hold2.body.data.id, hold1.body.data.id);
  const holdConflict = await as(app, rahim).post("/api/v1/appointments/holds").set("Idempotency-Key", "hold-key-1").send({ doctorId, branchId, date, startTime: "12:30" });
  assert.equal(holdConflict.status, 409);
  assert.equal(holdConflict.body.code, "IDEMPOTENCY_CONFLICT");

  const key = "booking-key-1";
  const first = await as(app, rahim).post("/api/v1/appointments").set("Idempotency-Key", key).send({ doctorId, branchId, date, startTime: "12:00", reservationId: hold1.body.data.id });
  assert.equal(first.status, 201);
  // Retry with the same key replays the original appointment rather than creating/booking a second one.
  const replay = await as(app, rahim).post("/api/v1/appointments").set("Idempotency-Key", key).send({ doctorId, branchId, date, startTime: "12:00", reservationId: hold1.body.data.id });
  assert.equal(replay.status, 201);
  assert.equal(replay.body.data.id, first.body.data.id);
  const replayDifferentSlot = await as(app, rahim).post("/api/v1/appointments").set("Idempotency-Key", key).send({ doctorId, branchId, date, startTime: "12:30" });
  assert.equal(replayDifferentSlot.status, 201);
  assert.equal(replayDifferentSlot.body.data.id, first.body.data.id);

  const count = await prisma.appointment.count({ where: { doctorId, startsAt: new Date("2000-01-01T00:00:00Z") } });
  assert.equal(count, 0);
  const actual = await prisma.appointment.count({ where: { doctorId, status: "CONFIRMED", startsAt: { gte: new Date(`${date}T00:00:00.000Z`) } } });
  assert.equal(actual, 1);

  // Same key sent in the body also works.
  const fatema = await login(app, EMAILS.patientFatema);
  const bodyKey1 = await as(app, fatema).post("/api/v1/appointments").send({ doctorId, branchId, date, startTime: "12:30", idempotencyKey: "body-key-1" });
  assert.equal(bodyKey1.status, 201);
  const bodyKey2 = await as(app, fatema).post("/api/v1/appointments").send({ doctorId, branchId, date, startTime: "12:30", idempotencyKey: "body-key-1" });
  assert.equal(bodyKey2.body.data.id, bodyKey1.body.data.id);
});

test("booking: schedule rules (past, closed exception, approved leave, unassigned branch, unscheduled time)", async () => {
  const { app, prisma, data, doctorId, branchId, date } = await ctx();
  const rahim = await login(app, EMAILS.patient);
  const manager = await login(app, EMAILS.manager);
  const nusrat = await login(app, EMAILS.doctorNusrat);

  // Yesterday's slots are all "past".
  const yesterday = addDays(data.today, -1);
  const pastDay = await request(app).get(`/api/v1/doctors/${doctorId}/availability`).query({ date: yesterday, branchId });
  assert.equal(pastDay.status, 200);
  assert.ok(pastDay.body.data.slots.every((s) => s.status === "past"));
  const pastHold = await as(app, rahim).post("/api/v1/appointments/holds").send({ doctorId, branchId, date: yesterday, startTime: "09:00" });
  assert.equal(pastHold.status, 409);
  assert.equal(pastHold.body.code, "SLOT_PAST");
  const pastBook = await as(app, rahim).post("/api/v1/appointments").send({ doctorId, branchId, date: yesterday, startTime: "09:00" });
  assert.equal(pastBook.status, 409);
  assert.ok(["SLOT_PAST", "SLOT_UNAVAILABLE"].includes(pastBook.body.code));

  // Seed closes Dr. Nusrat's clinic 10 days from today.
  const closedDate = addDays(data.today, 10);
  const closedAvailability = await request(app).get(`/api/v1/doctors/${data.doctors.nusrat.doctor.id}/availability`).query({ date: closedDate, branchId });
  assert.equal(closedAvailability.status, 200);
  assert.equal(closedAvailability.body.data.disabled, true);
  assert.equal(closedAvailability.body.data.reason, "CLOSED");
  assert.equal(closedAvailability.body.data.slots.length, 0);
  const closedHold = await as(app, rahim).post("/api/v1/appointments/holds").send({ doctorId: data.doctors.nusrat.doctor.id, branchId, date: closedDate, startTime: "17:00" });
  assert.equal(closedHold.status, 409);
  assert.equal(closedHold.body.code, "SLOT_UNAVAILABLE");

  // Time outside the schedule window.
  const offSchedule = await as(app, rahim).post("/api/v1/appointments/holds").send({ doctorId, branchId, date, startTime: "14:00" });
  assert.equal(offSchedule.status, 409);
  assert.equal(offSchedule.body.code, "SLOT_UNAVAILABLE");

  // Branch where the doctor does not practise.
  const wrongBranch = await as(app, rahim).post("/api/v1/appointments/holds").send({ doctorId, branchId: data.branches.ctg.id, date, startTime: "09:00" });
  assert.equal(wrongBranch.status, 400);
  const badBranch = await as(app, rahim).post("/api/v1/appointments/holds").send({ doctorId, branchId: "not-a-uuid", date, startTime: "09:00" });
  assert.equal(badBranch.status, 422);
  assert.equal((await as(app, rahim).post("/api/v1/appointments/holds").send({ doctorId: "00000000-0000-4000-8000-000000000000", branchId, date, startTime: "09:00" })).status, 404);

  // Validation for booking payloads.
  assert.equal((await as(app, rahim).post("/api/v1/appointments").send({ doctorId, branchId, date: "30-12-2030", startTime: "09:00" })).status, 422);
  assert.equal((await as(app, rahim).post("/api/v1/appointments").send({ doctorId, branchId, date, startTime: "9am" })).status, 422);
  assert.equal((await as(app, rahim).post("/api/v1/appointments").send({ doctorId, branchId, date })).status, 422);

  // Leave flow with Dr. Nusrat: pending leave does not block availability; approval does and notifies booked patients.
  const leaveDate = addDays(data.today, 32);
  const leaveRes = await as(app, nusrat).post(`/api/v1/doctors/${data.doctors.nusrat.doctor.id}/leaves`).send({ startDate: leaveDate, endDate: addDays(leaveDate, 1), reason: "Medical conference", branchId });
  assert.equal(leaveRes.status, 201);
  assert.equal(leaveRes.body.data.status, "PENDING");
  const beforeApproval = await request(app).get(`/api/v1/doctors/${data.doctors.nusrat.doctor.id}/availability`).query({ date: leaveDate, branchId });
  assert.equal(beforeApproval.body.data.disabled, false);
  const upcoming = await as(app, rahim).post("/api/v1/appointments").send({ doctorId: data.doctors.nusrat.doctor.id, branchId, date: leaveDate, startTime: "17:00" });
  assert.equal(upcoming.status, 201);

  // A doctor from another branch cannot approve; the Dhanmondi manager can.
  const otherManager = await login(app, EMAILS.managerGul);
  assert.equal((await as(app, otherManager).patch(`/api/v1/leaves/${leaveRes.body.data.id}`).send({ status: "APPROVED" })).status, 403);
  const approved = await as(app, manager).patch(`/api/v1/leaves/${leaveRes.body.data.id}`).send({ status: "APPROVED", note: "Approved" });
  assert.equal(approved.status, 200);
  assert.equal(approved.body.data.status, "APPROVED");
  assert.equal(approved.body.meta.affectedAppointments, 1);
  const notified = await prisma.notification.findFirst({ where: { userId: data.patients.rahim.userId, title: { contains: "Doctor unavailable" }, resourceId: upcoming.body.data.id } });
  assert.ok(notified, "patient was notified about the affected appointment");
  const doubleApprove = await as(app, manager).patch(`/api/v1/leaves/${leaveRes.body.data.id}`).send({ status: "REJECTED" });
  assert.equal(doubleApprove.status, 409);

  const afterApproval = await request(app).get(`/api/v1/doctors/${data.doctors.nusrat.doctor.id}/availability`).query({ date: leaveDate, branchId });
  assert.equal(afterApproval.body.data.disabled, true);
  assert.equal(afterApproval.body.data.reason, "LEAVE");
  const leaveDate2 = addDays(leaveDate, 1);
  assert.equal((await request(app).get(`/api/v1/doctors/${data.doctors.nusrat.doctor.id}/availability`).query({ date: leaveDate2, branchId })).body.data.reason, "LEAVE");
  const bookOnLeave = await as(app, rahim).post("/api/v1/appointments").send({ doctorId: data.doctors.nusrat.doctor.id, branchId, date: leaveDate, startTime: "18:00" });
  assert.equal(bookOnLeave.status, 409);
  assert.equal(bookOnLeave.body.code, "SLOT_UNAVAILABLE");

  // Pending leave seeded for Dr. Tanvir (8 days from today) can be rejected by the manager.
  const pendingLeaves = await as(app, manager).get(`/api/v1/doctors/${data.doctors.tanvir.doctor.id}/leaves`);
  assert.equal(pendingLeaves.status, 200);
  const pending = pendingLeaves.body.data.find((l) => l.status === "PENDING");
  assert.ok(pending);
  const rejected = await as(app, manager).patch(`/api/v1/leaves/${pending.id}`).send({ status: "REJECTED", note: "Please reschedule" });
  assert.equal(rejected.status, 200);
  assert.equal(rejected.body.data.status, "REJECTED");
  const disabledReason = await request(app).get(`/api/v1/doctors/${data.doctors.tanvir.doctor.id}/availability`).query({ date: addDays(data.today, 8), branchId });
  assert.equal(disabledReason.body.data.disabled, false, "rejected leave does not block availability");
});

test("booking: staff booking rules, reschedule, cancel and no-show", async () => {
  const { app, prisma, data, doctorId, branchId, date } = await ctx();
  const reception = await login(app, EMAILS.reception);
  const rahim = await login(app, EMAILS.patient);
  const fatema = await login(app, EMAILS.patientFatema);
  const admin = await login(app, EMAILS.admin);

  // Staff must supply a patient.
  const noPatient = await as(app, reception).post("/api/v1/appointments").send({ doctorId, branchId, date, startTime: "17:00" });
  assert.equal(noPatient.status, 422);
  const staffBooked = await as(app, reception).post("/api/v1/appointments").send({ patientId: data.patients.rahim.id, doctorId, branchId, date, startTime: "17:00", notes: "Reception booking" });
  assert.equal(staffBooked.status, 201);
  assert.equal(staffBooked.body.data.patient.id, data.patients.rahim.id);
  assert.equal(staffBooked.body.data.branch.id, branchId);

  // Admin can book at any branch. Dr. Sadia's Gulshan clinic runs on Sundays and Wednesdays, so find the next such day.
  let gulDate = date;
  for (let i = 0; i < 7; i++) {
    const check = addDays(date, i);
    const slots = (await request(app).get(`/api/v1/doctors/${data.doctors.sadia.doctor.id}/availability`).query({ date: check, branchId: data.branches.gul.id })).body.data.slots;
    if (slots.some((s) => s.startTime === "18:00" && s.available)) { gulDate = check; break; }
  }
  const adminBooked = await as(app, admin).post("/api/v1/appointments").send({ patientId: data.patients.karim.id, doctorId: data.doctors.sadia.doctor.id, branchId: data.branches.gul.id, date: gulDate, startTime: "18:00" });
  assert.equal(adminBooked.status, 201);
  assert.equal(adminBooked.body.data.consultationFee, 1400, "Gulshan branch fee applies");

  // Reschedule the seeded appointment appt7 (Rahim, tomorrow 10:00 with Ayesha at Dhanmondi).
  const appt7 = data.appointments.appt7;
  const target = addDays(data.today, 33);
  const targetSlot = await firstAvailableSlot(app, doctorId, branchId, target, { skip: 2 }); // 10:00
  assert.equal(targetSlot.startTime, "10:00");
  assert.equal((await as(app, fatema).post(`/api/v1/appointments/${appt7.id}/reschedule`).send({ date: target, startTime: "10:00" })).status, 403);
  const rescheduled = await as(app, rahim).post(`/api/v1/appointments/${appt7.id}/reschedule`).send({ date: target, startTime: "10:00", reason: "Travel" });
  assert.equal(rescheduled.status, 201);
  assert.equal(rescheduled.body.data.status, "CONFIRMED");
  assert.equal(rescheduled.body.data.rescheduledFromId, appt7.id);
  assert.equal(rescheduled.body.data.startsAt, targetSlot.startsAt);
  assert.equal((await as(app, rahim).get(`/api/v1/appointments/${appt7.id}`)).body.data.status, "RESCHEDULED");

  // Old slot is released, new slot is blocked.
  const tomorrowSlots = (await request(app).get(`/api/v1/doctors/${doctorId}/availability`).query({ date: data.tomorrow, branchId })).body.data.slots;
  assert.equal(tomorrowSlots.find((s) => s.startTime === "10:00").status, "available");
  const targetSlots = (await request(app).get(`/api/v1/doctors/${doctorId}/availability`).query({ date: target, branchId })).body.data.slots;
  assert.equal(targetSlots.find((s) => s.startTime === "10:00").status, "booked");
  // Rescheduling a RESCHEDULED appointment is rejected; booking into the new slot is rejected.
  assert.equal((await as(app, rahim).post(`/api/v1/appointments/${appt7.id}/reschedule`).send({ date: target, startTime: "10:30" })).status, 409);
  assert.equal((await as(app, fatema).post("/api/v1/appointments").send({ doctorId, branchId, date: target, startTime: "10:00" })).status, 409);
  // Rescheduling into an already-booked slot is rejected.
  const clash = await as(app, rahim).post(`/api/v1/appointments/${rescheduled.body.data.id}/reschedule`).send({ date: target, startTime: "10:00" });
  assert.equal(clash.status, 409);
  assert.equal(clash.body.code, "SLOT_TAKEN");

  // Patient cancels their own appointment → slot becomes bookable again.
  const cancelled = await as(app, rahim).post(`/api/v1/appointments/${rescheduled.body.data.id}/cancel`).send({ reason: "No longer needed" });
  assert.equal(cancelled.status, 200);
  assert.equal(cancelled.body.data.status, "CANCELLED");
  assert.equal(cancelled.body.data.cancelReason, "No longer needed");
  const afterCancelSlots = (await request(app).get(`/api/v1/doctors/${doctorId}/availability`).query({ date: target, branchId })).body.data.slots;
  assert.equal(afterCancelSlots.find((s) => s.startTime === "10:00").status, "available");
  const rebook = await as(app, fatema).post("/api/v1/appointments").send({ doctorId, branchId, date: target, startTime: "10:00" });
  assert.equal(rebook.status, 201);
  // A cancelled appointment cannot be cancelled again.
  assert.equal((await as(app, rahim).post(`/api/v1/appointments/${rescheduled.body.data.id}/cancel`).send({})).status, 409);
  // Another patient cannot cancel this new appointment.
  assert.equal((await as(app, rahim).post(`/api/v1/appointments/${rebook.body.data.id}/cancel`).send({})).status, 403);

  // Staff cancel notifies the patient.
  const staffCancel = await as(app, reception).post(`/api/v1/appointments/${rebook.body.data.id}/cancel`).send({ reason: "Doctor emergency" });
  assert.equal(staffCancel.status, 200);
  const cancelNote = await prisma.notification.findFirst({ where: { userId: data.patients.fatema.userId, title: "Appointment cancelled", resourceId: rebook.body.data.id } });
  assert.ok(cancelNote);

  // No-show: only staff/doctor, not patient; invalid transitions rejected.
  const appt8 = data.appointments.appt8;
  assert.equal((await as(app, fatema).post(`/api/v1/appointments/${appt8.id}/no-show`).send({})).status, 403);
  assert.equal((await as(app, reception).post(`/api/v1/appointments/${appt8.id}/no-show`).send({ note: "Did not arrive" })).status, 200);
  const noShow = await as(app, reception).get(`/api/v1/appointments/${appt8.id}`);
  assert.equal(noShow.body.data.status, "NO_SHOW");
  // No-show appointments free the slot.
  const tomSlots2 = (await request(app).get(`/api/v1/doctors/${doctorId}/availability`).query({ date: data.tomorrow, branchId })).body.data.slots;
  assert.equal(tomSlots2.find((s) => s.startTime === "17:00").status, "available");
  // Completed appointment cannot be marked no-show.
  assert.equal((await as(app, reception).post(`/api/v1/appointments/${data.appointments.appt1.id}/no-show`).send({})).status, 409);
  // History trail records the transitions.
  const history = await as(app, rahim).get(`/api/v1/appointments/${appt7.id}/history`);
  assert.equal(history.status, 200);
  assert.deepEqual(history.body.data.map((h) => h.toStatus), ["CONFIRMED", "RESCHEDULED"]);
});
