import { Router } from "express";
import { z } from "zod";
import { prisma } from "../config/prisma.js";
import { authenticate, requirePermission } from "../middlewares/auth.js";
import { validate, parsePagination, buildMeta } from "../middlewares/validate.js";
import { ApiError, asyncHandler, sendSuccess } from "../utils/api-response.js";
import { addDaysStr, dateStrToUtcDate, isValidDateStr, todayStrInTz } from "../utils/time.js";
import { startAppointment } from "../services/appointment.service.js";
import { emitQueueUpdate } from "../realtime/socket.js";
import { writeAudit } from "../services/audit.service.js";
import { notify } from "../services/notification.service.js";

const router = Router();

const QUEUE_INCLUDE = {
  patient: { include: { user: { select: { id: true, fullName: true, avatar: true, phone: true } } } },
  doctor: { include: { user: { select: { id: true, fullName: true, avatar: true } }, specialization: { select: { id: true, name: true } } } },
  branch: { select: { id: true, name: true, code: true, timezone: true } },
  appointment: { select: { id: true, appointmentCode: true, startsAt: true, endsAt: true, status: true } },
};

function maskName(fullName = "") {
  const parts = String(fullName).trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "Patient";
  if (parts.length === 1) return parts[0];
  return `${parts[0]} ${parts[parts.length - 1][0].toUpperCase()}.`;
}

function authorizeQueueAction(auth, entry) {
  if (auth.role === "SUPER_ADMIN") return;
  if (["BRANCH_MANAGER", "RECEPTIONIST"].includes(auth.role) && auth.branchId === entry.branchId) return;
  if (auth.role === "DOCTOR" && auth.doctorId === entry.doctorId) return;
  throw new ApiError(403, "You do not have access to this queue entry");
}

/* --------------------- Public waiting-room display ------------------------ */

router.get("/public", asyncHandler(async (req, res) => {
  const branchId = String(req.query.branchId || "");
  if (!branchId) throw new ApiError(422, "branchId is required");
  const branch = await prisma.branch.findUnique({ where: { id: branchId }, select: { id: true, name: true, code: true, timezone: true } });
  if (!branch) throw new ApiError(404, "Branch not found");
  const date = todayStrInTz(branch.timezone);
  const entries = await prisma.queueEntry.findMany({
    where: {
      branchId,
      queueDate: dateStrToUtcDate(date),
      status: { in: ["WAITING", "CALLED", "IN_CONSULTATION"] },
      ...(req.query.doctorId ? { doctorId: String(req.query.doctorId) } : {}),
    },
    include: { patient: { include: { user: { select: { fullName: true } } } }, doctor: { include: { user: { select: { fullName: true } }, specialization: { select: { name: true } } } } },
    orderBy: [{ priority: "desc" }, { queueNumber: "asc" }],
    take: 100,
  });
  const shaped = entries.map((e) => ({
    id: e.id,
    queueNumber: e.queueNumber,
    status: e.status,
    priority: e.priority,
    patientName: maskName(e.patient.user.fullName),
    doctorName: e.doctor.user.fullName,
    specialization: e.doctor.specialization?.name || "",
    checkedInAt: e.checkedInAt,
    calledAt: e.calledAt,
  }));
  sendSuccess(res, {
    data: {
      branch,
      date,
      serving: shaped.filter((e) => ["CALLED", "IN_CONSULTATION"].includes(e.status)),
      waiting: shaped.filter((e) => e.status === "WAITING"),
    },
  });
}));

router.use(authenticate);

router.get("/my", asyncHandler(async (req, res) => {
  if (req.auth.role !== "PATIENT") throw new ApiError(403, "Only patients can view their personal queue status");
  const entries = await prisma.queueEntry.findMany({
    where: { patientId: req.auth.patientId },
    include: QUEUE_INCLUDE,
    orderBy: [{ queueDate: "desc" }, { checkedInAt: "desc" }],
    take: 10,
  });
  sendSuccess(res, { data: entries });
}));

/* ------------------------------- Queue board ------------------------------ */

router.get("/", requirePermission("queue.read"), asyncHandler(async (req, res) => {
  const auth = req.auth;
  const { page, limit, skip } = parsePagination({ ...req.query, limit: req.query.limit || 100 });
  const where = {};

  if (auth.role === "SUPER_ADMIN") {
    if (req.query.branchId) where.branchId = String(req.query.branchId);
  } else if (auth.role === "DOCTOR") {
    where.doctorId = auth.doctorId;
    if (req.query.branchId) {
      if (!auth.doctorBranchIds.includes(String(req.query.branchId))) throw new ApiError(403, "You do not have access to this branch");
      where.branchId = String(req.query.branchId);
    } else if (auth.doctorBranchIds.length) {
      where.branchId = { in: auth.doctorBranchIds };
    }
  } else {
    if (!auth.branchId) throw new ApiError(403, "Your account is not assigned to a branch");
    if (req.query.branchId && String(req.query.branchId) !== auth.branchId) throw new ApiError(403, "You can only access your own branch queue");
    where.branchId = auth.branchId;
  }
  if (req.query.doctorId && auth.role !== "DOCTOR") where.doctorId = String(req.query.doctorId);

  let date = typeof req.query.date === "string" && req.query.date ? req.query.date : null;
  if (date && !isValidDateStr(date)) throw new ApiError(422, "date must be YYYY-MM-DD");
  if (!date) {
    let tz = "Asia/Dhaka";
    if (typeof where.branchId === "string") {
      const b = await prisma.branch.findUnique({ where: { id: where.branchId }, select: { timezone: true } });
      if (b?.timezone) tz = b.timezone;
    }
    date = todayStrInTz(tz);
  }
  where.queueDate = dateStrToUtcDate(date);

  if (req.query.status) {
    const statuses = String(req.query.status).split(",").map((s) => s.trim().toUpperCase()).filter((s) => ["WAITING", "CALLED", "IN_CONSULTATION", "COMPLETED", "SKIPPED"].includes(s));
    if (statuses.length) where.status = { in: statuses };
  }

  const [items, total, grouped] = await Promise.all([
    prisma.queueEntry.findMany({ where, include: QUEUE_INCLUDE, orderBy: [{ priority: "desc" }, { queueNumber: "asc" }], skip, take: limit }),
    prisma.queueEntry.count({ where }),
    prisma.queueEntry.groupBy({ by: ["status"], where: { ...where, status: undefined }, _count: { _all: true } }),
  ]);
  const counts = Object.fromEntries(grouped.map((g) => [g.status, g._count._all]));
  sendSuccess(res, { data: items, meta: { ...buildMeta({ page, limit, total }), date, counts } });
}));

async function loadEntry(id) {
  const entry = await prisma.queueEntry.findUnique({ where: { id }, include: QUEUE_INCLUDE });
  if (!entry) throw new ApiError(404, "Queue entry not found");
  return entry;
}

function queueDateStr(entry) {
  return entry.queueDate.toISOString().slice(0, 10);
}

router.post("/:id/call", requirePermission("queue.manage"), asyncHandler(async (req, res) => {
  const entry = await loadEntry(req.params.id);
  authorizeQueueAction(req.auth, entry);
  if (entry.status !== "WAITING") throw new ApiError(409, `Cannot call a queue entry with status ${entry.status}`);
  const updated = await prisma.queueEntry.update({
    where: { id: entry.id },
    data: { status: "CALLED", calledAt: new Date() },
    include: QUEUE_INCLUDE,
  });
  await writeAudit({ req, action: "QUEUE_CALLED", resourceType: "QueueEntry", resourceId: entry.id, branchId: entry.branchId, description: `Queue #${entry.queueNumber} called` });
  emitQueueUpdate({
    branchId: entry.branchId,
    doctorId: entry.doctorId,
    patientUserId: entry.patient.user.id,
    queueDate: queueDateStr(entry),
    payload: { action: "called", queueNumber: entry.queueNumber, queueEntryId: entry.id },
  });
  await notify({
    userId: entry.patient.user.id,
    title: "You are being called",
    message: `Queue #${entry.queueNumber} — please proceed to Dr. ${entry.doctor.user.fullName}'s room at ${entry.branch.name}.`,
    type: "QUEUE",
    resourceType: "queue",
    resourceId: entry.id,
  });
  sendSuccess(res, { message: "Patient called", data: updated });
}));

router.post("/:id/start", requirePermission("queue.manage"), asyncHandler(async (req, res) => {
  const entry = await loadEntry(req.params.id);
  authorizeQueueAction(req.auth, entry);
  if (!["WAITING", "CALLED"].includes(entry.status)) throw new ApiError(409, `Cannot start a queue entry with status ${entry.status}`);
  const appointment = await startAppointment(req, entry.appointmentId);
  const updated = await loadEntry(entry.id);
  sendSuccess(res, { message: "Consultation started", data: { entry: updated, appointment } });
}));

router.post("/:id/complete", requirePermission("queue.manage"), asyncHandler(async (req, res) => {
  const entry = await loadEntry(req.params.id);
  authorizeQueueAction(req.auth, entry);
  if (!["WAITING", "CALLED", "IN_CONSULTATION"].includes(entry.status)) throw new ApiError(409, `Cannot complete a queue entry with status ${entry.status}`);
  const now = new Date();
  const updated = await prisma.$transaction(async (tx) => {
    const q = await tx.queueEntry.update({ where: { id: entry.id }, data: { status: "COMPLETED", completedAt: now }, include: QUEUE_INCLUDE });
    const appt = await tx.appointment.findUnique({ where: { id: entry.appointmentId }, select: { id: true, status: true } });
    if (appt && ["CHECKED_IN", "IN_CONSULTATION", "WAITING"].includes(appt.status)) {
      await tx.appointment.update({
        where: { id: appt.id },
        data: { status: "COMPLETED", completedAt: now, history: { create: { fromStatus: appt.status, toStatus: "COMPLETED", changedById: req.auth.id, note: "Completed from queue" } } },
      });
    }
    return q;
  });
  await writeAudit({ req, action: "QUEUE_COMPLETED", resourceType: "QueueEntry", resourceId: entry.id, branchId: entry.branchId, description: `Queue #${entry.queueNumber} completed` });
  emitQueueUpdate({
    branchId: entry.branchId,
    doctorId: entry.doctorId,
    patientUserId: entry.patient.user.id,
    queueDate: queueDateStr(entry),
    payload: { action: "completed", queueNumber: entry.queueNumber, queueEntryId: entry.id },
  });
  sendSuccess(res, { message: "Queue entry completed", data: updated });
}));

router.post("/:id/skip", requirePermission("queue.manage"), asyncHandler(async (req, res) => {
  const entry = await loadEntry(req.params.id);
  authorizeQueueAction(req.auth, entry);
  if (!["WAITING", "CALLED"].includes(entry.status)) throw new ApiError(409, `Cannot skip a queue entry with status ${entry.status}`);
  const now = new Date();
  const updated = await prisma.$transaction(async (tx) => {
    const q = await tx.queueEntry.update({ where: { id: entry.id }, data: { status: "SKIPPED", completedAt: now }, include: QUEUE_INCLUDE });
    const appt = await tx.appointment.findUnique({ where: { id: entry.appointmentId }, select: { id: true, status: true } });
    if (appt && appt.status === "CHECKED_IN") {
      await tx.appointment.update({
        where: { id: appt.id },
        data: { status: "NO_SHOW", history: { create: { fromStatus: appt.status, toStatus: "NO_SHOW", changedById: req.auth.id, note: "Skipped from queue" } } },
      });
    }
    return q;
  });
  await writeAudit({ req, action: "QUEUE_SKIPPED", resourceType: "QueueEntry", resourceId: entry.id, branchId: entry.branchId, description: `Queue #${entry.queueNumber} skipped` });
  emitQueueUpdate({
    branchId: entry.branchId,
    doctorId: entry.doctorId,
    patientUserId: entry.patient.user.id,
    queueDate: queueDateStr(entry),
    payload: { action: "skipped", queueNumber: entry.queueNumber, queueEntryId: entry.id },
  });
  sendSuccess(res, { message: "Queue entry skipped", data: updated });
}));

export default router;
