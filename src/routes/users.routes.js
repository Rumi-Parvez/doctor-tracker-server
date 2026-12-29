import { Router } from "express";
import { z } from "zod";
import { prisma } from "../config/prisma.js";
import { authenticate, requireRoles } from "../middlewares/auth.js";
import { validate, parsePagination, buildMeta } from "../middlewares/validate.js";
import { ApiError, asyncHandler, sendSuccess } from "../utils/api-response.js";
import { hashPassword } from "../utils/auth.js";
import { publicUser } from "../utils/serializers.js";
import { writeAudit } from "../services/audit.service.js";
import { notify } from "../services/notification.service.js";

const router = Router();

const STAFF_ROLES = ["BRANCH_MANAGER", "RECEPTIONIST", "LAB_TECHNICIAN", "LAB_REVIEWER", "ACCOUNTANT"];
const MANAGER_MANAGEABLE = ["RECEPTIONIST", "LAB_TECHNICIAN", "LAB_REVIEWER", "ACCOUNTANT"];

router.use(authenticate, requireRoles("SUPER_ADMIN", "BRANCH_MANAGER"));

router.get("/", asyncHandler(async (req, res) => {
  const { page, limit, skip } = parsePagination(req.query);
  const where = { role: { in: STAFF_ROLES } };
  if (req.auth.role === "BRANCH_MANAGER") {
    if (!req.auth.branchId) throw new ApiError(403, "Your account is not assigned to a branch");
    where.branchId = req.auth.branchId;
    where.role = { in: MANAGER_MANAGEABLE };
  } else if (req.query.branchId) {
    where.branchId = String(req.query.branchId);
  }
  if (req.query.role && STAFF_ROLES.includes(String(req.query.role))) where.role = String(req.query.role);
  if (req.query.status) where.status = String(req.query.status);
  if (req.query.search) {
    const q = String(req.query.search).trim();
    where.OR = [{ fullName: { contains: q, mode: "insensitive" } }, { email: { contains: q, mode: "insensitive" } }, { phone: { contains: q, mode: "insensitive" } }];
  }

  const [items, total] = await Promise.all([
    prisma.user.findMany({
      where,
      include: { branch: { select: { id: true, name: true, code: true } } },
      orderBy: { createdAt: "desc" },
      skip,
      take: limit,
    }),
    prisma.user.count({ where }),
  ]);
  sendSuccess(res, { data: items.map(publicUser), meta: buildMeta({ page, limit, total }) });
}));

const createStaffSchema = z.object({
  fullName: z.string().trim().min(2).max(120),
  email: z.string().trim().toLowerCase().email("Enter a valid email address"),
  password: z.string().min(8, "Password must be at least 8 characters").max(72),
  phone: z.string().trim().max(30).optional().default(""),
  role: z.enum(STAFF_ROLES),
  branchId: z.string().uuid().optional().nullable(),
});

router.post("/", validate({ body: createStaffSchema }), asyncHandler(async (req, res) => {
  const auth = req.auth;
  let { role, branchId } = req.body;

  if (auth.role === "BRANCH_MANAGER") {
    if (!MANAGER_MANAGEABLE.includes(role)) throw new ApiError(403, "Branch managers can only create branch staff accounts");
    if (!auth.branchId) throw new ApiError(403, "Your account is not assigned to a branch");
    branchId = auth.branchId;
  } else {
    if (role === "BRANCH_MANAGER" && !branchId) throw new ApiError(422, "Branch managers must be assigned to a branch");
  }

  if (branchId) {
    const branch = await prisma.branch.findUnique({ where: { id: branchId } });
    if (!branch) throw new ApiError(422, "Branch not found");
    if (role !== "SUPER_ADMIN" && !branch.isActive) throw new ApiError(422, "Branch is inactive");
  } else if (role !== "SUPER_ADMIN") {
    throw new ApiError(422, "branchId is required for branch staff");
  }

  const existing = await prisma.user.findUnique({ where: { email: req.body.email } });
  if (existing) throw new ApiError(409, "An account with this email already exists");

  const passwordHash = await hashPassword(req.body.password);
  const created = await prisma.user.create({
    data: {
      email: req.body.email,
      passwordHash,
      fullName: req.body.fullName,
      phone: req.body.phone,
      role,
      branchId: branchId || null,
    },
    include: { branch: true },
  });

  await notify({ userId: created.id, title: "Welcome to CareGuid", message: `Your ${role.toLowerCase().replaceAll("_", " ")} account has been created.`, type: "WELCOME" });
  await writeAudit({
    req,
    action: "STAFF_CREATED",
    resourceType: "User",
    resourceId: created.id,
    branchId: created.branchId,
    description: `Created ${role} account for ${created.email}`,
  });
  sendSuccess(res, { status: 201, message: "Staff account created", data: publicUser(created) });
}));

const updateStaffSchema = z.object({
  fullName: z.string().trim().min(2).max(120).optional(),
  phone: z.string().trim().max(30).optional(),
  avatar: z.string().trim().max(500).optional(),
  role: z.enum(STAFF_ROLES).optional(),
  branchId: z.string().uuid().nullable().optional(),
});

async function loadManageableTarget(req) {
  const target = await prisma.user.findUnique({ where: { id: req.params.id }, include: { branch: true } });
  if (!target) throw new ApiError(404, "User not found");
  if (target.role === "PATIENT" || target.role === "DOCTOR") {
    throw new ApiError(403, "Patient and doctor accounts are managed from their dedicated modules");
  }
  if (req.auth.role === "BRANCH_MANAGER") {
    if (!req.auth.branchId || target.branchId !== req.auth.branchId || !MANAGER_MANAGEABLE.includes(target.role)) {
      throw new ApiError(403, "You can only manage branch staff in your own branch");
    }
  }
  return target;
}

router.patch("/:id", validate({ body: updateStaffSchema }), asyncHandler(async (req, res) => {
  const auth = req.auth;
  const target = await loadManageableTarget(req);
  const data = {};
  if (req.body.fullName !== undefined) data.fullName = req.body.fullName;
  if (req.body.phone !== undefined) data.phone = req.body.phone;
  if (req.body.avatar !== undefined) data.avatar = req.body.avatar;

  if (req.body.role !== undefined || req.body.branchId !== undefined) {
    if (auth.role !== "SUPER_ADMIN") throw new ApiError(403, "Only super admins can change staff roles or branch assignment");
    if (req.body.role !== undefined) {
      if (req.body.role === "BRANCH_MANAGER" && target.role !== "BRANCH_MANAGER") {
        const branchId = req.body.branchId ?? target.branchId;
        if (!branchId) throw new ApiError(422, "Branch managers must be assigned to a branch");
      }
      data.role = req.body.role;
    }
    if (req.body.branchId !== undefined) {
      if (req.body.branchId) {
        const branch = await prisma.branch.findUnique({ where: { id: req.body.branchId } });
        if (!branch) throw new ApiError(422, "Branch not found");
      }
      data.branchId = req.body.branchId;
    }
    const nextRole = data.role ?? target.role;
    const nextBranch = data.branchId !== undefined ? data.branchId : target.branchId;
    if (nextRole === "BRANCH_MANAGER" && !nextBranch) throw new ApiError(422, "Branch managers must be assigned to a branch");
  }

  const updated = await prisma.user.update({ where: { id: target.id }, data, include: { branch: true } });
  await writeAudit({ req, action: "STAFF_UPDATED", resourceType: "User", resourceId: target.id, branchId: updated.branchId, description: `Updated staff account ${target.email}`, metadata: data });
  sendSuccess(res, { message: "Staff account updated", data: publicUser(updated) });
}));

router.patch("/:id/status", validate({ body: z.object({ status: z.enum(["ACTIVE", "SUSPENDED"]) }) }), asyncHandler(async (req, res) => {
  const target = await loadManageableTarget(req);
  if (target.id === req.auth.id) throw new ApiError(400, "You cannot change your own account status");
  const updated = await prisma.user.update({ where: { id: target.id }, data: { status: req.body.status }, include: { branch: true } });
  await writeAudit({ req, action: "STAFF_STATUS_CHANGED", resourceType: "User", resourceId: target.id, branchId: target.branchId, description: `Set ${target.email} status to ${req.body.status}` });
  sendSuccess(res, { message: "Account status updated", data: publicUser(updated) });
}));

export default router;
