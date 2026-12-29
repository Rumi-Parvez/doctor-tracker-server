import { Router } from "express";
import { z } from "zod";
import { prisma } from "../config/prisma.js";
import { authenticate, requirePermission, requireRoles } from "../middlewares/auth.js";
import { validate, parsePagination, buildMeta } from "../middlewares/validate.js";
import { ApiError, asyncHandler, sendSuccess } from "../utils/api-response.js";
import { addDaysStr, isValidDateStr, isValidTimeStr, zonedDateTimeToUtc } from "../utils/time.js";
import { serializeAppointment, serializeInvoice, serializeOrder } from "../utils/serializers.js";
import {
  APPT_INCLUDE,
  createHold,
  releaseHold,
  confirmAppointment,
  checkInAppointment,
  startAppointment,
  cancelAppointment,
  markNoShow,
  rescheduleAppointment,
  recordConsultation,
  expireReservations,
} from "../services/appointment.service.js";
import { writeAudit } from "../services/audit.service.js";

const router = Router();
router.use(authenticate);

const STATUSES = ["PENDING", "CONFIRMED", "CHECKED_IN", "WAITING", "IN_CONSULTATION", "COMPLETED", "CANCELLED", "NO_SHOW", "RESCHEDULED"];

router.post("/holds", requirePermission("appointments.book"), validate({
  body: z.object({
    doctorId: z.string().uuid(),
    branchId: z.string().uuid(),
    date: z.string().refine(isValidDateStr, "date must be YYYY-MM-DD"),
    startTime: z.string().refine(isValidTimeStr, "startTime must be HH:mm"),
    patientId: z.string().uuid().optional().nullable(),
  }),
}), asyncHandler(async (req, res) => {
  const auth = req.auth;
  if (["BRANCH_MANAGER", "RECEPTIONIST"].includes(auth.role) && auth.branchId !== req.body.branchId) {
    throw new ApiError(403, "You can only create holds for your own branch");
  }
  const idempotencyKey = req.header("Idempotency-Key") || null;
  const hold = await createHold(req, { ...req.body, idempotencyKey });
  sendSuccess(res, {
    status: 201,
    message: "Slot held temporarily. Complete booking before it expires.",
    data: {
      id: hold.id,
      doctorId: hold.doctorId,
      branchId: hold.branchId,
      patientId: hold.patientId,
      startsAt: hold.startsAt,
      endsAt: hold.endsAt,
      expiresAt: hold.expiresAt,
      expiresInSeconds: Math.max(0, Math.round((hold.expiresAt.getTime() - Date.now()) / 1000)),
      status: hold.status,
    },
  });
}));

router.delete("/holds/:id", asyncHandler(async (req, res) => {
  const hold = await releaseHold(req, req.params.id);
  sendSuccess(res, { message: "Slot hold released", data: { id: hold.id, status: hold.status } });
}));

const bookSchema = z.object({
  doctorId: z.string().uuid(),
  branchId: z.string().uuid(),
  date: z.string().refine(isValidDateStr, "date must be YYYY-MM-DD"),
  startTime: z.string().refine(isValidTimeStr, "startTime must be HH:mm"),
  patientId: z.string().uuid().optional().nullable(),
  reservationId: z.string().uuid().optional().nullable(),
  notes: z.string().trim().max(1000).optional().default(""),
  idempotencyKey: z.string().trim().max(120).optional(),
});

router.post("/", requirePermission("appointments.book"), validate({ body: bookSchema }), asyncHandler(async (req, res) => {
  const auth = req.auth;
  if (["BRANCH_MANAGER", "RECEPTIONIST"].includes(auth.role) && auth.branchId !== req.body.branchId) {
    throw new ApiError(403, "You can only book appointments at your own branch");
  }
  await expireReservations();
  const idempotencyKey = req.header("Idempotency-Key") || req.body.idempotencyKey || null;
  const appointment = await confirmAppointment(req, { ...req.body, idempotencyKey });
  sendSuccess(res, { status: 201, message: "Appointment booked successfully", data: serializeAppointment(appointment) });
}));

router.get("/", asyncHandler(async (req, res) => {
  const auth = req.auth;
  const { page, limit, skip } = parsePagination(req.query);
  const where = {};

  let scopedBranchId = null;
  if (auth.role === "PATIENT") {
    where.patientId = auth.patientId;
  } else if (auth.role === "DOCTOR") {
    where.doctorId = auth.doctorId;
    if (req.query.branchId) where.branchId = String(req.query.branchId);
  } else if (auth.role === "SUPER_ADMIN") {
    if (req.query.branchId) where.branchId = String(req.query.branchId);
    if (req.query.doctorId) where.doctorId = String(req.query.doctorId);
    if (req.query.patientId) where.patientId = String(req.query.patientId);
  } else if (["BRANCH_MANAGER", "RECEPTIONIST", "ACCOUNTANT"].includes(auth.role)) {
    if (!auth.branchId) throw new ApiError(403, "Your account is not assigned to a branch");
    if (req.query.branchId && String(req.query.branchId) !== auth.branchId) throw new ApiError(403, "You can only access appointments in your branch");
    where.branchId = auth.branchId;
  } else {
    throw new ApiError(403, "You do not have permission to view appointments");
  }
  if (where.branchId && typeof where.branchId === "string") scopedBranchId = where.branchId;

  if (req.query.status) {
    const statuses = String(req.query.status).split(",").map((s) => s.trim().toUpperCase()).filter((s) => STATUSES.includes(s));
    if (statuses.length) where.status = { in: statuses };
  }
  if (req.query.doctorId && auth.role !== "DOCTOR") where.doctorId = String(req.query.doctorId);
  if (req.query.patientId && auth.role !== "PATIENT") where.patientId = String(req.query.patientId);
  if (req.query.search) {
    const q = String(req.query.search).trim();
    where.OR = [
      { appointmentCode: { contains: q, mode: "insensitive" } },
      { bookingReference: { contains: q, mode: "insensitive" } },
      { patient: { user: { fullName: { contains: q, mode: "insensitive" } } } },
      { doctor: { user: { fullName: { contains: q, mode: "insensitive" } } } },
    ];
  }

  let dateFilter = null;
  if (req.query.date) {
    const date = String(req.query.date);
    if (!isValidDateStr(date)) throw new ApiError(422, "date must be YYYY-MM-DD");
    let tz = "Asia/Dhaka";
    if (scopedBranchId) {
      const b = await prisma.branch.findUnique({ where: { id: scopedBranchId }, select: { timezone: true } });
      if (b?.timezone) tz = b.timezone;
    }
    dateFilter = {
      gte: zonedDateTimeToUtc(date, "00:00", tz),
      lt: zonedDateTimeToUtc(addDaysStr(date, 1), "00:00", tz),
    };
    where.startsAt = dateFilter;
  }

  const [items, total] = await Promise.all([
    prisma.appointment.findMany({
      where,
      include: APPT_INCLUDE,
      orderBy: { startsAt: dateFilter ? "asc" : "desc" },
      skip,
      take: limit,
    }),
    prisma.appointment.count({ where }),
  ]);

  sendSuccess(res, { data: items.map(serializeAppointment), meta: buildMeta({ page, limit, total }) });
}));

function assertCanViewAppointment(auth, appt) {
  if (auth.role === "SUPER_ADMIN") return;
  if (auth.role === "PATIENT" && auth.patientId === appt.patientId) return;
  if (auth.role === "DOCTOR" && auth.doctorId === appt.doctorId) return;
  if (["BRANCH_MANAGER", "RECEPTIONIST", "ACCOUNTANT"].includes(auth.role) && auth.branchId === appt.branchId) return;
  throw new ApiError(403, "You do not have access to this appointment");
}

router.get("/:id", asyncHandler(async (req, res) => {
  const appt = await prisma.appointment.findUnique({ where: { id: req.params.id }, include: APPT_INCLUDE });
  if (!appt) throw new ApiError(404, "Appointment not found");
  assertCanViewAppointment(req.auth, appt);
  sendSuccess(res, { data: serializeAppointment(appt) });
}));

router.get("/:id/history", asyncHandler(async (req, res) => {
  const appt = await prisma.appointment.findUnique({ where: { id: req.params.id }, select: { id: true, patientId: true, doctorId: true, branchId: true } });
  if (!appt) throw new ApiError(404, "Appointment not found");
  assertCanViewAppointment(req.auth, appt);
  const history = await prisma.appointmentStatusHistory.findMany({ where: { appointmentId: appt.id }, orderBy: { createdAt: "asc" } });
  sendSuccess(res, { data: history });
}));

router.post("/:id/check-in", requirePermission("queue.manage"), asyncHandler(async (req, res) => {
  const appt = await checkInAppointment(req, req.params.id);
  sendSuccess(res, { message: "Patient checked in", data: serializeAppointment(appt) });
}));

router.post("/:id/start", requirePermission("queue.manage"), asyncHandler(async (req, res) => {
  const appt = await startAppointment(req, req.params.id);
  sendSuccess(res, { message: "Consultation started", data: serializeAppointment(appt) });
}));

router.post("/:id/cancel", validate({ body: z.object({ reason: z.string().trim().max(500).optional().default("") }) }), asyncHandler(async (req, res) => {
  const appt = await cancelAppointment(req, req.params.id, req.body.reason);
  sendSuccess(res, { message: "Appointment cancelled", data: serializeAppointment(appt) });
}));

router.post("/:id/no-show", requirePermission("appointments.manage"), validate({ body: z.object({ note: z.string().trim().max(500).optional().default("") }) }), asyncHandler(async (req, res) => {
  const appt = await markNoShow(req, req.params.id, req.body.note);
  sendSuccess(res, { message: "Appointment marked as no-show", data: serializeAppointment(appt) });
}));

router.post("/:id/reschedule", validate({
  body: z.object({
    date: z.string().refine(isValidDateStr, "date must be YYYY-MM-DD"),
    startTime: z.string().refine(isValidTimeStr, "startTime must be HH:mm"),
    branchId: z.string().uuid().optional().nullable(),
    reason: z.string().trim().max(500).optional().default(""),
  }),
}), asyncHandler(async (req, res) => {
  const appt = await rescheduleAppointment(req, req.params.id, req.body);
  sendSuccess(res, { status: 201, message: "Appointment rescheduled", data: serializeAppointment(appt) });
}));

router.post("/:id/consultation", requireRoles("DOCTOR"), validate({
  body: z.object({
    symptoms: z.string().trim().max(2000).optional().default(""),
    diagnosis: z.string().trim().min(2, "Diagnosis is required").max(2000),
    notes: z.string().trim().max(4000).optional().default(""),
    followUpInstructions: z.string().trim().max(2000).optional().default(""),
    followUpDate: z.string().refine(isValidDateStr, "followUpDate must be YYYY-MM-DD").optional().nullable(),
    diagnosticTestIds: z.array(z.string().uuid()).optional().default([]),
    orderNotes: z.string().trim().max(500).optional().default(""),
  }),
}), asyncHandler(async (req, res) => {
  const result = await recordConsultation(req, req.params.id, req.body);
  sendSuccess(res, {
    status: 201,
    message: "Consultation recorded",
    data: {
      consultation: result.consultation,
      invoice: serializeInvoice(result.invoice),
      order: serializeOrder(result.order),
    },
  });
}));

export default router;
