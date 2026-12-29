import test from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import { setup, login, as, addDays, EMAILS } from "./helpers.js";

async function baseCtx() {
  const s = await setup();
  const { data } = s;
  return {
    ...s,
    doctorId: data.doctors.ayesha.doctor.id,
    branchId: data.branches.dhk.id,
    date: addDays(data.today, 40),
    ids: {
      rahim: data.patients.rahim.id,
      fatema: data.patients.fatema.id,
      nusrat: data.patients.nusratA.id,
      karim: data.patients.karim.id,
    },
  };
}

test("concurrency: simultaneous direct bookings for the same slot produce exactly one appointment", async () => {
  const { app, prisma, doctorId, branchId, date, ids } = await baseCtx();
  const tokens = await Promise.all([
    login(app, EMAILS.patient),
    login(app, EMAILS.patientFatema),
    login(app, EMAILS.patientNusrat),
    login(app, EMAILS.patientKarim),
  ]);
  const payloads = [
    { doctorId, branchId, date, startTime: "09:00" },
    { doctorId, branchId, date, startTime: "09:00" },
    { doctorId, branchId, date, startTime: "09:00" },
    { doctorId, branchId, date, startTime: "09:00" },
  ];

  const started = new Date();
  const results = await Promise.all(tokens.map((t, i) => as(app, t).post("/api/v1/appointments").send(payloads[i])));
  const elapsed = Date.now() - started;
  const codes = results.map((r) => r.status).sort();
  assert.deepEqual(codes, [201, 409, 409, 409], `exactly one winner expected, got ${JSON.stringify(results.map((r) => [r.status, r.body.code]))}`);
  const winner = results.find((r) => r.status === 201);
  assert.equal(winner.body.data.status, "CONFIRMED");
  assert.equal(winner.body.data.doctor.id, doctorId);
  const losers = results.filter((r) => r.status !== 201);
  assert.ok(losers.every((r) => ["SLOT_TAKEN", "SLOT_HELD"].includes(r.body.code)), "losers get a clear slot conflict code");
  // All losers must be distinct diagnosis-friendly errors; none may be a 500 or validation failure.
  assert.ok(elapsed < 15000, `requests should finish promptly (took ${elapsed} ms)`);

  const appointments = await prisma.appointment.findMany({ where: { doctorId, branchId, status: "CONFIRMED" } });
  const inSlot = appointments.filter((a) => a.startsAt.toISOString() === winner.body.data.startsAt);
  assert.equal(inSlot.length, 1, "database contains exactly one appointment for the slot");
  assert.equal(inSlot[0].patientId, winner.body.data.patient.id);
  assert.ok(Object.values(ids).includes(inSlot[0].patientId), "winner belongs to one of the competing patients");
});

test("concurrency: simultaneous holds for the same slot elect a single holder", async () => {
  const { app, prisma, doctorId, branchId, date } = await baseCtx();
  const tokens = await Promise.all([login(app, EMAILS.patient), login(app, EMAILS.patientFatema), login(app, EMAILS.patientNusrat)]);
  const results = await Promise.all(
    tokens.map((t) => as(app, t).post("/api/v1/appointments/holds").send({ doctorId, branchId, date, startTime: "10:00" }))
  );
  assert.deepEqual(results.map((r) => r.status).sort(), [201, 409, 409]);
  const losers = results.filter((r) => r.status === 409);
  assert.ok(losers.every((r) => r.body.code === "SLOT_HELD"));
  const activeHolds = await prisma.slotReservation.findMany({ where: { doctorId, status: "ACTIVE", startsAt: new Date(`${date}T04:00:00.000Z`) } });
  assert.equal(activeHolds.length, 1);
  const slots = (await request(app).get(`/api/v1/doctors/${doctorId}/availability`).query({ date, branchId })).body.data.slots;
  assert.equal(slots.find((s) => s.startTime === "10:00").status, "held");
});

test("concurrency: one hold confirmed by parallel retries yields one appointment; retried with idempotency key is fully replay-safe", async () => {
  const { app, prisma, doctorId, branchId, date } = await baseCtx();
  const rahim = await login(app, EMAILS.patient);
  const fatema = await login(app, EMAILS.patientFatema);

  // One holder, three parallel confirmations using the reservation (no idempotency key).
  const hold = await as(app, rahim).post("/api/v1/appointments/holds").send({ doctorId, branchId, date, startTime: "11:00" });
  assert.equal(hold.status, 201);
  const confirms = await Promise.all([
    as(app, rahim).post("/api/v1/appointments").send({ doctorId, branchId, date, startTime: "11:00", reservationId: hold.body.data.id }),
    as(app, rahim).post("/api/v1/appointments").send({ doctorId, branchId, date, startTime: "11:00", reservationId: hold.body.data.id }),
    as(app, rahim).post("/api/v1/appointments").send({ doctorId, branchId, date, startTime: "11:00", reservationId: hold.body.data.id }),
  ]);
  assert.equal(confirms.filter((r) => r.status === 201).length, 1);
  assert.equal(confirms.filter((r) => r.status === 409).length, 2);
  assert.ok(confirms.filter((r) => r.status === 409).every((r) => ["SLOT_TAKEN", "RESERVATION_EXPIRED"].includes(r.body.code)));
  const bookedCount = await prisma.appointment.count({ where: { doctorId, startsAt: new Date(`${date}T05:00:00.000Z`) } });
  assert.equal(bookedCount, 1);

  // Now a fresh patient fires four parallel requests with the SAME idempotency key (network retry storm).
  const key = "parallel-idem-key-1";
  const retries = await Promise.all(
    Array.from({ length: 4 }, () =>
      as(app, fatema).post("/api/v1/appointments").set("Idempotency-Key", key).send({ doctorId, branchId, date, startTime: "11:30" })
    )
  );
  assert.ok(retries.every((r) => r.status === 201), `all retries replay successfully: ${JSON.stringify(retries.map((r) => [r.status, r.body.code, r.body.message]))}`);
  const ids = new Set(retries.map((r) => r.body.data.id));
  assert.equal(ids.size, 1, "all idempotent retries return the same appointment id");
  const count = await prisma.appointment.count({ where: { doctorId, startsAt: new Date(`${date}T05:30:00.000Z`) } });
  assert.equal(count, 1, "only one appointment row exists for the retried slot");
  const storedKey = await prisma.idempotencyKey.findFirst({ where: { key: { endsWith: key } } });
  assert.ok(storedKey, "idempotency key was stored");
});

test("concurrency: a single patient cannot hold two overlapping windows or double-book via different slots", async () => {
  const { app, prisma, doctorId, branchId, date } = await baseCtx();
  const rahim = await login(app, EMAILS.patient);

  // Double-submit of the same hold with different idempotency keys must still allow only one active hold for the slot.
  const [h1, h2] = await Promise.all([
    as(app, rahim).post("/api/v1/appointments/holds").set("Idempotency-Key", "k-a").send({ doctorId, branchId, date, startTime: "12:00" }),
    as(app, rahim).post("/api/v1/appointments/holds").set("Idempotency-Key", "k-b").send({ doctorId, branchId, date, startTime: "12:00" }),
  ]);
  assert.deepEqual([h1.status, h2.status].sort(), [201, 409]);
  const active = await prisma.slotReservation.count({ where: { doctorId, status: "ACTIVE", startsAt: new Date(`${date}T06:00:00.000Z`) } });
  assert.equal(active, 1);

  // The winning hold can still be converted once.
  const holdRes = h1.status === 201 ? h1 : h2;
  const booked = await as(app, rahim).post("/api/v1/appointments").send({
    doctorId, branchId, date, startTime: "12:00", reservationId: holdRes.body.data.id, idempotencyKey: "different-key",
  });
  assert.equal(booked.status, 201);
  // Same reservation replayed under another idempotency key must not create a duplicate.
  const replayOtherKey = await as(app, rahim).post("/api/v1/appointments").send({
    doctorId, branchId, date, startTime: "12:00", reservationId: holdRes.body.data.id, idempotencyKey: "yet-another-key",
  });
  assert.equal(replayOtherKey.status, 409);
  const bookedRows = await prisma.appointment.count({ where: { doctorId, startsAt: new Date(`${date}T06:00:00.000Z`) } });
  assert.equal(bookedRows, 1);
});
