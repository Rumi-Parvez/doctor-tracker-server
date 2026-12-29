import test from "node:test";
import assert from "node:assert/strict";
import {
  addDaysStr,
  dayOfWeekForDate,
  formatInTz,
  isValidDateStr,
  monthRange,
  todayStrInTz,
  zonedDateTimeToUtc,
} from "../src/utils/time.js";
import { calculateInvoiceTotals } from "../src/services/billing.service.js";
import { computeDaySlots, findSlot, disabledReasonMessage } from "../src/services/availability.service.js";
import { can, permissionsFor } from "../src/config/permissions.js";
import { hashPassword, verifyPassword, signAccessToken, verifyToken, makeReference } from "../src/utils/auth.js";

test("time helpers: timezone conversion for Asia/Dhaka", () => {
  const utc = zonedDateTimeToUtc("2026-12-30", "10:00", "Asia/Dhaka");
  assert.equal(utc.toISOString(), "2026-12-30T04:00:00.000Z");
  assert.equal(formatInTz(utc, "Asia/Dhaka"), "2026-12-30 10:00");
  assert.equal(addDaysStr("2026-12-31", 1), "2027-01-01");
  assert.equal(dayOfWeekForDate("2026-12-27"), 0, "2026-12-27 is a Sunday");
  assert.equal(monthRange("2026-02").length, 28);
  assert.equal(monthRange("2028-02").length, 29);
  assert.equal(isValidDateStr("2026-02-30"), false);
  assert.equal(isValidDateStr("2026-12-31"), true);
  assert.match(todayStrInTz("Asia/Dhaka", new Date("2026-12-27T20:00:00.000Z")), /^2026-12-28$/);
});

test("money: invoice totals use integer minor units and reject impossible discounts", () => {
  const totals = calculateInvoiceTotals(
    [
      { description: "Consultation", quantity: 1, unitPrice: 1000 },
      { description: "Procedure", quantity: 2, unitPrice: 250.5 },
    ],
    1
  );
  assert.equal(totals.subtotalCents, 150100);
  assert.equal(totals.discountCents, 100);
  assert.equal(totals.totalCents, 150000);
  assert.equal(totals.normalizedItems[1].totalCents, 50100);

  // 0.1 + 0.2 style floating point traps
  const small = calculateInvoiceTotals([{ description: "X", quantity: 3, unitPrice: 0.1 }], 0);
  assert.equal(small.totalCents, 30);

  assert.throws(() => calculateInvoiceTotals([{ description: "X", quantity: 1, unitPrice: 100 }], 101), /Discount cannot exceed subtotal/);
  assert.throws(() => calculateInvoiceTotals([{ description: "X", quantity: 1, unitPrice: -5 }], 0), /cannot be negative/);
});

function makeCtx(overrides = {}) {
  const branch = { id: "b1", timezone: "Asia/Dhaka", isActive: true };
  const now = new Date("2026-12-20T00:00:00.000Z");
  return {
    doctor: { id: "d1", consultationFee: 500, isActive: true, user: { status: "ACTIVE" } },
    assignment: { doctorId: "d1", branchId: "b1", isActive: true, consultationFee: 600 },
    branch,
    schedules: [{ id: "s1", doctorId: "d1", branchId: "b1", dayOfWeek: 0, startTime: "09:00", endTime: "11:00", slotDuration: 30, breakStart: null, breakEnd: null, isActive: true }],
    leaves: [],
    exceptions: [],
    appointments: [],
    reservations: [],
    now,
    ...overrides,
  };
}

test("availability: Sunday window of 09:00-11:00 yields four 30-minute slots", () => {
  const day = computeDaySlots(makeCtx(), "2026-12-27");
  assert.equal(day.disabled, false);
  assert.equal(day.slots.length, 4);
  assert.deepEqual(day.slots.map((s) => s.startTime), ["09:00", "09:30", "10:00", "10:30"]);
  assert.equal(day.slots[0].startsAt, "2026-12-27T03:00:00.000Z");
  assert.equal(day.slots[0].endsAt, "2026-12-27T03:30:00.000Z");
  assert.ok(day.slots.every((s) => s.status === "available"));
});

test("availability: breaks are excluded from generated slots", () => {
  const ctx = makeCtx({
    schedules: [{ id: "s1", doctorId: "d1", branchId: "b1", dayOfWeek: 0, startTime: "10:00", endTime: "14:00", slotDuration: 30, breakStart: "12:00", breakEnd: "12:30", isActive: true }],
  });
  const day = computeDaySlots(ctx, "2026-12-27");
  assert.deepEqual(day.slots.map((s) => s.startTime), ["10:00", "10:30", "11:00", "11:30", "12:30", "13:00", "13:30"]);
});

test("availability: irregular slot durations and overlapping windows are de-duplicated", () => {
  const ctx = makeCtx({
    schedules: [
      { id: "s1", doctorId: "d1", branchId: "b1", dayOfWeek: 0, startTime: "09:00", endTime: "10:00", slotDuration: 20, breakStart: null, breakEnd: null, isActive: true },
      { id: "s2", doctorId: "d1", branchId: "b1", dayOfWeek: 0, startTime: "09:30", endTime: "10:30", slotDuration: 30, breakStart: null, breakEnd: null, isActive: true },
    ],
  });
  const day = computeDaySlots(ctx, "2026-12-27");
  // 20-min window: 09:00, 09:20, 09:40; 30-min window: 09:30, 10:00 (09:30-10:00 ends 10:00 <= 10:30)
  assert.deepEqual(day.slots.map((s) => s.startTime), ["09:00", "09:20", "09:30", "09:40", "10:00"]);
});

test("availability: past, booked and held slots are marked unavailable", () => {
  const slotStart = new Date("2026-12-27T03:00:00.000Z"); // 09:00 Dhaka
  const slotEnd = new Date("2026-12-27T03:30:00.000Z");
  const ctx = makeCtx({
    now: new Date("2026-12-27T03:10:00.000Z"), // 09:10 Dhaka -> 09:00 is past
    appointments: [{ startsAt: new Date("2026-12-27T03:30:00.000Z"), endsAt: new Date("2026-12-27T04:00:00.000Z"), status: "CONFIRMED" }],
    reservations: [{ startsAt: new Date("2026-12-27T04:00:00.000Z"), endsAt: new Date("2026-12-27T04:30:00.000Z"), patientId: "p1", expiresAt: new Date("2026-12-27T05:00:00.000Z") }],
  });
  const day = computeDaySlots(ctx, "2026-12-27");
  const byTime = Object.fromEntries(day.slots.map((s) => [s.startTime, s]));
  assert.equal(byTime["09:00"].status, "past");
  assert.equal(byTime["09:30"].status, "booked");
  assert.equal(byTime["10:00"].status, "held");
  assert.equal(byTime["10:30"].status, "available");
  assert.equal(findSlot(day, "09:30").reason, "BOOKED");

  // Past by exact start instant is unavailable, future window is not.
  assert.equal(slotStart <= ctx.now, true);
  assert.equal(slotEnd > ctx.now, true);
});

test("availability: approved leave, closed exceptions and no-schedule days disable the day", () => {
  const date = "2026-12-27";
  const dateUtc = new Date("2026-12-27T00:00:00.000Z");

  const onLeave = computeDaySlots(makeCtx({ leaves: [{ branchId: null, startDate: new Date("2026-12-26T00:00:00.000Z"), endDate: new Date("2026-12-28T00:00:00.000Z") }] }), date);
  assert.equal(onLeave.disabled, true);
  assert.equal(onLeave.reason, "LEAVE");
  assert.match(disabledReasonMessage("LEAVE"), /approved leave/);

  const otherBranchLeave = computeDaySlots(makeCtx({ leaves: [{ branchId: "b2", startDate: dateUtc, endDate: dateUtc }] }), date);
  assert.equal(otherBranchLeave.disabled, false, "leave for another branch does not block this branch");

  const closed = computeDaySlots(makeCtx({ exceptions: [{ date: dateUtc, isClosed: true, startTime: null, endTime: null }] }), date);
  assert.equal(closed.disabled, true);
  assert.equal(closed.reason, "CLOSED");

  const noSchedule = computeDaySlots(makeCtx({ schedules: [] }), date);
  assert.equal(noSchedule.disabled, true);
  assert.equal(noSchedule.reason, "NO_SCHEDULE");
});

test("availability: an open exception replaces regular windows for that date", () => {
  const ctx = makeCtx({ exceptions: [{ date: new Date("2026-12-27T00:00:00.000Z"), isClosed: false, startTime: "16:00", endTime: "17:00" }] });
  const day = computeDaySlots(ctx, "2026-12-27");
  assert.equal(day.disabled, false);
  assert.deepEqual(day.slots.map((s) => s.startTime), ["16:00", "16:30"]);
});

test("permissions matrix: role boundaries", () => {
  assert.equal(can("SUPER_ADMIN", "anything.at.all"), true);
  assert.equal(can("BRANCH_MANAGER", "staff.manage"), true);
  assert.equal(can("BRANCH_MANAGER", "lab.review"), true);
  assert.equal(can("RECEPTIONIST", "billing.manage"), true);
  assert.equal(can("RECEPTIONIST", "staff.manage"), false);
  assert.equal(can("RECEPTIONIST", "lab.review"), false);
  assert.equal(can("LAB_TECHNICIAN", "lab.manage"), true);
  assert.equal(can("LAB_TECHNICIAN", "lab.review"), false);
  assert.equal(can("LAB_TECHNICIAN", "billing.manage"), false);
  assert.equal(can("LAB_REVIEWER", "lab.review"), true);
  assert.equal(can("LAB_REVIEWER", "lab.manage"), false);
  assert.equal(can("ACCOUNTANT", "billing.manage"), true);
  assert.equal(can("ACCOUNTANT", "patients.manage"), false);
  assert.equal(can("DOCTOR", "consultations.manage"), true);
  assert.equal(can("DOCTOR", "articles.author"), true);
  assert.equal(can("DOCTOR", "billing.manage"), false);
  assert.equal(can("PATIENT", "appointments.book"), true);
  assert.equal(can("PATIENT", "patients.read"), false);
  assert.deepEqual(permissionsFor("PATIENT"), ["appointments.book", "appointments.read", "lab.read", "billing.read"]);
});

test("auth utilities: password hashing, JWT typing and references", async () => {
  const hash = await hashPassword("Secret@123");
  assert.notEqual(hash, "Secret@123");
  assert.equal(await verifyPassword("Secret@123", hash), true);
  assert.equal(await verifyPassword("Wrong@123", hash), false);

  const token = signAccessToken({ id: "u1", role: "DOCTOR", branchId: "b1" });
  const payload = verifyToken(token);
  assert.equal(payload.sub, "u1");
  assert.equal(payload.role, "DOCTOR");
  assert.equal(payload.typ, "access");

  const ref1 = makeReference("APT");
  const ref2 = makeReference("APT");
  assert.match(ref1, /^APT-[A-Z0-9]+-[A-Z0-9]+$/);
  assert.notEqual(ref1, ref2);
});
