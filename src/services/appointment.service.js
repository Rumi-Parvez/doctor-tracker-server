import { prisma } from "../config/prisma.js";
import { env } from "../config/env.js";
import { ApiError } from "../utils/api-response.js";
import { makeReference } from "../utils/auth.js";
import { toCents, fromCents } from "../utils/money.js";
import { dateStrToUtcDate, formatInTz, isValidDateStr, isValidTimeStr, zonedDateTimeToUtc } from "../utils/time.js";
import {
  loadAvailabilityContext,
  computeDaySlots,
  findSlot,
  disabledReasonMessage,
  overlaps,
} from "./availability.service.js";
import { createInvoiceInTx } from "./billing.service.js";
import { createDiagnosticOrderInTx, ORDER_INCLUDE } from "./diagnostics.service.js";
import { notify } from "./notification.service.js";
import { writeAudit } from "./audit.service.js";
import { emitQueueUpdate, emitToRoom } from "../realtime/socket.js";

const BLOCKING_STATUSES = ["CANCELLED", "NO_SHOW", "RESCHEDULED"];

export const APPT_INCLUDE = {
  patient: { include: { user: { select: { id: true, fullName: true, email: true, phone: true, avatar: true } } } },
  doctor: {
    include: {
      user: { select: { id: true, fullName: true, email: true, avatar: true } },
      specialization: true,
    },
  },
  branch: true,
  bookedBy: { select: { id: true, fullName: true, role: true } },
  history: { orderBy: { createdAt: "asc" } },
  queueEntry: true,
  consultation: true,
  invoices: { include: { items: true, payments: true, refunds: true } },
};

async function lockSlot(tx, doctorId, date) {
  // pg_advisory_xact_lock returns void, which Prisma cannot deserialize — cast to text.
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`slot:${doctorId}:${date}`}))::text AS lock`;
}

async function lockQueue(tx, branchId, doctorId, localDate) {
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`queue:${branchId}:${doctorId}:${localDate}`}))::text AS lock`;
}

export async function expireReservations(client = prisma) {
  return client.slotReservation.updateMany({
    where: { status: "ACTIVE", expiresAt: { lte: new Date() } },
    data: { status: "EXPIRED" },
  });
}

function canManageAppointment(auth, appt) {
  if (!auth) return false;
  if (auth.role === "SUPER_ADMIN") return true;
  if (auth.role === "BRANCH_MANAGER" || auth.role === "RECEPTIONIST") {
    return auth.branchId === appt.branchId;
  }
  if (auth.role === "DOCTOR") return auth.doctorId === appt.doctorId;
  return false;
}

function slotConflictMessage(status) {
  if (status === "booked") return "This slot has already been booked";
  if (status === "held") return "This slot is temporarily held by another patient";
  if (status === "past") return "This slot is in the past";
  return "This slot is unavailable";
}

/* ------------------------------- Slot holds ------------------------------- */

export async function createHold(req, { doctorId, branchId, date, startTime, patientId = null, idempotencyKey = null }) {
  const auth = req.auth;
  if (!isValidDateStr(date)) throw new ApiError(422, "date must be in YYYY-MM-DD format");
  if (!isValidTimeStr(startTime)) throw new ApiError(422, "startTime must be in HH:mm format");

  const effectivePatientId = auth.role === "PATIENT" ? auth.patientId : patientId || null;
  if (effectivePatientId) {
    const patient = await prisma.patient.findUnique({ where: { id: effectivePatientId }, include: { user: true } });
    if (!patient || patient.user.status !== "ACTIVE") throw new ApiError(404, "Patient not found or inactive");
  }

  const hold = await prisma.$transaction(async (tx) => {
    await lockSlot(tx, doctorId, date);
    await expireReservations(tx);

    if (idempotencyKey) {
      const existing = await tx.slotReservation.findUnique({ where: { idempotencyKey } });
      if (existing) {
        const branch = await tx.branch.findUnique({ where: { id: branchId }, select: { timezone: true } });
        const tz = branch?.timezone || "Asia/Dhaka";
        const expectedStartsAt = zonedDateTimeToUtc(date, startTime, tz).getTime();
        if (
          existing.status === "ACTIVE" &&
          existing.expiresAt > new Date() &&
          existing.doctorId === doctorId &&
          existing.branchId === branchId &&
          existing.startsAt.getTime() === expectedStartsAt
        ) {
          return existing;
        }
        throw new ApiError(409, "Idempotency key was already used for a different request", null, "IDEMPOTENCY_CONFLICT");
      }
    }

    const ctx = await loadAvailabilityContext({ doctorId, branchId, fromDate: date, toDate: date, client: tx });
    const day = computeDaySlots(ctx, date);
    if (day.disabled || day.reason) throw new ApiError(409, disabledReasonMessage(day.reason), null, "SLOT_UNAVAILABLE");
    const slot = findSlot(day, startTime);
    if (!slot) throw new ApiError(409, "Selected time is not part of the doctor's schedule at this branch", null, "SLOT_UNAVAILABLE");
    if (slot.status !== "available") {
      throw new ApiError(409, slotConflictMessage(slot.status), null, slot.status === "booked" ? "SLOT_TAKEN" : slot.status === "held" ? "SLOT_HELD" : "SLOT_PAST");
    }

    const expiresAt = new Date(Date.now() + env.HOLD_TTL_MINUTES * 60 * 1000);
    return tx.slotReservation.create({
      data: {
        doctorId,
        branchId,
        patientId: effectivePatientId,
        startsAt: new Date(slot.startsAt),
        endsAt: new Date(slot.endsAt),
        expiresAt,
        idempotencyKey: idempotencyKey || null,
      },
    });
  });

  await writeAudit({
    req,
    action: "SLOT_HELD",
    resourceType: "SlotReservation",
    resourceId: hold.id,
    branchId,
    description: `Slot held for ${date} ${startTime}`,
    metadata: { doctorId, date, startTime, expiresAt: hold.expiresAt },
  });

  return hold;
}

export async function releaseHold(req, holdId) {
  const auth = req.auth;
  const hold = await prisma.slotReservation.findUnique({ where: { id: holdId } });
  if (!hold) throw new ApiError(404, "Slot reservation not found");
  const isOwnerPatient = auth.role === "PATIENT" && hold.patientId && hold.patientId === auth.patientId;
  const isStaff = auth.role === "SUPER_ADMIN" || (["BRANCH_MANAGER", "RECEPTIONIST"].includes(auth.role) && auth.branchId === hold.branchId);
  if (!isOwnerPatient && !isStaff) throw new ApiError(403, "You cannot release this reservation");
  if (hold.status === "ACTIVE") {
    await prisma.slotReservation.update({ where: { id: hold.id }, data: { status: "RELEASED" } });
    await writeAudit({ req, action: "SLOT_RELEASED", resourceType: "SlotReservation", resourceId: hold.id, branchId: hold.branchId, description: "Slot hold released" });
  }
  return { ...hold, status: hold.status === "ACTIVE" ? "RELEASED" : hold.status };
}

/* --------------------------- Booking confirmation ------------------------- */

export async function confirmAppointment(
  req,
  { doctorId, branchId, date, startTime, patientId = null, reservationId = null, notes = "", idempotencyKey = null }
) {
  const auth = req.auth;
  if (!isValidDateStr(date)) throw new ApiError(422, "date must be in YYYY-MM-DD format");
  if (!isValidTimeStr(startTime)) throw new ApiError(422, "startTime must be in HH:mm format");

  let resolvedPatientId = patientId;
  if (auth.role === "PATIENT") {
    resolvedPatientId = auth.patientId;
    if (patientId && patientId !== auth.patientId) throw new ApiError(403, "Patients can only book for themselves");
  }
  if (!resolvedPatientId) throw new ApiError(422, "patientId is required");
  const idemKey = idempotencyKey ? `${auth.id}:${idempotencyKey}` : null;

  const result = await prisma.$transaction(async (tx) => {
    await lockSlot(tx, doctorId, date);
    await expireReservations(tx);

    if (idemKey) {
      const existingKey = await tx.idempotencyKey.findUnique({ where: { key: idemKey } });
      if (existingKey) {
        const appt = await tx.appointment.findUnique({ where: { id: existingKey.response.appointmentId }, include: APPT_INCLUDE });
        if (appt) return { appointment: appt, replayed: true };
      }
    }

    const patient = await tx.patient.findUnique({ where: { id: resolvedPatientId }, include: { user: true } });
    if (!patient || patient.user.status !== "ACTIVE") throw new ApiError(404, "Patient not found or inactive");

    const ctx = await loadAvailabilityContext({ doctorId, branchId, fromDate: date, toDate: date, client: tx });
    const day = computeDaySlots(ctx, date);
    if (day.disabled || day.reason) throw new ApiError(409, disabledReasonMessage(day.reason), null, "SLOT_UNAVAILABLE");
    const slot = findSlot(day, startTime);
    if (!slot) throw new ApiError(409, "Selected time is not part of the doctor's schedule at this branch", null, "SLOT_UNAVAILABLE");
    if (slot.status === "past") throw new ApiError(409, "Selected slot is in the past", null, "SLOT_PAST");
    if (slot.status === "booked") throw new ApiError(409, "This slot has already been booked", null, "SLOT_TAKEN");

    const slotStart = new Date(slot.startsAt);
    const slotEnd = new Date(slot.endsAt);

    let reservation = null;
    if (reservationId) {
      reservation = await tx.slotReservation.findUnique({ where: { id: reservationId } });
      if (!reservation || reservation.status !== "ACTIVE" || reservation.expiresAt <= new Date()) {
        throw new ApiError(409, "Slot reservation is invalid or has expired", null, "RESERVATION_EXPIRED");
      }
      if (reservation.doctorId !== doctorId || reservation.branchId !== branchId) {
        throw new ApiError(409, "Reservation does not match the selected doctor and branch", null, "RESERVATION_MISMATCH");
      }
      if (reservation.startsAt.getTime() !== slotStart.getTime()) {
        throw new ApiError(409, "Reservation does not match the selected slot", null, "RESERVATION_MISMATCH");
      }
      if (reservation.patientId ? reservation.patientId !== resolvedPatientId : auth.role === "PATIENT") {
        throw new ApiError(403, "This reservation does not belong to the patient", null, "RESERVATION_MISMATCH");
      }
    } else if (slot.status === "held") {
      reservation =
        ctx.reservations.find(
          (r) => r.patientId === resolvedPatientId && overlaps(slotStart, slotEnd, r.startsAt, r.endsAt)
        ) || null;
      if (!reservation) {
        throw new ApiError(409, "This slot is temporarily held by another patient", null, "SLOT_HELD");
      }
      reservation = await tx.slotReservation.findUnique({ where: { id: reservation.id } });
      if (!reservation || reservation.status !== "ACTIVE" || reservation.expiresAt <= new Date()) {
        throw new ApiError(409, "Slot hold has expired. Please choose the slot again.", null, "RESERVATION_EXPIRED");
      }
    }

    const overlapping = await tx.appointment.findFirst({
      where: {
        doctorId,
        status: { notIn: BLOCKING_STATUSES },
        startsAt: { lt: slotEnd },
        endsAt: { gt: slotStart },
      },
      select: { id: true },
    });
    if (overlapping) throw new ApiError(409, "This slot has already been booked", null, "SLOT_TAKEN");

    const feeCents = toCents(ctx.assignment.consultationFee ?? ctx.doctor.consultationFee);
    const created = await tx.appointment.create({
      data: {
        appointmentCode: makeReference("APT"),
        bookingReference: makeReference("BKG"),
        patientId: resolvedPatientId,
        doctorId,
        branchId,
        startsAt: slotStart,
        endsAt: slotEnd,
        status: "CONFIRMED",
        consultationFee: fromCents(feeCents),
        notes: notes || "",
        bookedById: auth.id,
        history: {
          create: {
            toStatus: "CONFIRMED",
            changedById: auth.id,
            note: reservation ? "Appointment confirmed from slot hold" : "Appointment booked",
          },
        },
      },
      include: APPT_INCLUDE,
    });

    if (reservation) {
      await tx.slotReservation.update({
        where: { id: reservation.id },
        data: { status: "CONVERTED", patientId: resolvedPatientId },
      });
    }
    if (idemKey) {
      await tx.idempotencyKey.create({
        data: { key: idemKey, scope: "appointment.create", response: { appointmentId: created.id } },
      });
    }
    return { appointment: created, replayed: false };
  });

  if (!result.replayed) {
    const appt = result.appointment;
    const localTime = formatInTz(appt.startsAt, appt.branch.timezone);
    await notify({
      userId: appt.patient.user.id,
      title: "Appointment confirmed",
      message: `Your appointment ${appt.appointmentCode} with ${appt.doctor.user.fullName} at ${appt.branch.name} is confirmed for ${localTime}.`,
      type: "APPOINTMENT",
      resourceType: "appointment",
      resourceId: appt.id,
      channels: ["IN_APP", "EMAIL"],
    });
    await notify({
      userId: appt.doctor.user.id,
      title: "New appointment",
      message: `${appt.patient.user.fullName} booked ${appt.appointmentCode} for ${localTime}.`,
      type: "APPOINTMENT",
      resourceType: "appointment",
      resourceId: appt.id,
      channels: ["IN_APP"],
    });
    await writeAudit({
      req,
      action: "APPOINTMENT_BOOKED",
      resourceType: "Appointment",
      resourceId: appt.id,
      branchId: appt.branchId,
      description: `Appointment ${appt.appointmentCode} booked for ${appt.patient.user.fullName}`,
      metadata: { doctorId, date, startTime },
    });
    emitToRoom(`doctor:${doctorId}`, "appointment:created", { appointmentId: appt.id, date, startTime });
  }

  return result.appointment;
}

/* ----------------------------- Queue creation ----------------------------- */

export async function checkInAppointment(req, appointmentId) {
  const auth = req.auth;
  const result = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "Appointment" WHERE "id" = ${appointmentId} FOR UPDATE`;
    const appt = await tx.appointment.findUnique({
      where: { id: appointmentId },
      include: { branch: true, patient: { include: { user: true } }, doctor: { include: { user: true } } },
    });
    if (!appt) throw new ApiError(404, "Appointment not found");
    if (!canManageAppointment(auth, appt)) throw new ApiError(403, "You cannot check in this appointment");

    const localDate = formatInTz(appt.startsAt, appt.branch.timezone).slice(0, 10);
    const queueDate = dateStrToUtcDate(localDate);
    await lockQueue(tx, appt.branchId, appt.doctorId, localDate);

    // Idempotent check-in: an already checked-in appointment returns its existing queue entry.
    const existingQueue = await tx.queueEntry.findUnique({ where: { appointmentId: appt.id } });
    if (existingQueue && appt.status === "CHECKED_IN") {
      const refreshed = await tx.appointment.findUnique({ where: { id: appt.id }, include: APPT_INCLUDE });
      return { appointment: refreshed, queueEntry: existingQueue, alreadyCheckedIn: true, localDate, doctorUserId: appt.doctor.user.id, patientUserId: appt.patient.user.id };
    }
    if (!["CONFIRMED", "PENDING"].includes(appt.status)) {
      throw new ApiError(409, `Cannot check in an appointment with status ${appt.status}`);
    }
    if (existingQueue) {
      throw new ApiError(409, "This appointment already has a queue entry");
    }

    const maxRow = await tx.queueEntry.aggregate({
      where: { branchId: appt.branchId, doctorId: appt.doctorId, queueDate },
      _max: { queueNumber: true },
    });
    const queueNumber = (maxRow._max.queueNumber || 0) + 1;
    const now = new Date();
    await tx.appointment.update({
      where: { id: appt.id },
      data: {
        status: "CHECKED_IN",
        checkedInAt: now,
        history: { create: { fromStatus: appt.status, toStatus: "CHECKED_IN", changedById: auth.id, note: "Patient checked in" } },
      },
    });
    const queueEntry = await tx.queueEntry.create({
      data: {
        branchId: appt.branchId,
        doctorId: appt.doctorId,
        appointmentId: appt.id,
        patientId: appt.patientId,
        queueDate,
        queueNumber,
        status: "WAITING",
        priority: 0,
      },
      include: { patient: { include: { user: { select: { id: true, fullName: true, avatar: true, phone: true } } } }, appointment: { select: { id: true, appointmentCode: true, startsAt: true, status: true } } },
    });
    const refreshed = await tx.appointment.findUnique({ where: { id: appt.id }, include: APPT_INCLUDE });
    return { appointment: refreshed, queueEntry, alreadyCheckedIn: false, localDate, doctorUserId: appt.doctor.user.id, patientUserId: appt.patient.user.id };
  });

  if (!result.alreadyCheckedIn) {
    await writeAudit({
      req,
      action: "APPOINTMENT_CHECKED_IN",
      resourceType: "Appointment",
      resourceId: appointmentId,
      branchId: result.appointment.branchId,
      description: `Appointment ${result.appointment.appointmentCode} checked in (queue #${result.queueEntry.queueNumber})`,
    });
    emitQueueUpdate({
      branchId: result.appointment.branchId,
      doctorId: result.appointment.doctorId,
      patientUserId: result.patientUserId,
      queueDate: result.localDate,
      payload: { action: "checked_in", queueNumber: result.queueEntry.queueNumber, appointmentId },
    });
    await notify({
      userId: result.doctorUserId,
      title: "Patient checked in",
      message: `${result.appointment.patient.user.fullName} has checked in (queue #${result.queueEntry.queueNumber}).`,
      type: "QUEUE",
      resourceType: "appointment",
      resourceId: appointmentId,
    });
  }
  return result.appointment;
}

export async function startAppointment(req, appointmentId) {
  const auth = req.auth;
  const result = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "Appointment" WHERE "id" = ${appointmentId} FOR UPDATE`;
    const appt = await tx.appointment.findUnique({
      where: { id: appointmentId },
      include: { branch: true, patient: { include: { user: true } }, doctor: { include: { user: true } }, queueEntry: true },
    });
    if (!appt) throw new ApiError(404, "Appointment not found");
    if (!canManageAppointment(auth, appt)) throw new ApiError(403, "You cannot start this appointment");
    if (!["CHECKED_IN", "WAITING"].includes(appt.status)) {
      throw new ApiError(409, `Cannot start consultation for an appointment with status ${appt.status}`);
    }
    const localDate = formatInTz(appt.startsAt, appt.branch.timezone).slice(0, 10);
    const now = new Date();
    await tx.appointment.update({
      where: { id: appt.id },
      data: {
        status: "IN_CONSULTATION",
        startedAt: appt.startedAt || now,
        history: { create: { fromStatus: appt.status, toStatus: "IN_CONSULTATION", changedById: auth.id, note: "Consultation started" } },
      },
    });
    if (appt.queueEntry) {
      await tx.queueEntry.update({
        where: { id: appt.queueEntry.id },
        data: { status: "IN_CONSULTATION", calledAt: appt.queueEntry.calledAt || now },
      });
    }
    const refreshed = await tx.appointment.findUnique({ where: { id: appt.id }, include: APPT_INCLUDE });
    return { appointment: refreshed, localDate, patientUserId: appt.patient.user.id, hadQueue: Boolean(appt.queueEntry) };
  });

  await writeAudit({
    req,
    action: "APPOINTMENT_STARTED",
    resourceType: "Appointment",
    resourceId: appointmentId,
    branchId: result.appointment.branchId,
    description: `Consultation started for ${result.appointment.appointmentCode}`,
  });
  if (result.hadQueue) {
    emitQueueUpdate({
      branchId: result.appointment.branchId,
      doctorId: result.appointment.doctorId,
      patientUserId: result.patientUserId,
      queueDate: result.localDate,
      payload: { action: "started", appointmentId },
    });
  }
  return result.appointment;
}

export async function cancelAppointment(req, appointmentId, reason = "") {
  const auth = req.auth;
  const result = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "Appointment" WHERE "id" = ${appointmentId} FOR UPDATE`;
    const appt = await tx.appointment.findUnique({
      where: { id: appointmentId },
      include: { branch: true, patient: { include: { user: true } }, doctor: { include: { user: true } }, queueEntry: true },
    });
    if (!appt) throw new ApiError(404, "Appointment not found");
    const isPatientOwner = auth.role === "PATIENT" && auth.patientId === appt.patientId;
    const isManager = canManageAppointment(auth, appt);
    if (!isPatientOwner && !isManager) throw new ApiError(403, "You cannot cancel this appointment");
    if (!["PENDING", "CONFIRMED", "CHECKED_IN"].includes(appt.status)) {
      throw new ApiError(409, `Appointment with status ${appt.status} cannot be cancelled`);
    }
    const localDate = formatInTz(appt.startsAt, appt.branch.timezone).slice(0, 10);
    const now = new Date();
    const updated = await tx.appointment.update({
      where: { id: appt.id },
      data: {
        status: "CANCELLED",
        cancelReason: reason || "",
        history: { create: { fromStatus: appt.status, toStatus: "CANCELLED", changedById: auth.id, note: reason || "Appointment cancelled" } },
      },
      include: APPT_INCLUDE,
    });
    if (appt.queueEntry && !["COMPLETED", "SKIPPED"].includes(appt.queueEntry.status)) {
      await tx.queueEntry.update({ where: { id: appt.queueEntry.id }, data: { status: "SKIPPED", completedAt: now } });
    }
    return {
      appointment: updated,
      localDate,
      patientUserId: appt.patient.user.id,
      doctorUserId: appt.doctor.user.id,
      cancelledByPatient: isPatientOwner,
      hadActiveQueue: Boolean(appt.queueEntry && !["COMPLETED", "SKIPPED"].includes(appt.queueEntry.status)),
      patientName: appt.patient.user.fullName,
      doctorName: appt.doctor.user.fullName,
    };
  });

  await writeAudit({
    req,
    action: "APPOINTMENT_CANCELLED",
    resourceType: "Appointment",
    resourceId: appointmentId,
    branchId: result.appointment.branchId,
    description: `Appointment ${result.appointment.appointmentCode} cancelled`,
    metadata: { reason },
  });
  if (result.cancelledByPatient) {
    await notify({
      userId: result.doctorUserId,
      title: "Appointment cancelled",
      message: `${result.patientName} cancelled appointment ${result.appointment.appointmentCode}.`,
      type: "APPOINTMENT",
      resourceType: "appointment",
      resourceId: appointmentId,
    });
  } else {
    await notify({
      userId: result.patientUserId,
      title: "Appointment cancelled",
      message: `Your appointment ${result.appointment.appointmentCode} with ${result.doctorName} was cancelled.${reason ? ` Reason: ${reason}` : ""}`,
      type: "APPOINTMENT",
      resourceType: "appointment",
      resourceId: appointmentId,
      channels: ["IN_APP", "EMAIL"],
    });
  }
  if (result.hadActiveQueue) {
    emitQueueUpdate({
      branchId: result.appointment.branchId,
      doctorId: result.appointment.doctorId,
      patientUserId: result.patientUserId,
      queueDate: result.localDate,
      payload: { action: "cancelled", appointmentId },
    });
  }
  return result.appointment;
}

export async function markNoShow(req, appointmentId, note = "") {
  const auth = req.auth;
  const result = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "Appointment" WHERE "id" = ${appointmentId} FOR UPDATE`;
    const appt = await tx.appointment.findUnique({
      where: { id: appointmentId },
      include: { branch: true, patient: { include: { user: true } } },
    });
    if (!appt) throw new ApiError(404, "Appointment not found");
    if (!canManageAppointment(auth, appt)) throw new ApiError(403, "You cannot update this appointment");
    if (!["CONFIRMED", "PENDING"].includes(appt.status)) {
      throw new ApiError(409, `Cannot mark a ${appt.status} appointment as no-show`);
    }
    const updated = await tx.appointment.update({
      where: { id: appt.id },
      data: {
        status: "NO_SHOW",
        history: { create: { fromStatus: appt.status, toStatus: "NO_SHOW", changedById: auth.id, note: note || "Patient did not show up" } },
      },
      include: APPT_INCLUDE,
    });
    return { appointment: updated, patientUserId: appt.patient.user.id };
  });
  await writeAudit({ req, action: "APPOINTMENT_NO_SHOW", resourceType: "Appointment", resourceId: appointmentId, branchId: result.appointment.branchId, description: `Appointment ${result.appointment.appointmentCode} marked no-show` });
  await notify({ userId: result.patientUserId, title: "Missed appointment", message: `You missed appointment ${result.appointment.appointmentCode}. Please contact the branch to reschedule.`, type: "APPOINTMENT", resourceType: "appointment", resourceId: appointmentId });
  return result.appointment;
}

export async function rescheduleAppointment(req, appointmentId, { date, startTime, branchId = null, reason = "" }) {
  const auth = req.auth;
  if (!isValidDateStr(date)) throw new ApiError(422, "date must be in YYYY-MM-DD format");
  if (!isValidTimeStr(startTime)) throw new ApiError(422, "startTime must be in HH:mm format");

  const result = await prisma.$transaction(async (tx) => {
    const original = await tx.appointment.findUnique({
      where: { id: appointmentId },
      include: { branch: true, patient: { include: { user: true } }, doctor: { include: { user: true } }, history: true },
    });
    if (!original) throw new ApiError(404, "Appointment not found");

    const isPatientOwner = auth.role === "PATIENT" && auth.patientId === original.patientId;
    if (!isPatientOwner && !canManageAppointment(auth, original)) {
      throw new ApiError(403, "You cannot reschedule this appointment");
    }
    if (!["PENDING", "CONFIRMED"].includes(original.status)) {
      throw new ApiError(409, `Appointment with status ${original.status} cannot be rescheduled`);
    }
    const targetBranchId = branchId || original.branchId;
    if (["BRANCH_MANAGER", "RECEPTIONIST"].includes(auth.role) && auth.branchId !== targetBranchId) {
      throw new ApiError(403, "You can only reschedule appointments within your branch");
    }

    await tx.$queryRaw`SELECT "id" FROM "Appointment" WHERE "id" = ${appointmentId} FOR UPDATE`;
    const freshOriginal = await tx.appointment.findUnique({ where: { id: appointmentId } });
    if (!freshOriginal || !["PENDING", "CONFIRMED"].includes(freshOriginal.status)) {
      throw new ApiError(409, "Appointment is no longer eligible for rescheduling");
    }

    await lockSlot(tx, original.doctorId, date);
    await expireReservations(tx);

    const ctx = await loadAvailabilityContext({ doctorId: original.doctorId, branchId: targetBranchId, fromDate: date, toDate: date, client: tx });
    const day = computeDaySlots(ctx, date);
    if (day.disabled || day.reason) throw new ApiError(409, disabledReasonMessage(day.reason), null, "SLOT_UNAVAILABLE");
    const slot = findSlot(day, startTime);
    if (!slot) throw new ApiError(409, "Selected time is not part of the doctor's schedule at this branch", null, "SLOT_UNAVAILABLE");
    if (slot.status !== "available") {
      throw new ApiError(409, slotConflictMessage(slot.status), null, slot.status === "booked" ? "SLOT_TAKEN" : slot.status === "held" ? "SLOT_HELD" : "SLOT_PAST");
    }

    const feeCents = toCents(ctx.assignment.consultationFee ?? ctx.doctor.consultationFee);
    await tx.appointment.update({
      where: { id: original.id },
      data: {
        status: "RESCHEDULED",
        history: {
          create: {
            fromStatus: original.status,
            toStatus: "RESCHEDULED",
            changedById: auth.id,
            note: `Rescheduled to ${date} ${startTime}${reason ? `: ${reason}` : ""}`,
          },
        },
      },
    });
    const created = await tx.appointment.create({
      data: {
        appointmentCode: makeReference("APT"),
        bookingReference: makeReference("BKG"),
        patientId: original.patientId,
        doctorId: original.doctorId,
        branchId: targetBranchId,
        startsAt: new Date(slot.startsAt),
        endsAt: new Date(slot.endsAt),
        status: "CONFIRMED",
        consultationFee: fromCents(feeCents),
        notes: original.notes,
        bookedById: original.bookedById || auth.id,
        rescheduledFromId: original.id,
        history: {
          create: { toStatus: "CONFIRMED", changedById: auth.id, note: `Rescheduled from ${original.appointmentCode}` },
        },
      },
      include: APPT_INCLUDE,
    });
    return { original, newAppointment: created, targetBranchId };
  });

  const appt = result.newAppointment;
  const localTime = formatInTz(appt.startsAt, appt.branch.timezone);
  await notify({
    userId: appt.patient.user.id,
    title: "Appointment rescheduled",
    message: `Appointment ${result.original.appointmentCode} was rescheduled. New booking ${appt.appointmentCode} is confirmed for ${localTime} with ${appt.doctor.user.fullName} at ${appt.branch.name}.`,
    type: "APPOINTMENT",
    resourceType: "appointment",
    resourceId: appt.id,
    channels: ["IN_APP", "EMAIL"],
  });
  await notify({
    userId: appt.doctor.user.id,
    title: "Appointment rescheduled",
    message: `${result.original.appointmentCode} moved to ${localTime} (new booking ${appt.appointmentCode}).`,
    type: "APPOINTMENT",
    resourceType: "appointment",
    resourceId: appt.id,
  });
  await writeAudit({
    req,
    action: "APPOINTMENT_RESCHEDULED",
    resourceType: "Appointment",
    resourceId: appt.id,
    branchId: appt.branchId,
    description: `Appointment ${result.original.appointmentCode} rescheduled to ${appt.appointmentCode}`,
    metadata: { previousAppointmentId: result.original.id, date, startTime },
  });
  emitToRoom(`doctor:${appt.doctorId}`, "appointment:rescheduled", { appointmentId: appt.id, previousId: result.original.id, date, startTime });
  return appt;
}

/* ----------------------------- Consultations ------------------------------ */

export async function recordConsultation(req, appointmentId, payload) {
  const auth = req.auth;
  const result = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "Appointment" WHERE "id" = ${appointmentId} FOR UPDATE`;
    const appt = await tx.appointment.findUnique({
      where: { id: appointmentId },
      include: {
        branch: true,
        patient: { include: { user: true } },
        doctor: { include: { user: true, specialization: true } },
        queueEntry: true,
        consultation: true,
        history: true,
      },
    });
    if (!appt) throw new ApiError(404, "Appointment not found");
    if (auth.role !== "DOCTOR" || auth.doctorId !== appt.doctorId) {
      throw new ApiError(403, "Only the appointed doctor can record this consultation");
    }
    if (appt.consultation) throw new ApiError(409, "Consultation has already been recorded for this appointment");
    if (!["CHECKED_IN", "IN_CONSULTATION", "WAITING"].includes(appt.status)) {
      throw new ApiError(409, `Cannot record consultation for an appointment with status ${appt.status}. Check the patient in first.`);
    }

    const now = new Date();
    const consultation = await tx.consultation.create({
      data: {
        appointmentId: appt.id,
        patientId: appt.patientId,
        doctorId: appt.doctorId,
        symptoms: payload.symptoms || "",
        diagnosis: payload.diagnosis,
        notes: payload.notes || "",
        followUpInstructions: payload.followUpInstructions || "",
        followUpDate: payload.followUpDate ? dateStrToUtcDate(payload.followUpDate) : null,
        completedAt: now,
      },
    });

    const localDate = formatInTz(appt.startsAt, appt.branch.timezone).slice(0, 10);
    await tx.appointment.update({
      where: { id: appt.id },
      data: {
        status: "COMPLETED",
        startedAt: appt.startedAt || now,
        completedAt: now,
        history: { create: { fromStatus: appt.status, toStatus: "COMPLETED", changedById: auth.id, note: "Consultation completed" } },
      },
    });
    if (appt.queueEntry && !["COMPLETED", "SKIPPED"].includes(appt.queueEntry.status)) {
      await tx.queueEntry.update({ where: { id: appt.queueEntry.id }, data: { status: "COMPLETED", completedAt: now } });
    }

    const invoice = await createInvoiceInTx(tx, {
      patientId: appt.patientId,
      branchId: appt.branchId,
      appointmentId: appt.id,
      items: [
        {
          description: `Consultation - ${appt.doctor.specialization?.name || "General"} with Dr. ${appt.doctor.user.fullName}`,
          quantity: 1,
          unitPrice: appt.consultationFee,
        },
      ],
      createdById: auth.id,
    });

    let order = null;
    let labInvoice = null;
    const testIds = Array.isArray(payload.diagnosticTestIds) ? payload.diagnosticTestIds : [];
    if (testIds.length) {
      const created = await createDiagnosticOrderInTx(tx, {
        patientId: appt.patientId,
        branchId: appt.branchId,
        doctorId: appt.doctorId,
        consultationId: consultation.id,
        testIds,
        notes: payload.orderNotes || "",
        createdByUserId: auth.id,
      });
      // Re-read with the full shape so the API response carries patient, branch, tests and invoice.
      order = await tx.diagnosticOrder.findUnique({ where: { id: created.order.id }, include: ORDER_INCLUDE });
      labInvoice = created.invoice;
    }

    const fullConsultation = await tx.consultation.findUnique({
      where: { id: consultation.id },
      include: {
        appointment: { select: { id: true, appointmentCode: true, startsAt: true, status: true } },
        patient: { include: { user: { select: { id: true, fullName: true, email: true } } } },
        doctor: { include: { user: { select: { id: true, fullName: true } }, specialization: true } },
        orders: { include: { items: { include: { test: true } } } },
      },
    });

    return {
      consultation: fullConsultation,
      invoice,
      order,
      labInvoice,
      meta: {
        patientUserId: appt.patient.user.id,
        doctorName: appt.doctor.user.fullName,
        branchId: appt.branchId,
        doctorId: appt.doctorId,
        localDate,
        hadQueue: Boolean(appt.queueEntry && !["COMPLETED", "SKIPPED"].includes(appt.queueEntry.status)),
      },
    };
  });

  await notify({
    userId: result.meta.patientUserId,
    title: "Consultation completed",
    message: `Your consultation with Dr. ${result.meta.doctorName} is complete. Invoice ${result.invoice.invoiceNumber} has been generated.`,
    type: "CONSULTATION",
    resourceType: "consultation",
    resourceId: result.consultation.id,
    channels: ["IN_APP", "EMAIL"],
  });
  if (result.order) {
    await notify({
      userId: result.meta.patientUserId,
      title: "Diagnostic tests ordered",
      message: `Diagnostic order ${result.order.orderCode} has been created with invoice ${result.labInvoice?.invoiceNumber || ""}.`,
      type: "LAB",
      resourceType: "diagnostic_order",
      resourceId: result.order.id,
    });
    emitToRoom(`branch:${result.meta.branchId}`, "lab:order:created", { orderId: result.order.id, branchId: result.meta.branchId });
    await writeAudit({
      req,
      action: "DIAGNOSTIC_ORDER_CREATED",
      resourceType: "DiagnosticOrder",
      resourceId: result.order.id,
      branchId: result.meta.branchId,
      description: `Diagnostic order ${result.order.orderCode} created from consultation (${result.order.items?.length || 0} tests)`,
      metadata: { appointmentId, consultationId: result.consultation.id, testIds: payload.diagnosticTestIds },
    });
  }
  await writeAudit({
    req,
    action: "CONSULTATION_COMPLETED",
    resourceType: "Consultation",
    resourceId: result.consultation.id,
    branchId: result.meta.branchId,
    description: `Consultation completed for ${result.consultation.appointment.appointmentCode} (diagnosis: ${payload.diagnosis})`,
    metadata: { appointmentId, orderId: result.order?.id || null },
  });
  if (result.meta.hadQueue) {
    emitQueueUpdate({
      branchId: result.meta.branchId,
      doctorId: result.meta.doctorId,
      patientUserId: result.meta.patientUserId,
      queueDate: result.meta.localDate,
      payload: { action: "completed", appointmentId },
    });
  }
  return { consultation: result.consultation, invoice: result.invoice, order: result.order };
}
