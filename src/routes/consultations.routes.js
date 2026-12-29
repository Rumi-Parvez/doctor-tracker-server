import { Router } from "express";
import { z } from "zod";
import { prisma } from "../config/prisma.js";
import { authenticate, requireRoles } from "../middlewares/auth.js";
import { validate, parsePagination, buildMeta } from "../middlewares/validate.js";
import { ApiError, asyncHandler, sendSuccess } from "../utils/api-response.js";
import { dateStrToUtcDate, isValidDateStr } from "../utils/time.js";
import { writeAudit } from "../services/audit.service.js";

const router = Router();
router.use(authenticate);

const CONSULTATION_INCLUDE = {
  appointment: { select: { id: true, appointmentCode: true, startsAt: true, status: true, branchId: true, branch: { select: { id: true, name: true, code: true } } } },
  patient: { include: { user: { select: { id: true, fullName: true, email: true, phone: true, avatar: true } } } },
  doctor: { include: { user: { select: { id: true, fullName: true, avatar: true } }, specialization: true } },
  orders: { include: { items: { include: { test: true } } } },
};

function scopeWhere(auth) {
  if (auth.role === "PATIENT") return { patientId: auth.patientId };
  if (auth.role === "DOCTOR") return { doctorId: auth.doctorId };
  if (auth.role === "SUPER_ADMIN") return {};
  if (auth.role === "BRANCH_MANAGER") {
    if (!auth.branchId) throw new ApiError(403, "Your account is not assigned to a branch");
    return { appointment: { branchId: auth.branchId } };
  }
  throw new ApiError(403, "You do not have permission to view consultations");
}

router.get("/", asyncHandler(async (req, res) => {
  const { page, limit, skip } = parsePagination(req.query);
  const where = { ...scopeWhere(req.auth) };
  if (req.query.patientId && req.auth.role !== "PATIENT") where.patientId = String(req.query.patientId);
  if (req.query.doctorId && req.auth.role !== "DOCTOR") where.doctorId = String(req.query.doctorId);
  if (req.query.branchId && req.auth.role === "SUPER_ADMIN") where.appointment = { branchId: String(req.query.branchId) };
  if (req.query.search) {
    const q = String(req.query.search).trim();
    where.OR = [
      { diagnosis: { contains: q, mode: "insensitive" } },
      { patient: { user: { fullName: { contains: q, mode: "insensitive" } } } },
      { doctor: { user: { fullName: { contains: q, mode: "insensitive" } } } },
    ];
  }
  const [items, total] = await Promise.all([
    prisma.consultation.findMany({ where, include: CONSULTATION_INCLUDE, orderBy: { createdAt: "desc" }, skip, take: limit }),
    prisma.consultation.count({ where }),
  ]);
  sendSuccess(res, { data: items, meta: buildMeta({ page, limit, total }) });
}));

router.get("/:id", asyncHandler(async (req, res) => {
  const consultation = await prisma.consultation.findUnique({ where: { id: req.params.id }, include: CONSULTATION_INCLUDE });
  if (!consultation) throw new ApiError(404, "Consultation not found");
  const auth = req.auth;
  const allowed =
    auth.role === "SUPER_ADMIN" ||
    (auth.role === "PATIENT" && consultation.patientId === auth.patientId) ||
    (auth.role === "DOCTOR" && consultation.doctorId === auth.doctorId) ||
    (auth.role === "BRANCH_MANAGER" && consultation.appointment.branchId === auth.branchId);
  if (!allowed) throw new ApiError(403, "You do not have access to this consultation");
  sendSuccess(res, { data: consultation });
}));

router.patch("/:id", requireRoles("DOCTOR"), validate({
  body: z.object({
    symptoms: z.string().trim().max(2000).optional(),
    diagnosis: z.string().trim().min(2).max(2000).optional(),
    notes: z.string().trim().max(4000).optional(),
    followUpInstructions: z.string().trim().max(2000).optional(),
    followUpDate: z.string().refine(isValidDateStr, "followUpDate must be YYYY-MM-DD").optional().nullable(),
  }),
}), asyncHandler(async (req, res) => {
  const consultation = await prisma.consultation.findUnique({ where: { id: req.params.id } });
  if (!consultation) throw new ApiError(404, "Consultation not found");
  if (consultation.doctorId !== req.auth.doctorId) throw new ApiError(403, "Only the treating doctor can edit this consultation");
  const data = {};
  for (const key of ["symptoms", "diagnosis", "notes", "followUpInstructions"]) {
    if (req.body[key] !== undefined) data[key] = req.body[key];
  }
  if (req.body.followUpDate !== undefined) data.followUpDate = req.body.followUpDate ? dateStrToUtcDate(req.body.followUpDate) : null;
  const updated = await prisma.consultation.update({ where: { id: consultation.id }, data, include: CONSULTATION_INCLUDE });
  await writeAudit({ req, action: "CONSULTATION_UPDATED", resourceType: "Consultation", resourceId: consultation.id, branchId: updated.appointment.branchId, description: "Consultation record updated" });
  sendSuccess(res, { message: "Consultation updated", data: updated });
}));

export default router;
