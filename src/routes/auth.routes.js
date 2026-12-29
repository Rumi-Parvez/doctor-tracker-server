import { Router } from "express";
import { z } from "zod";
import { prisma } from "../config/prisma.js";
import { authenticate, optionalAuth } from "../middlewares/auth.js";
import { authLimiter } from "../middlewares/rate-limit.middleware.js";
import { validate } from "../middlewares/validate.js";
import { ApiError, asyncHandler, sendSuccess } from "../utils/api-response.js";
import { hashPassword, verifyPassword, signAccessToken, signSocketToken, setAuthCookie, clearAuthCookie, makeReference } from "../utils/auth.js";
import { publicUser } from "../utils/serializers.js";
import { permissionsFor } from "../config/permissions.js";
import { writeAudit } from "../services/audit.service.js";
import { notify } from "../services/notification.service.js";
import { env } from "../config/env.js";

const router = Router();

const ME_INCLUDE = {
  branch: true,
  patient: { include: { branch: true } },
  doctor: {
    include: {
      specialization: true,
      assignments: { include: { branch: true } },
    },
  },
};

function meResponse(user) {
  return {
    ...publicUser(user),
    permissions: permissionsFor(user.role),
    patient: user.patient
      ? { ...user.patient }
      : undefined,
    doctor: user.doctor
      ? {
          ...user.doctor,
          consultationFee: Number(user.doctor.consultationFee),
          assignments: user.doctor.assignments?.map((a) => ({
            ...a,
            consultationFee: a.consultationFee === null ? null : Number(a.consultationFee),
          })),
        }
      : undefined,
  };
}

const registerSchema = z.object({
  fullName: z.string().trim().min(2, "Full name is required").max(120),
  email: z.string().trim().toLowerCase().email("Enter a valid email address"),
  password: z.string().min(8, "Password must be at least 8 characters").max(72),
  phone: z.string().trim().max(30).optional().default(""),
});

router.get("/config", (_req, res) => {
  sendSuccess(res, {
    data: {
      registration: { enabled: true, roles: ["PATIENT"] },
      holdTtlMinutes: env.HOLD_TTL_MINUTES || 5,
    },
  });
});

// Public registration is strictly PATIENT-only. Staff roles are provisioned by administrators.
router.post("/register", authLimiter, validate({ body: registerSchema }), asyncHandler(async (req, res) => {
  const { fullName, email, password, phone } = req.body;
  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) throw new ApiError(409, "An account with this email already exists", [{ field: "email", message: "Already registered" }]);

  const passwordHash = await hashPassword(password);
  const user = await prisma.$transaction(async (tx) => {
    const created = await tx.user.create({
      data: {
        email,
        passwordHash,
        fullName,
        phone,
        role: "PATIENT",
        status: "ACTIVE",
        patient: { create: { patientCode: makeReference("PAT") } },
      },
      include: ME_INCLUDE,
    });
    return created;
  });

  const token = signAccessToken(user);
  setAuthCookie(res, token);
  await notify({
    userId: user.id,
    title: "Welcome to CarePoint",
    message: "Your patient account is ready. You can now book appointments, view invoices, and access lab reports.",
    type: "WELCOME",
  });
  await writeAudit({
    req: { auth: { id: user.id, role: user.role }, id: req.id, ip: req.ip },
    action: "PATIENT_REGISTERED",
    resourceType: "User",
    resourceId: user.id,
    description: `Patient account registered: ${email}`,
  });

  sendSuccess(res, { status: 201, message: "Registration successful", data: { user: meResponse(user), token } });
}));

const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email("Enter a valid email address"),
  password: z.string().min(1, "Password is required"),
});

router.post("/login", authLimiter, validate({ body: loginSchema }), asyncHandler(async (req, res) => {
  const { email, password } = req.body;
  const user = await prisma.user.findUnique({ where: { email }, include: ME_INCLUDE });
  if (!user) throw new ApiError(401, "Invalid email or password");
  const ok = await verifyPassword(password, user.passwordHash);
  if (!ok) throw new ApiError(401, "Invalid email or password");
  if (user.status !== "ACTIVE") throw new ApiError(403, "Your account is not active. Please contact an administrator.");

  await prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
  const token = signAccessToken(user);
  setAuthCookie(res, token);
  await writeAudit({
    req: { auth: { id: user.id, role: user.role }, id: req.id, ip: req.ip },
    action: "USER_LOGIN",
    resourceType: "User",
    resourceId: user.id,
    branchId: user.branchId,
    description: `${user.role} signed in`,
  });

  sendSuccess(res, { message: "Login successful", data: { user: meResponse(user), token } });
}));

router.post("/logout", (_req, res) => {
  clearAuthCookie(res);
  sendSuccess(res, { message: "Logged out successfully", data: null });
});

router.get("/me", authenticate, asyncHandler(async (req, res) => {
  const user = await prisma.user.findUnique({ where: { id: req.auth.id }, include: ME_INCLUDE });
  sendSuccess(res, { data: meResponse(user) });
}));

// Non-throwing session probe for browser mount checks (avoids 401 console noise when logged out)
router.get("/session", optionalAuth, asyncHandler(async (req, res) => {
  if (!req.auth) {
    return sendSuccess(res, { data: { user: null } });
  }
  const user = await prisma.user.findUnique({ where: { id: req.auth.id }, include: ME_INCLUDE });
  return sendSuccess(res, { data: { user: user ? meResponse(user) : null } });
}));

const updateMeSchema = z.object({
  fullName: z.string().trim().min(2).max(120).optional(),
  phone: z.string().trim().max(30).optional(),
  avatar: z.string().trim().max(500).optional(),
});

router.patch("/me", authenticate, validate({ body: updateMeSchema }), asyncHandler(async (req, res) => {
  await prisma.user.update({ where: { id: req.auth.id }, data: req.body });
  const user = await prisma.user.findUnique({ where: { id: req.auth.id }, include: ME_INCLUDE });
  sendSuccess(res, { message: "Profile updated", data: meResponse(user) });
}));

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1),
  newPassword: z.string().min(8, "New password must be at least 8 characters").max(72),
});

router.post("/change-password", authenticate, validate({ body: changePasswordSchema }), asyncHandler(async (req, res) => {
  const user = await prisma.user.findUnique({ where: { id: req.auth.id } });
  const ok = await verifyPassword(req.body.currentPassword, user.passwordHash);
  if (!ok) throw new ApiError(400, "Current password is incorrect");
  const passwordHash = await hashPassword(req.body.newPassword);
  await prisma.user.update({ where: { id: user.id }, data: { passwordHash } });
  await writeAudit({ req, action: "PASSWORD_CHANGED", resourceType: "User", resourceId: user.id, description: "User changed password" });
  sendSuccess(res, { message: "Password changed successfully" });
}));

router.get("/socket-token", authenticate, asyncHandler(async (req, res) => {
  sendSuccess(res, { data: { token: signSocketToken(req.user), expiresIn: 900 } });
}));

export default router;
