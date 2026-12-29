import { Router } from "express";
import { z } from "zod";
import { prisma } from "../config/prisma.js";
import { authenticate, requirePermission, requireRoles } from "../middlewares/auth.js";
import { validate, parsePagination, buildMeta } from "../middlewares/validate.js";
import { ApiError, asyncHandler, sendSuccess } from "../utils/api-response.js";
import { hashPassword, makeReference } from "../utils/auth.js";
import { publicUser } from "../utils/serializers.js";
import { dateStrToUtcDate } from "../utils/time.js";
import { writeAudit } from "../services/audit.service.js";
import { notify } from "../services/notification.service.js";

const router = Router();

const PATIENT_INCLUDE = {
  user: { select: { id: true, email: true, fullName: true, phone: true, avatar: true, status: true, role: true, createdAt: true } },
  branch: { select: { id: true, name: true, code: true } },
  _count: { select: { appointments: true, consultations: true, invoices: true, reports: true } },
};

const optionalDate = z
  .string()
  .trim()
  .optional()
  .nullable()
  .refine((v) => !v || /^\d{4}-\d{2}-\d{2}$/.test(v), "Date must be YYYY-MM-DD");

const patientProfileSchema = z.object({
  dateOfBirth: optionalDate,
  gender: z.enum(["", "male", "female", "other"]).optional(),
  bloodGroup: z.string().trim().max(10).optional(),
  address: z.string().trim().max(300).optional(),
  emergencyContactName: z.string().trim().max(120).optional(),
  emergencyContactPhone: z.string().trim().max(30).optional(),
});

const createPatientSchema = patientProfileSchema.extend({
  fullName: z.string().trim().min(2).max(120),
  email: z.string().trim().toLowerCase().email("Enter a valid email address"),
  password: z.string().min(8, "Password must be at least 8 characters").max(72),
  phone: z.string().trim().max(30).optional().default(""),
  avatar: z.string().trim().max(500).optional().default(""),
  branchId: z.string().uuid().optional().nullable(),
});

function branchScopeWhere(req) {
  if (req.auth.role === "SUPER_ADMIN") return req.query.branchId ? { branchId: String(req.query.branchId) } : {};
  if (req.auth.role === "BRANCH_MANAGER" || req.auth.role === "RECEPTIONIST") {
    if (!req.auth.branchId) throw new ApiError(403, "Your account is not assigned to a branch");
    if (req.query.branchId && String(req.query.branchId) !== req.auth.branchId) throw new ApiError(403, "You can only access patients in your branch");
    return { branchId: req.auth.branchId };
  }
  return {};
}

/* ------------------------------- Patient self ------------------------------ */

router.get("/me", authenticate, requireRoles("PATIENT"), asyncHandler(async (req, res) => {
  const patient = await prisma.patient.findUnique({
    where: { id: req.auth.patientId },
    include: {
      ...PATIENT_INCLUDE,
      appointments: { orderBy: { startsAt: "desc" }, take: 5, include: { doctor: { include: { user: { select: { fullName: true, avatar: true } }, specialization: true } }, branch: { select: { id: true, name: true } } } },
    },
  });
  sendSuccess(res, { data: patient });
}));

router.patch("/me", authenticate, requireRoles("PATIENT"), validate({ body: patientProfileSchema.extend({ phone: z.string().trim().max(30).optional(), avatar: z.string().trim().max(500).optional() }) }), asyncHandler(async (req, res) => {
  const body = req.body;
  const patientData = {};
  for (const key of ["gender", "bloodGroup", "address", "emergencyContactName", "emergencyContactPhone"]) {
    if (body[key] !== undefined) patientData[key] = body[key];
  }
  if (body.dateOfBirth !== undefined) patientData.dateOfBirth = body.dateOfBirth ? dateStrToUtcDate(body.dateOfBirth) : null;
  const userData = {};
  if (body.phone !== undefined) userData.phone = body.phone;
  if (body.avatar !== undefined) userData.avatar = body.avatar;

  await prisma.$transaction([
    prisma.patient.update({ where: { id: req.auth.patientId }, data: patientData }),
    ...(Object.keys(userData).length ? [prisma.user.update({ where: { id: req.auth.id }, data: userData })] : []),
  ]);
  const patient = await prisma.patient.findUnique({ where: { id: req.auth.patientId }, include: PATIENT_INCLUDE });
  sendSuccess(res, { message: "Profile updated", data: patient });
}));

router.get("/me/following", authenticate, requireRoles("PATIENT"), asyncHandler(async (req, res) => {
  const follows = await prisma.follow.findMany({
    where: { patientId: req.auth.patientId },
    include: {
      doctor: {
        include: {
          user: { select: { id: true, fullName: true, avatar: true } },
          specialization: true,
          assignments: { where: { isActive: true }, include: { branch: { select: { id: true, name: true, code: true } } } },
        },
      },
    },
    orderBy: { createdAt: "desc" },
  });
  sendSuccess(res, {
    data: follows.map((f) => ({
      id: f.id,
      followedAt: f.createdAt,
      doctor: { ...f.doctor, consultationFee: Number(f.doctor.consultationFee), assignments: f.doctor.assignments.map((a) => ({ ...a, consultationFee: a.consultationFee === null ? null : Number(a.consultationFee) })) },
    })),
  });
}));

/* ------------------------------ Staff listing ------------------------------ */

router.get("/", authenticate, requirePermission("patients.read"), asyncHandler(async (req, res) => {
  const { page, limit, skip } = parsePagination(req.query);
  const where = { ...branchScopeWhere(req) };

  if (req.auth.role === "DOCTOR") {
    const doctorId = req.auth.doctorId;
    where.OR = [{ appointments: { some: { doctorId } } }, { consultations: { some: { doctorId } } }];
  }
  if (req.query.search) {
    const q = String(req.query.search).trim();
    const searchOr = [
      { user: { fullName: { contains: q, mode: "insensitive" } } },
      { user: { email: { contains: q, mode: "insensitive" } } },
      { user: { phone: { contains: q, mode: "insensitive" } } },
      { patientCode: { contains: q, mode: "insensitive" } },
    ];
    where.AND = [...(where.AND || []), { OR: searchOr }];
  }

  const [items, total] = await Promise.all([
    prisma.patient.findMany({ where, include: PATIENT_INCLUDE, orderBy: { createdAt: "desc" }, skip, take: limit }),
    prisma.patient.count({ where }),
  ]);
  sendSuccess(res, { data: items.map((p) => ({ ...p, user: publicUser(p.user) })), meta: buildMeta({ page, limit, total }) });
}));

router.post("/", authenticate, requirePermission("patients.manage"), validate({ body: createPatientSchema }), asyncHandler(async (req, res) => {
  const auth = req.auth;
  const body = req.body;
  let branchId = body.branchId || null;
  if (auth.role === "BRANCH_MANAGER" || auth.role === "RECEPTIONIST") {
    if (!auth.branchId) throw new ApiError(403, "Your account is not assigned to a branch");
    branchId = auth.branchId;
  }
  if (branchId) {
    const branch = await prisma.branch.findUnique({ where: { id: branchId } });
    if (!branch || !branch.isActive) throw new ApiError(422, "Branch not found or inactive");
  }
  const existing = await prisma.user.findUnique({ where: { email: body.email } });
  if (existing) throw new ApiError(409, "An account with this email already exists");

  const passwordHash = await hashPassword(body.password);
  const created = await prisma.$transaction(async (tx) => {
    return tx.user.create({
      data: {
        email: body.email,
        passwordHash,
        fullName: body.fullName,
        phone: body.phone,
        avatar: body.avatar,
        role: "PATIENT",
        status: "ACTIVE",
        patient: {
          create: {
            patientCode: makeReference("PAT"),
            dateOfBirth: body.dateOfBirth ? dateStrToUtcDate(body.dateOfBirth) : null,
            gender: body.gender || "",
            bloodGroup: body.bloodGroup || "",
            address: body.address || "",
            emergencyContactName: body.emergencyContactName || "",
            emergencyContactPhone: body.emergencyContactPhone || "",
            branchId,
            createdById: auth.id,
          },
        },
      },
      include: { patient: { include: PATIENT_INCLUDE } },
    });
  });

  await notify({ userId: created.id, title: "Welcome to CareGuid", message: "Your patient profile has been created at the clinic.", type: "WELCOME" });
  await writeAudit({ req, action: "PATIENT_CREATED", resourceType: "Patient", resourceId: created.patient.id, branchId, description: `Patient ${body.fullName} registered by staff`, metadata: { patientCode: created.patient.patientCode } });
  sendSuccess(res, { status: 201, message: "Patient created", data: { ...created.patient, user: publicUser(created) } });
}));

/* ------------------------------ Single patient ---------------------------- */

router.get("/:id", authenticate, asyncHandler(async (req, res) => {
  const auth = req.auth;
  const patient = await prisma.patient.findUnique({
    where: { id: req.params.id },
    include: {
      ...PATIENT_INCLUDE,
      appointments: {
        orderBy: { startsAt: "desc" },
        take: 10,
        include: { doctor: { include: { user: { select: { fullName: true, avatar: true } }, specialization: true } }, branch: { select: { id: true, name: true } } },
      },
      invoices: { orderBy: { createdAt: "desc" }, take: 5, include: { items: true } },
    },
  });
  if (!patient) throw new ApiError(404, "Patient not found");

  if (auth.role === "PATIENT") {
    if (auth.patientId !== patient.id) throw new ApiError(403, "You can only view your own profile");
  } else if (auth.role === "SUPER_ADMIN") {
    // allowed
  } else if (auth.role === "BRANCH_MANAGER" || auth.role === "RECEPTIONIST") {
    if (patient.branchId !== auth.branchId) throw new ApiError(403, "This patient belongs to another branch");
  } else if (auth.role === "DOCTOR") {
    const related = await prisma.appointment.findFirst({ where: { patientId: patient.id, doctorId: auth.doctorId }, select: { id: true } });
    const consulted = await prisma.consultation.findFirst({ where: { patientId: patient.id, doctorId: auth.doctorId }, select: { id: true } });
    if (!related && !consulted) throw new ApiError(403, "You can only view patients you have treated");
  } else {
    throw new ApiError(403, "You do not have permission to view this patient");
  }

  sendSuccess(res, {
    data: {
      ...patient,
      user: publicUser(patient.user),
      appointments: patient.appointments.map((a) => ({ ...a, consultationFee: Number(a.consultationFee) })),
      invoices: patient.invoices.map((i) => ({ ...i, subtotal: Number(i.subtotal), discount: Number(i.discount), total: Number(i.total), paidAmount: Number(i.paidAmount), balance: Number(i.balance) })),
    },
  });
}));

const updatePatientSchema = patientProfileSchema.extend({
  fullName: z.string().trim().min(2).max(120).optional(),
  phone: z.string().trim().max(30).optional(),
  avatar: z.string().trim().max(500).optional(),
  status: z.enum(["ACTIVE", "SUSPENDED"]).optional(),
  branchId: z.string().uuid().nullable().optional(),
});

router.patch("/:id", authenticate, requirePermission("patients.manage"), validate({ body: updatePatientSchema }), asyncHandler(async (req, res) => {
  const patient = await prisma.patient.findUnique({ where: { id: req.params.id }, include: { user: true } });
  if (!patient) throw new ApiError(404, "Patient not found");
  const auth = req.auth;
  if (["BRANCH_MANAGER", "RECEPTIONIST"].includes(auth.role)) {
    if (!auth.branchId || patient.branchId !== auth.branchId) throw new ApiError(403, "You can only manage patients in your branch");
  }

  const body = req.body;
  const patientData = {};
  for (const key of ["gender", "bloodGroup", "address", "emergencyContactName", "emergencyContactPhone"]) {
    if (body[key] !== undefined) patientData[key] = body[key];
  }
  if (body.dateOfBirth !== undefined) patientData.dateOfBirth = body.dateOfBirth ? dateStrToUtcDate(body.dateOfBirth) : null;
  if (body.branchId !== undefined && auth.role === "SUPER_ADMIN") patientData.branchId = body.branchId;
  if (body.branchId && auth.role !== "SUPER_ADMIN") {
    if (body.branchId !== patient.branchId) throw new ApiError(403, "Only super admins can move patients between branches");
  }

  const userData = {};
  if (body.fullName !== undefined) userData.fullName = body.fullName;
  if (body.phone !== undefined) userData.phone = body.phone;
  if (body.avatar !== undefined) userData.avatar = body.avatar;
  if (body.status !== undefined) {
    if (auth.role !== "SUPER_ADMIN" && auth.role !== "BRANCH_MANAGER") throw new ApiError(403, "Only administrators can change patient account status");
    userData.status = body.status;
  }

  const updated = await prisma.$transaction(async (tx) => {
    const p = await tx.patient.update({ where: { id: patient.id }, data: patientData, include: PATIENT_INCLUDE });
    const u = Object.keys(userData).length ? await tx.user.update({ where: { id: patient.userId }, data: userData }) : patient.user;
    return { ...p, user: u };
  });
  await writeAudit({ req, action: "PATIENT_UPDATED", resourceType: "Patient", resourceId: patient.id, branchId: updated.branchId, description: `Updated patient ${updated.patientCode}`, metadata: { fields: Object.keys(body) } });
  sendSuccess(res, { message: "Patient updated", data: { ...updated, user: publicUser(updated.user) } });
}));

router.delete("/:id", authenticate, requirePermission("patients.manage"), asyncHandler(async (req, res) => {
  const patient = await prisma.patient.findUnique({ where: { id: req.params.id }, include: { user: true } });
  if (!patient) throw new ApiError(404, "Patient not found");
  const auth = req.auth;
  if (["BRANCH_MANAGER", "RECEPTIONIST"].includes(auth.role) && patient.branchId !== auth.branchId) {
    throw new ApiError(403, "You can only manage patients in your branch");
  }
  const upcoming = await prisma.appointment.count({ where: { patientId: patient.id, status: { in: ["PENDING", "CONFIRMED"] }, startsAt: { gte: new Date() } } });
  if (upcoming > 0) throw new ApiError(409, `Patient has ${upcoming} upcoming appointment(s). Cancel or complete them first.`);
  await prisma.user.update({ where: { id: patient.userId }, data: { status: "SUSPENDED" } });
  await writeAudit({ req, action: "PATIENT_DEACTIVATED", resourceType: "Patient", resourceId: patient.id, branchId: patient.branchId, description: `Deactivated patient ${patient.patientCode}` });
  sendSuccess(res, { message: "Patient account deactivated" });
}));

export default router;
