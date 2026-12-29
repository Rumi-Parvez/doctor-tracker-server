import { prisma } from "../config/prisma.js";
import { ApiError } from "../utils/api-response.js";
import {
  addDaysStr,
  dateStrToUtcDate,
  dayOfWeekForDate,
  isValidDateStr,
  isValidTimeStr,
  minutesToTime,
  monthRange,
  timeToMinutes,
  zonedDateTimeToUtc,
} from "../utils/time.js";

const BLOCKING_APPOINTMENT_STATUSES = ["CANCELLED", "NO_SHOW", "RESCHEDULED"];

function overlaps(aStart, aEnd, bStart, bEnd) {
  return aStart < bEnd && aEnd > bStart;
}

/**
 * Load everything needed to compute availability for a doctor/branch over a date range.
 * Accepts an optional Prisma transaction client.
 */
export async function loadAvailabilityContext({ doctorId, branchId, fromDate, toDate, client = prisma }) {
  if (!doctorId) throw new ApiError(400, "doctorId is required");
  if (!branchId) throw new ApiError(400, "branchId is required");
  if (!isValidDateStr(fromDate) || !isValidDateStr(toDate)) throw new ApiError(400, "Valid date range is required");

  const doctor = await client.doctor.findUnique({
    where: { id: doctorId },
    include: {
      user: { select: { id: true, fullName: true, status: true, avatar: true } },
      specialization: true,
    },
  });
  if (!doctor || !doctor.isActive || doctor.user.status !== "ACTIVE") {
    throw new ApiError(404, "Doctor not found or inactive");
  }

  const assignment = await client.doctorBranchAssignment.findUnique({
    where: { doctorId_branchId: { doctorId, branchId } },
  });
  if (!assignment || !assignment.isActive) {
    throw new ApiError(400, "This doctor is not available at the selected branch");
  }

  const branch = await client.branch.findUnique({ where: { id: branchId } });
  if (!branch || !branch.isActive) throw new ApiError(400, "Selected branch is not active");

  const rangeStartUtc = dateStrToUtcDate(fromDate);
  const rangeEndUtc = dateStrToUtcDate(addDaysStr(toDate, 1));
  const fromDateUtc = dateStrToUtcDate(fromDate);
  const toDateUtc = dateStrToUtcDate(toDate);

  const [schedules, leaves, exceptions, appointments, reservations] = await Promise.all([
    client.doctorSchedule.findMany({ where: { doctorId, branchId, isActive: true } }),
    client.doctorLeave.findMany({
      where: {
        doctorId,
        status: "APPROVED",
        startDate: { lte: toDateUtc },
        endDate: { gte: fromDateUtc },
      },
    }),
    client.scheduleException.findMany({
      where: { doctorId, branchId, date: { gte: fromDateUtc, lte: toDateUtc } },
    }),
    client.appointment.findMany({
      where: {
        doctorId,
        startsAt: { gte: rangeStartUtc, lt: rangeEndUtc },
        status: { notIn: BLOCKING_APPOINTMENT_STATUSES },
      },
      select: { id: true, startsAt: true, endsAt: true, status: true },
    }),
    client.slotReservation.findMany({
      where: {
        doctorId,
        status: "ACTIVE",
        expiresAt: { gt: new Date() },
        startsAt: { gte: rangeStartUtc, lt: rangeEndUtc },
      },
      select: { id: true, startsAt: true, endsAt: true, patientId: true, expiresAt: true },
    }),
  ]);

  return {
    doctor,
    assignment,
    branch,
    schedules,
    leaves,
    exceptions,
    appointments,
    reservations,
    now: new Date(),
  };
}

function windowSlots(startTime, endTime, slotDuration, breakStart, breakEnd) {
  const out = [];
  const start = timeToMinutes(startTime);
  const end = timeToMinutes(endTime);
  const duration = Math.max(5, Number(slotDuration) || 30);
  const bStart = breakStart ? timeToMinutes(breakStart) : null;
  const bEnd = breakEnd ? timeToMinutes(breakEnd) : null;
  for (let t = start; t + duration <= end; t += duration) {
    if (bStart !== null && bEnd !== null && t < bEnd && t + duration > bStart) continue;
    out.push({ startTime: minutesToTime(t), endTime: minutesToTime(t + duration) });
  }
  return out;
}

/**
 * Pure computation of one day's slots from a loaded context.
 */
export function computeDaySlots(ctx, dateStr, { ignoreHolds = false } = {}) {
  if (!isValidDateStr(dateStr)) throw new ApiError(400, "Date must be in YYYY-MM-DD format");
  const { branch, schedules, leaves, exceptions, appointments, reservations, now } = ctx;
  const dateUtc = dateStrToUtcDate(dateStr);
  const timezone = branch.timezone || "Asia/Dhaka";
  const dow = dayOfWeekForDate(dateStr);

  const onLeave = leaves.some(
    (l) =>
      (l.branchId === null || l.branchId === branch.id) &&
      l.startDate.getTime() <= dateUtc.getTime() &&
      l.endDate.getTime() >= dateUtc.getTime()
  );
  if (onLeave) {
    return { date: dateStr, dayOfWeek: dow, timezone, disabled: true, reason: "LEAVE", slots: [] };
  }

  const exception = exceptions.find((e) => e.date.getTime() === dateUtc.getTime());
  if (exception?.isClosed) {
    return { date: dateStr, dayOfWeek: dow, timezone, disabled: true, reason: "CLOSED", slots: [] };
  }

  const daySchedules = schedules.filter((s) => s.dayOfWeek === dow);
  const windows = [];
  if (exception && exception.startTime && exception.endTime) {
    const duration = daySchedules[0]?.slotDuration || 30;
    windows.push({ startTime: exception.startTime, endTime: exception.endTime, slotDuration: duration, breakStart: null, breakEnd: null });
  } else {
    for (const s of daySchedules) {
      windows.push({
        startTime: s.startTime,
        endTime: s.endTime,
        slotDuration: s.slotDuration,
        breakStart: s.breakStart,
        breakEnd: s.breakEnd,
      });
    }
  }

  if (!windows.length) {
    return { date: dateStr, dayOfWeek: dow, timezone, disabled: true, reason: "NO_SCHEDULE", slots: [] };
  }

  if (!isValidTimeStr(windows[0].startTime)) {
    return { date: dateStr, dayOfWeek: dow, timezone, disabled: true, reason: "NO_SCHEDULE", slots: [] };
  }

  const seen = new Map();
  for (const w of windows) {
    if (!isValidTimeStr(w.startTime) || !isValidTimeStr(w.endTime)) continue;
    if (timeToMinutes(w.endTime) <= timeToMinutes(w.startTime)) continue;
    for (const s of windowSlots(w.startTime, w.endTime, w.slotDuration, w.breakStart, w.breakEnd)) {
      if (!seen.has(s.startTime)) seen.set(s.startTime, s);
    }
  }

  const sorted = [...seen.values()].sort((a, b) => a.startTime.localeCompare(b.startTime));
  const slots = sorted.map((s) => {
    const startsAt = zonedDateTimeToUtc(dateStr, s.startTime, timezone);
    const durationMs = (timeToMinutes(s.endTime) - timeToMinutes(s.startTime)) * 60 * 1000;
    const endsAt = new Date(startsAt.getTime() + durationMs);
    let status = "available";
    let reason = null;
    if (startsAt.getTime() <= now.getTime()) {
      status = "past";
      reason = "PAST";
    } else if (appointments.some((a) => overlaps(startsAt, endsAt, a.startsAt, a.endsAt))) {
      status = "booked";
      reason = "BOOKED";
    } else if (!ignoreHolds && reservations.some((r) => overlaps(startsAt, endsAt, r.startsAt, r.endsAt))) {
      status = "held";
      reason = "HELD";
    }
    return {
      startTime: s.startTime,
      endTime: s.endTime,
      startsAt: startsAt.toISOString(),
      endsAt: endsAt.toISOString(),
      status,
      reason,
      available: status === "available",
    };
  });

  return { date: dateStr, dayOfWeek: dow, timezone, disabled: false, reason: null, slots };
}

export function findSlot(day, startTime) {
  if (!day || !Array.isArray(day.slots)) return null;
  return day.slots.find((s) => s.startTime === startTime) || null;
}

const DISABLED_MESSAGES = {
  LEAVE: "Doctor is on approved leave on this date",
  CLOSED: "Doctor is unavailable on this date (schedule closed)",
  NO_SCHEDULE: "Doctor has no schedule at this branch on this date",
};

export function disabledReasonMessage(reason) {
  return DISABLED_MESSAGES[reason] || "Doctor is unavailable on this date";
}

export async function getDayAvailability({ doctorId, branchId, date, client = prisma, ignoreHolds = false }) {
  if (!isValidDateStr(date)) throw new ApiError(400, "date must be in YYYY-MM-DD format");
  const ctx = await loadAvailabilityContext({ doctorId, branchId, fromDate: date, toDate: date, client });
  const day = computeDaySlots(ctx, date, { ignoreHolds });
  return {
    doctor: {
      id: ctx.doctor.id,
      fullName: ctx.doctor.user.fullName,
      doctorCode: ctx.doctor.doctorCode,
      specialization: ctx.doctor.specialization?.name || "",
      consultationFee: Number(ctx.assignment.consultationFee ?? ctx.doctor.consultationFee),
      avatar: ctx.doctor.user.avatar,
    },
    branch: {
      id: ctx.branch.id,
      name: ctx.branch.name,
      code: ctx.branch.code,
      timezone: ctx.branch.timezone,
      address: ctx.branch.address,
      city: ctx.branch.city,
    },
    ...day,
  };
}

export async function getMonthAvailability({ doctorId, branchId, month, client = prisma }) {
  const dates = monthRange(month);
  if (!dates) throw new ApiError(400, "month must be in YYYY-MM format");
  const ctx = await loadAvailabilityContext({ doctorId, branchId, fromDate: dates[0], toDate: dates[dates.length - 1], client });
  const days = dates.map((date) => {
    const day = computeDaySlots(ctx, date);
    const availableCount = day.slots.filter((s) => s.status === "available").length;
    const totalCount = day.slots.length;
    return {
      date,
      dayOfWeek: day.dayOfWeek,
      disabled: day.disabled || availableCount === 0,
      reason: day.reason || (availableCount === 0 ? (totalCount === 0 ? "NO_SCHEDULE" : "FULL") : null),
      availableCount,
      totalCount,
    };
  });
  return {
    doctor: {
      id: ctx.doctor.id,
      fullName: ctx.doctor.user.fullName,
      doctorCode: ctx.doctor.doctorCode,
      specialization: ctx.doctor.specialization?.name || "",
      consultationFee: Number(ctx.assignment.consultationFee ?? ctx.doctor.consultationFee),
    },
    branch: { id: ctx.branch.id, name: ctx.branch.name, code: ctx.branch.code, timezone: ctx.branch.timezone },
    month,
    days,
  };
}

export { overlaps };
