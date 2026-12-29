import { Router } from "express";
import { z } from "zod";
import { prisma } from "../config/prisma.js";
import { authenticate, requirePermission, requireRoles, assertBranchAccess, canAccessBranch } from "../middlewares/auth.js";
import { validate, parsePagination, buildMeta } from "../middlewares/validate.js";
import { ApiError, asyncHandler, sendSuccess } from "../utils/api-response.js";
import { hashPassword, makeReference } from "../utils/auth.js";
import { serializeDoctor, publicUser } from "../utils/serializers.js";
import { dateStrToUtcDate, isValidDateStr, isValidTimeStr, timeToMinutes } from "../utils/time.js";
import { getDayAvailability, getMonthAvailability } from "../services/availability.service.js";
import { expireReservations } from "../services/appointment.service.js";
import { writeAudit } from "../services/audit.service.js";
import { notify } from "../services/notification.service.js";

const router = Router();

const timeRe = /^([01]\d|2[0-3]):[0-5]\d$/;
const PUBLIC_DOCTOR_INCLUDE = {
  user: { select: { id: true, fullName: true, avatar: true } },
  specialization: true,
  assignments: {
    where: { isActive: true },
    include: { branch: { select: { id: true, name: true, code: true, address: true, city: true, phone: true, isActive: true, timezone: true } } },
    orderBy: { createdAt: "asc" },
  },
};

async function resolveBranchId(doctorId, branchId) {
  if (branchId) return branchId;
  const first = await prisma.doctorBranchAssignment.findFirst({ where: { doctorId, isActive: true, branch: { isActive: true } }, orderBy: { createdAt: "asc" } });
  if (!first) throw new ApiError(404, "Doctor has no active branch assignment");
  return first.branchId;
}

/* ------------------------------- Public read ------------------------------ */

router.get("/", asyncHandler(async (req, res) => {
  const { page, limit, skip } = parsePagination(req.query);
  const search = String(req.query.search || "").trim();
  const branchId = req.query.branchId ? String(req.query.branchId) : null;
  const specializationId = req.query.specializationId ? String(req.query.specializationId) : null;
  const specializationSlug = req.query.specialization ? String(req.query.specialization) : null;

  const where = {
    isActive: true,
    user: { status: "ACTIVE" },
    ...(specializationId ? { specializationId } : {}),
    ...(specializationSlug ? { specialization: { slug: specializationSlug } } : {}),
    ...(branchId ? { assignments: { some: { branchId, isActive: true } } } : { assignments: { some: { isActive: true } } }),
    ...(search
      ? {
          OR: [
            { user: { fullName: { contains: search, mode: "insensitive" } } },
            { qualifications: { contains: search, mode: "insensitive" } },
            { bio: { contains: search, mode: "insensitive" } },
            { specialization: { name: { contains: search, mode: "insensitive" } } },
          ],
        }
      : {}),
  };

  const [doctors, total] = await Promise.all([
    prisma.doctor.findMany({
      where,
      include: PUBLIC_DOCTOR_INCLUDE,
      orderBy: [{ experienceYears: "desc" }, { createdAt: "desc" }],
      skip,
      take: limit,
    }),
    prisma.doctor.count({ where }),
  ]);

  const data = doctors.map((d) =>
    serializeDoctor({
      ...d,
      assignments: d.assignments.filter((a) => a.branch?.isActive),
    })
  );
  sendSuccess(res, { data, meta: buildMeta({ page, limit, total }) });
}));

router.get("/:id/availability", asyncHandler(async (req, res) => {
  const date = String(req.query.date || "");
  if (!isValidDateStr(date)) throw new ApiError(422, "date query (YYYY-MM-DD) is required");
  const branchId = await resolveBranchId(req.params.id, req.query.branchId ? String(req.query.branchId) : null);
  await expireReservations();
  const data = await getDayAvailability({ doctorId: req.params.id, branchId, date });
  sendSuccess(res, { message: "Availability loaded", data });
}));

router.get("/:id/availability/month", asyncHandler(async (req, res) => {
  const month = String(req.query.month || "");
  if (!/^\d{4}-\d{2}$/.test(month)) throw new ApiError(422, "month query (YYYY-MM) is required");
  const branchId = await resolveBranchId(req.params.id, req.query.branchId ? String(req.query.branchId) : null);
  await expireReservations();
  const data = await getMonthAvailability({ doctorId: req.params.id, branchId, month });
  sendSuccess(res, { message: "Monthly availability loaded", data });
}));

/* ----------------------------- Follow (patient) --------------------------- */

router.post("/:id/follow", authenticate, requireRoles("PATIENT"), asyncHandler(async (req, res) => {
  const doctor = await prisma.doctor.findUnique({ where: { id: req.params.id }, include: { user: true } });
  if (!doctor || !doctor.isActive || doctor.user.status !== "ACTIVE") throw new ApiError(404, "Doctor not found");
  await prisma.follow.upsert({
    where: { patientId_doctorId: { patientId: req.auth.patientId, doctorId: doctor.id } },
    update: {},
    create: { patientId: req.auth.patientId, doctorId: doctor.id },
  });
  sendSuccess(res, { message: `You are now following ${doctor.user.fullName}`, data: { following: true } });
}));

router.delete("/:id/follow", authenticate, requireRoles("PATIENT"), asyncHandler(async (req, res) => {
  await prisma.follow.deleteMany({ where: { patientId: req.auth.patientId, doctorId: req.params.id } });
  sendSuccess(res, { message: "Unfollowed doctor", data: { following: false } });
}));

router.get("/:id/follow-status", authenticate, requireRoles("PATIENT"), asyncHandler(async (req, res) => {
  const follow = await prisma.follow.findUnique({
    where: { patientId_doctorId: { patientId: req.auth.patientId, doctorId: req.params.id } },
    select: { id: true },
  });
  sendSuccess(res, { data: { following: Boolean(follow) } });
}));

/* ------------------------------ Doctor detail ----------------------------- */

router.get("/:id", asyncHandler(async (req, res) => {
  const doctor = await prisma.doctor.findUnique({
    where: { id: req.params.id },
    include: {
      ...PUBLIC_DOCTOR_INCLUDE,
      schedules: { where: { isActive: true }, include: { branch: { select: { id: true, name: true, code: true } } } },
    },
  });
  if (!doctor || !doctor.isActive) throw new ApiError(404, "Doctor not found");
  const activeUser = await prisma.user.findUnique({ where: { id: doctor.userId }, select: { status: true } });
  if (!activeUser || activeUser.status !== "ACTIVE") throw new ApiError(404, "Doctor not found");
  const activeAssignments = doctor.assignments.filter((a) => a.branch?.isActive);
  if (activeAssignments.length === 0) throw new ApiError(404, "Doctor not found");
  const payload = serializeDoctor({
    ...doctor,
    assignments: activeAssignments,
  });
  sendSuccess(res, { data: payload });
}));

/* --------------------------- Management: doctor --------------------------- */

const doctorProfileBase = {
  specializationId: z.string().uuid("Specialization is required"),
  qualifications: z.string().trim().max(300).optional().default(""),
  experienceYears: z.coerce.number().int().min(0).max(70).optional().default(0),
  consultationFee: z.coerce.number().min(0).max(1000000).optional().default(500),
  bio: z.string().trim().max(3000).optional().default(""),
  languages: z.string().trim().max(200).optional().default("English, Bangla"),
};

const createDoctorSchema = z.object({
  fullName: z.string().trim().min(2).max(120),
  email: z.string().trim().toLowerCase().email("Enter a valid email address"),
  password: z.string().min(8, "Password must be at least 8 characters").max(72),
  phone: z.string().trim().max(30).optional().default(""),
  avatar: z.string().trim().max(500).optional().default(""),
  ...doctorProfileBase,
  branchId: z.string().uuid("Branch is required"),
  branchConsultationFee: z.coerce.number().min(0).max(1000000).optional(),
});

router.post("/", authenticate, requirePermission("doctors.manage"), validate({ body: createDoctorSchema }), asyncHandler(async (req, res) => {
  const auth = req.auth;
  const body = req.body;
  if (auth.role === "BRANCH_MANAGER") {
    if (!auth.branchId) throw new ApiError(403, "Your account is not assigned to a branch");
    if (body.branchId !== auth.branchId) throw new ApiError(403, "You can only add doctors to your own branch");
  }
  const [specialization, branch, existing] = await Promise.all([
    prisma.specialization.findUnique({ where: { id: body.specializationId } }),
    prisma.branch.findUnique({ where: { id: body.branchId } }),
    prisma.user.findUnique({ where: { email: body.email } }),
  ]);
  if (!specialization || !specialization.isActive) throw new ApiError(422, "Selected specialization is invalid or inactive");
  if (!branch || !branch.isActive) throw new ApiError(422, "Selected branch is invalid or inactive");
  if (existing) throw new ApiError(409, "An account with this email already exists");

  const passwordHash = await hashPassword(body.password);
  const created = await prisma.$transaction(async (tx) => {
    const user = await tx.user.create({
      data: {
        email: body.email,
        passwordHash,
        fullName: body.fullName,
        phone: body.phone,
        avatar: body.avatar,
        role: "DOCTOR",
        branchId: body.branchId,
        doctor: {
          create: {
            doctorCode: makeReference("DOC"),
            specializationId: body.specializationId,
            qualifications: body.qualifications,
            experienceYears: body.experienceYears,
            consultationFee: body.consultationFee,
            bio: body.bio,
            languages: body.languages,
            assignments: {
              create: {
                branchId: body.branchId,
                consultationFee: body.branchConsultationFee ?? body.consultationFee,
              },
            },
          },
        },
      },
      include: { branch: true, doctor: { include: { specialization: true, assignments: { include: { branch: true } } } } },
    });
    return user;
  });

  await notify({ userId: created.id, title: "Welcome to CareGuid", message: "Your doctor account has been created. Please review your schedule and profile.", type: "WELCOME" });
  await writeAudit({ req, action: "DOCTOR_CREATED", resourceType: "Doctor", resourceId: created.doctor.id, branchId: body.branchId, description: `Created doctor ${body.fullName} (${body.email})` });
  sendSuccess(res, { status: 201, message: "Doctor created", data: { user: publicUser(created), doctor: serializeDoctor(created.doctor) } });
}));

const updateDoctorSchema = z.object({
  fullName: z.string().trim().min(2).max(120).optional(),
  phone: z.string().trim().max(30).optional(),
  avatar: z.string().trim().max(500).optional(),
  specializationId: z.string().uuid().optional(),
  qualifications: z.string().trim().max(300).optional(),
  experienceYears: z.coerce.number().int().min(0).max(70).optional(),
  consultationFee: z.coerce.number().min(0).max(1000000).optional(),
  bio: z.string().trim().max(3000).optional(),
  languages: z.string().trim().max(200).optional(),
});

router.patch("/:id", authenticate, requireRoles("SUPER_ADMIN", "BRANCH_MANAGER", "DOCTOR"), validate({ body: updateDoctorSchema }), asyncHandler(async (req, res) => {
  const auth = req.auth;
  const doctor = await prisma.doctor.findUnique({ where: { id: req.params.id }, include: { user: true, assignments: true } });
  if (!doctor) throw new ApiError(404, "Doctor not found");
  if (auth.role === "DOCTOR" && auth.doctorId !== doctor.id) throw new ApiError(403, "Doctors can only edit their own profile");
  if (auth.role === "BRANCH_MANAGER" && !doctor.assignments.some((a) => a.isActive && a.branchId === auth.branchId)) {
    throw new ApiError(403, "You can only edit doctors assigned to your branch");
  }

  const body = req.body;
  const userData = {};
  if (body.fullName !== undefined) userData.fullName = body.fullName;
  if (body.phone !== undefined) userData.phone = body.phone;
  if (body.avatar !== undefined) userData.avatar = body.avatar;

  const doctorData = {};
  for (const field of ["qualifications", "experienceYears", "bio", "languages"]) {
    if (body[field] !== undefined) doctorData[field] = body[field];
  }
  if (auth.role !== "DOCTOR") {
    if (body.specializationId !== undefined) {
      const spec = await prisma.specialization.findUnique({ where: { id: body.specializationId } });
      if (!spec || !spec.isActive) throw new ApiError(422, "Specialization not found or inactive");
      doctorData.specializationId = body.specializationId;
    }
    if (body.consultationFee !== undefined) doctorData.consultationFee = body.consultationFee;
  }

  const [user, updated] = await prisma.$transaction([
    Object.keys(userData).length ? prisma.user.update({ where: { id: doctor.userId }, data: userData }) : prisma.user.findUnique({ where: { id: doctor.userId } }),
    prisma.doctor.update({ where: { id: doctor.id }, data: doctorData, include: { user: { select: { id: true, fullName: true, avatar: true } }, specialization: true, assignments: { include: { branch: true } } } }),
  ]);
  await writeAudit({ req, action: "DOCTOR_UPDATED", resourceType: "Doctor", resourceId: doctor.id, branchId: doctor.assignments.find((a) => a.isActive)?.branchId || null, description: `Updated doctor profile ${user.fullName}`, metadata: Object.keys(body) });
  sendSuccess(res, { message: "Doctor profile updated", data: serializeDoctor(updated) });
}));

router.delete("/:id", authenticate, requirePermission("doctors.manage"), asyncHandler(async (req, res) => {
  const doctor = await prisma.doctor.findUnique({ where: { id: req.params.id }, include: { user: true, assignments: true } });
  if (!doctor) throw new ApiError(404, "Doctor not found");
  if (req.auth.role === "BRANCH_MANAGER" && !doctor.assignments.some((a) => a.isActive && a.branchId === req.auth.branchId)) {
    throw new ApiError(403, "You can only deactivate doctors assigned to your branch");
  }
  await prisma.$transaction([
    prisma.doctor.update({ where: { id: doctor.id }, data: { isActive: false } }),
    prisma.doctorBranchAssignment.updateMany({ where: { doctorId: doctor.id }, data: { isActive: false } }),
    prisma.user.update({ where: { id: doctor.userId }, data: { status: "SUSPENDED" } }),
  ]);
  await writeAudit({ req, action: "DOCTOR_DEACTIVATED", resourceType: "Doctor", resourceId: doctor.id, description: `Deactivated doctor ${doctor.user.fullName}` });
  sendSuccess(res, { message: "Doctor deactivated" });
}));

/* --------------------------- Branch assignments --------------------------- */

router.post("/:id/branches", authenticate, requirePermission("doctors.manage"), validate({
  body: z.object({ branchId: z.string().uuid(), consultationFee: z.coerce.number().min(0).max(1000000).optional() }),
}), asyncHandler(async (req, res) => {
  const auth = req.auth;
  if (auth.role === "BRANCH_MANAGER" && req.body.branchId !== auth.branchId) throw new ApiError(403, "You can only assign doctors to your own branch");
  const [doctor, branch] = await Promise.all([
    prisma.doctor.findUnique({ where: { id: req.params.id }, include: { user: true } }),
    prisma.branch.findUnique({ where: { id: req.body.branchId } }),
  ]);
  if (!doctor || !doctor.isActive) throw new ApiError(404, "Doctor not found");
  if (!branch || !branch.isActive) throw new ApiError(422, "Branch not found or inactive");

  const assignment = await prisma.doctorBranchAssignment.upsert({
    where: { doctorId_branchId: { doctorId: doctor.id, branchId: branch.id } },
    update: { isActive: true, ...(req.body.consultationFee !== undefined ? { consultationFee: req.body.consultationFee } : {}) },
    create: { doctorId: doctor.id, branchId: branch.id, consultationFee: req.body.consultationFee ?? doctor.consultationFee, isActive: true },
    include: { branch: true },
  });
  await notify({ userId: doctor.userId, title: "Branch assignment updated", message: `You have been assigned to ${branch.name}.`, type: "SCHEDULE" });
  await writeAudit({ req, action: "DOCTOR_BRANCH_ASSIGNED", resourceType: "Doctor", resourceId: doctor.id, branchId: branch.id, description: `Assigned ${doctor.user.fullName} to ${branch.name}` });
  sendSuccess(res, { status: 201, message: "Doctor assigned to branch", data: { ...assignment, consultationFee: Number(assignment.consultationFee) } });
}));

router.delete("/:id/branches/:branchId", authenticate, requirePermission("doctors.manage"), asyncHandler(async (req, res) => {
  const auth = req.auth;
  if (auth.role === "BRANCH_MANAGER" && req.params.branchId !== auth.branchId) throw new ApiError(403, "You can only manage assignments for your own branch");
  const assignment = await prisma.doctorBranchAssignment.findUnique({
    where: { doctorId_branchId: { doctorId: req.params.id, branchId: req.params.branchId } },
  });
  if (!assignment) throw new ApiError(404, "Branch assignment not found");
  const upcoming = await prisma.appointment.count({
    where: { doctorId: req.params.id, branchId: req.params.branchId, status: { in: ["PENDING", "CONFIRMED", "CHECKED_IN"] }, startsAt: { gte: new Date() } },
  });
  if (upcoming > 0) throw new ApiError(409, `Doctor has ${upcoming} upcoming appointment(s) at this branch. Reschedule or cancel them first.`);
  await prisma.doctorBranchAssignment.update({ where: { id: assignment.id }, data: { isActive: false } });
  await writeAudit({ req, action: "DOCTOR_BRANCH_REMOVED", resourceType: "Doctor", resourceId: req.params.id, branchId: req.params.branchId, description: "Removed doctor from branch" });
  sendSuccess(res, { message: "Doctor removed from branch" });
}));

/* -------------------------------- Schedules ------------------------------- */

async function loadDoctorForScheduleAdmin(req) {
  const doctor = await prisma.doctor.findUnique({
    where: { id: req.params.id },
    include: { user: { select: { fullName: true, id: true } }, assignments: { where: { isActive: true } } },
  });
  if (!doctor) throw new ApiError(404, "Doctor not found");
  if (req.auth.role === "DOCTOR" && req.auth.doctorId !== doctor.id) throw new ApiError(403, "Doctors can only manage their own schedule");
  if (req.auth.role === "BRANCH_MANAGER" && !doctor.assignments.some((a) => a.branchId === req.auth.branchId)) {
    throw new ApiError(403, "You can only manage schedules for doctors in your branch");
  }
  return doctor;
}

router.get("/:id/schedules", authenticate, requireRoles("SUPER_ADMIN", "BRANCH_MANAGER", "RECEPTIONIST", "DOCTOR"), asyncHandler(async (req, res) => {
  const doctor = await loadDoctorForScheduleAdmin(req);
  const where = { doctorId: doctor.id };
  if (req.query.branchId) {
    if (req.auth.role === "BRANCH_MANAGER" || req.auth.role === "RECEPTIONIST") {
      if (String(req.query.branchId) !== req.auth.branchId) throw new ApiError(403, "You can only view schedules for your own branch");
    }
    where.branchId = String(req.query.branchId);
  } else if (["BRANCH_MANAGER", "RECEPTIONIST"].includes(req.auth.role)) {
    where.branchId = req.auth.branchId;
  }
  const schedules = await prisma.doctorSchedule.findMany({ where, include: { branch: { select: { id: true, name: true, code: true, timezone: true } } }, orderBy: [{ dayOfWeek: "asc" }, { startTime: "asc" }] });
  sendSuccess(res, { data: schedules });
}));

const scheduleSchema = z.object({
  branchId: z.string().uuid(),
  dayOfWeek: z.coerce.number().int().min(0).max(6),
  startTime: z.string().regex(timeRe, "startTime must be HH:mm"),
  endTime: z.string().regex(timeRe, "endTime must be HH:mm"),
  slotDuration: z.coerce.number().int().min(5).max(240).optional().default(30),
  breakStart: z.string().regex(timeRe).optional().nullable(),
  breakEnd: z.string().regex(timeRe).optional().nullable(),
  isActive: z.boolean().optional().default(true),
});

function validateScheduleTimes(data) {
  if (timeToMinutes(data.endTime) <= timeToMinutes(data.startTime)) throw new ApiError(422, "endTime must be after startTime");
  if ((data.breakStart && !data.breakEnd) || (!data.breakStart && data.breakEnd)) throw new ApiError(422, "Both breakStart and breakEnd are required together");
  if (data.breakStart && data.breakEnd) {
    if (timeToMinutes(data.breakEnd) <= timeToMinutes(data.breakStart)) throw new ApiError(422, "breakEnd must be after breakStart");
    if (timeToMinutes(data.breakStart) < timeToMinutes(data.startTime) || timeToMinutes(data.breakEnd) > timeToMinutes(data.endTime)) {
      throw new ApiError(422, "Break must fall within the schedule window");
    }
  }
}

async function assertNoScheduleOverlap(doctorId, branchId, dayOfWeek, startTime, endTime, excludeId = null) {
  const existing = await prisma.doctorSchedule.findMany({
    where: { doctorId, branchId, dayOfWeek, isActive: true, ...(excludeId ? { id: { not: excludeId } } : {}) },
  });
  for (const s of existing) {
    if (timeToMinutes(startTime) < timeToMinutes(s.endTime) && timeToMinutes(endTime) > timeToMinutes(s.startTime)) {
      throw new ApiError(409, `Schedule overlaps an existing window (${s.startTime}-${s.endTime})`);
    }
  }
}

router.post("/:id/schedules", authenticate, requireRoles("SUPER_ADMIN", "BRANCH_MANAGER", "DOCTOR"), validate({ body: scheduleSchema }), asyncHandler(async (req, res) => {
  const doctor = await loadDoctorForScheduleAdmin(req);
  const body = req.body;
  if (req.auth.role === "BRANCH_MANAGER" && body.branchId !== req.auth.branchId) throw new ApiError(403, "You can only create schedules for your own branch");
  validateScheduleTimes(body);
  const [assignment, branch] = await Promise.all([
    prisma.doctorBranchAssignment.findUnique({ where: { doctorId_branchId: { doctorId: doctor.id, branchId: body.branchId } } }),
    prisma.branch.findUnique({ where: { id: body.branchId } }),
  ]);
  if (!assignment || !assignment.isActive) throw new ApiError(422, "Doctor is not assigned to this branch");
  if (!branch || !branch.isActive) throw new ApiError(422, "Branch is not active");
  if (timeToMinutes(body.startTime) < timeToMinutes(branch.openTime) || timeToMinutes(body.endTime) > timeToMinutes(branch.closeTime)) {
    throw new ApiError(422, `Schedule must fall within branch opening hours (${branch.openTime}-${branch.closeTime})`);
  }
  await assertNoScheduleOverlap(doctor.id, body.branchId, body.dayOfWeek, body.startTime, body.endTime);
  const schedule = await prisma.doctorSchedule.create({
    data: {
      doctorId: doctor.id,
      branchId: body.branchId,
      dayOfWeek: body.dayOfWeek,
      startTime: body.startTime,
      endTime: body.endTime,
      slotDuration: body.slotDuration,
      breakStart: body.breakStart || null,
      breakEnd: body.breakEnd || null,
      isActive: body.isActive,
    },
    include: { branch: true },
  });
  await writeAudit({ req, action: "SCHEDULE_CREATED", resourceType: "DoctorSchedule", resourceId: schedule.id, branchId: body.branchId, description: `Schedule created for ${doctor.user.fullName} on day ${body.dayOfWeek} ${body.startTime}-${body.endTime}` });
  sendSuccess(res, { status: 201, message: "Schedule created", data: schedule });
}));

const scheduleUpdateSchema = scheduleSchema.partial().omit({ branchId: true });

router.patch("/:id/schedules/:scheduleId", authenticate, requireRoles("SUPER_ADMIN", "BRANCH_MANAGER", "DOCTOR"), validate({ body: scheduleUpdateSchema }), asyncHandler(async (req, res) => {
  const doctor = await loadDoctorForScheduleAdmin(req);
  const existing = await prisma.doctorSchedule.findUnique({ where: { id: req.params.scheduleId } });
  if (!existing || existing.doctorId !== doctor.id) throw new ApiError(404, "Schedule not found");
  if (req.auth.role === "BRANCH_MANAGER" && existing.branchId !== req.auth.branchId) throw new ApiError(403, "You can only manage schedules for your own branch");

  const merged = {
    startTime: req.body.startTime ?? existing.startTime,
    endTime: req.body.endTime ?? existing.endTime,
    breakStart: req.body.breakStart !== undefined ? req.body.breakStart : existing.breakStart,
    breakEnd: req.body.breakEnd !== undefined ? req.body.breakEnd : existing.breakEnd,
    dayOfWeek: req.body.dayOfWeek ?? existing.dayOfWeek,
    slotDuration: req.body.slotDuration ?? existing.slotDuration,
    isActive: req.body.isActive ?? existing.isActive,
  };
  validateScheduleTimes(merged);
  const branch = await prisma.branch.findUnique({ where: { id: existing.branchId } });
  if (timeToMinutes(merged.startTime) < timeToMinutes(branch.openTime) || timeToMinutes(merged.endTime) > timeToMinutes(branch.closeTime)) {
    throw new ApiError(422, `Schedule must fall within branch opening hours (${branch.openTime}-${branch.closeTime})`);
  }
  if (merged.isActive) {
    await assertNoScheduleOverlap(doctor.id, existing.branchId, merged.dayOfWeek, merged.startTime, merged.endTime, existing.id);
  }
  const updated = await prisma.doctorSchedule.update({ where: { id: existing.id }, data: merged, include: { branch: true } });
  await writeAudit({ req, action: "SCHEDULE_UPDATED", resourceType: "DoctorSchedule", resourceId: updated.id, branchId: existing.branchId, description: "Doctor schedule updated" });
  sendSuccess(res, { message: "Schedule updated", data: updated });
}));

router.delete("/:id/schedules/:scheduleId", authenticate, requireRoles("SUPER_ADMIN", "BRANCH_MANAGER", "DOCTOR"), asyncHandler(async (req, res) => {
  const doctor = await loadDoctorForScheduleAdmin(req);
  const existing = await prisma.doctorSchedule.findUnique({ where: { id: req.params.scheduleId } });
  if (!existing || existing.doctorId !== doctor.id) throw new ApiError(404, "Schedule not found");
  if (req.auth.role === "BRANCH_MANAGER" && existing.branchId !== req.auth.branchId) throw new ApiError(403, "You can only manage schedules for your own branch");
  await prisma.doctorSchedule.delete({ where: { id: existing.id } });
  await writeAudit({ req, action: "SCHEDULE_DELETED", resourceType: "DoctorSchedule", resourceId: existing.id, branchId: existing.branchId, description: "Doctor schedule deleted" });
  sendSuccess(res, { message: "Schedule deleted" });
}));

/* --------------------------- Schedule exceptions -------------------------- */

const exceptionSchema = z.object({
  branchId: z.string().uuid(),
  date: z.string().refine(isValidDateStr, "date must be YYYY-MM-DD"),
  isClosed: z.boolean().optional().default(true),
  startTime: z.string().regex(timeRe).optional().nullable(),
  endTime: z.string().regex(timeRe).optional().nullable(),
  note: z.string().trim().max(500).optional().default(""),
});

router.get("/:id/exceptions", authenticate, requireRoles("SUPER_ADMIN", "BRANCH_MANAGER", "RECEPTIONIST", "DOCTOR"), asyncHandler(async (req, res) => {
  const doctor = await loadDoctorForScheduleAdmin(req);
  const where = { doctorId: doctor.id };
  if (req.query.branchId) {
    if (["BRANCH_MANAGER", "RECEPTIONIST"].includes(req.auth.role) && String(req.query.branchId) !== req.auth.branchId) {
      throw new ApiError(403, "You can only view exceptions for your own branch");
    }
    where.branchId = String(req.query.branchId);
  } else if (["BRANCH_MANAGER", "RECEPTIONIST"].includes(req.auth.role)) {
    where.branchId = req.auth.branchId;
  }
  const exceptions = await prisma.scheduleException.findMany({
    where,
    include: { branch: { select: { id: true, name: true, code: true } } },
    orderBy: { date: "asc" },
  });
  sendSuccess(res, { data: exceptions });
}));

router.post("/:id/exceptions", authenticate, requireRoles("SUPER_ADMIN", "BRANCH_MANAGER", "DOCTOR"), validate({ body: exceptionSchema }), asyncHandler(async (req, res) => {
  const doctor = await loadDoctorForScheduleAdmin(req);
  const body = req.body;
  if (req.auth.role === "BRANCH_MANAGER" && body.branchId !== req.auth.branchId) throw new ApiError(403, "You can only manage exceptions for your own branch");
  const assignment = await prisma.doctorBranchAssignment.findUnique({ where: { doctorId_branchId: { doctorId: doctor.id, branchId: body.branchId } } });
  if (!assignment || !assignment.isActive) throw new ApiError(422, "Doctor is not assigned to this branch");
  if (!body.isClosed) {
    if (!body.startTime || !body.endTime) throw new ApiError(422, "startTime and endTime are required when the day is not fully closed");
    if (timeToMinutes(body.endTime) <= timeToMinutes(body.startTime)) throw new ApiError(422, "endTime must be after startTime");
  }
  const existing = await prisma.scheduleException.findFirst({
    where: { doctorId: doctor.id, branchId: body.branchId, date: dateStrToUtcDate(body.date) },
  });
  if (existing) throw new ApiError(409, "An exception already exists for this doctor, branch and date");
  const created = await prisma.scheduleException.create({
    data: {
      doctorId: doctor.id,
      branchId: body.branchId,
      date: dateStrToUtcDate(body.date),
      isClosed: body.isClosed,
      startTime: body.isClosed ? null : body.startTime,
      endTime: body.isClosed ? null : body.endTime,
      note: body.note,
    },
    include: { branch: true },
  });
  await writeAudit({ req, action: "SCHEDULE_EXCEPTION_CREATED", resourceType: "ScheduleException", resourceId: created.id, branchId: body.branchId, description: `Schedule exception for ${doctor.user.fullName} on ${body.date}` });
  sendSuccess(res, { status: 201, message: "Schedule exception created", data: created });
}));

router.delete("/:id/exceptions/:exceptionId", authenticate, requireRoles("SUPER_ADMIN", "BRANCH_MANAGER", "DOCTOR"), asyncHandler(async (req, res) => {
  const doctor = await loadDoctorForScheduleAdmin(req);
  const existing = await prisma.scheduleException.findUnique({ where: { id: req.params.exceptionId } });
  if (!existing || existing.doctorId !== doctor.id) throw new ApiError(404, "Schedule exception not found");
  if (req.auth.role === "BRANCH_MANAGER" && existing.branchId !== req.auth.branchId) throw new ApiError(403, "You can only manage exceptions for your own branch");
  await prisma.scheduleException.delete({ where: { id: existing.id } });
  await writeAudit({ req, action: "SCHEDULE_EXCEPTION_DELETED", resourceType: "ScheduleException", resourceId: existing.id, branchId: existing.branchId, description: "Schedule exception deleted" });
  sendSuccess(res, { message: "Schedule exception deleted" });
}));

/* --------------------------------- Leaves --------------------------------- */

const leaveSchema = z.object({
  startDate: z.string().refine(isValidDateStr, "startDate must be YYYY-MM-DD"),
  endDate: z.string().refine(isValidDateStr, "endDate must be YYYY-MM-DD"),
  reason: z.string().trim().min(3, "Reason is required").max(500),
  branchId: z.string().uuid().optional().nullable(),
});

router.get("/:id/leaves", authenticate, requireRoles("SUPER_ADMIN", "BRANCH_MANAGER", "RECEPTIONIST", "DOCTOR"), asyncHandler(async (req, res) => {
  const doctor = await loadDoctorForScheduleAdmin(req);
  if (req.auth.role === "DOCTOR" && req.auth.doctorId !== doctor.id) throw new ApiError(403, "Doctors can only view their own leave requests");
  const leaves = await prisma.doctorLeave.findMany({
    where: { doctorId: doctor.id },
    include: { branch: { select: { id: true, name: true } }, requestedBy: { select: { id: true, fullName: true } }, reviewedBy: { select: { id: true, fullName: true } } },
    orderBy: { createdAt: "desc" },
  });
  sendSuccess(res, { data: leaves });
}));

router.post("/:id/leaves", authenticate, requireRoles("SUPER_ADMIN", "BRANCH_MANAGER", "DOCTOR"), validate({ body: leaveSchema }), asyncHandler(async (req, res) => {
  const doctor = await loadDoctorForScheduleAdmin(req);
  const body = req.body;
  if (body.endDate < body.startDate) throw new ApiError(422, "endDate must be on or after startDate");
  let branchId = body.branchId || null;
  if (req.auth.role === "BRANCH_MANAGER") {
    if (!req.auth.branchId) throw new ApiError(403, "Your account is not assigned to a branch");
    if (branchId && branchId !== req.auth.branchId) throw new ApiError(403, "You can only manage leaves for your own branch");
    if (!doctor.assignments.some((a) => a.branchId === req.auth.branchId)) throw new ApiError(403, "Doctor is not assigned to your branch");
    branchId = req.auth.branchId;
  }
  if (req.auth.role === "DOCTOR" && branchId) {
    const assignment = doctor.assignments.find((a) => a.branchId === branchId);
    if (!assignment) throw new ApiError(422, "Doctor is not assigned to this branch");
  }
  const created = await prisma.doctorLeave.create({
    data: {
      doctorId: doctor.id,
      branchId,
      startDate: dateStrToUtcDate(body.startDate),
      endDate: dateStrToUtcDate(body.endDate),
      reason: body.reason,
      status: "PENDING",
      requestedById: req.auth.id,
    },
    include: { branch: { select: { id: true, name: true } } },
  });
  await writeAudit({ req, action: "LEAVE_REQUESTED", resourceType: "DoctorLeave", resourceId: created.id, branchId, description: `Leave requested for ${doctor.user.fullName}: ${body.startDate} to ${body.endDate}` });
  sendSuccess(res, { status: 201, message: "Leave request submitted", data: created });
}));

export default router;
