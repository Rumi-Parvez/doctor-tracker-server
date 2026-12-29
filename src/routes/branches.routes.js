import { Router } from "express";
import { z } from "zod";
import { prisma } from "../config/prisma.js";
import { authenticate, requireRoles } from "../middlewares/auth.js";
import { validate } from "../middlewares/validate.js";
import { ApiError, asyncHandler, sendSuccess } from "../utils/api-response.js";
import { writeAudit } from "../services/audit.service.js";

const router = Router();

const timeRe = /^([01]\d|2[0-3]):[0-5]\d$/;

router.get("/", asyncHandler(async (_req, res) => {
  const branches = await prisma.branch.findMany({
    where: { isActive: true },
    include: { organization: { select: { id: true, name: true, currency: true, timezone: true } } },
    orderBy: { name: "asc" },
  });
  sendSuccess(res, { data: branches });
}));

router.get("/admin", authenticate, requireRoles("SUPER_ADMIN"), asyncHandler(async (_req, res) => {
  const branches = await prisma.branch.findMany({
    include: {
      _count: { select: { staff: true, appointments: true, doctorAssignments: true, invoices: true } },
    },
    orderBy: { name: "asc" },
  });
  sendSuccess(res, { data: branches });
}));

const createBranchSchema = z.object({
  name: z.string().trim().min(2).max(120),
  code: z.string().trim().min(2).max(20).transform((v) => v.toUpperCase()),
  address: z.string().trim().min(3).max(300),
  city: z.string().trim().min(2).max(100),
  phone: z.string().trim().max(30).optional().default(""),
  email: z.string().trim().toLowerCase().email().optional().or(z.literal("")).default(""),
  openTime: z.string().regex(timeRe).optional().default("08:00"),
  closeTime: z.string().regex(timeRe).optional().default("22:00"),
  timezone: z.string().trim().min(2).max(60).optional(),
});

router.post("/", authenticate, requireRoles("SUPER_ADMIN"), validate({ body: createBranchSchema }), asyncHandler(async (req, res) => {
  const org = await prisma.organization.findFirst();
  if (!org) throw new ApiError(409, "Organization is not configured. Run the seed script first.");
  const branch = await prisma.branch.create({
    data: { ...req.body, organizationId: org.id, timezone: req.body.timezone || org.timezone || "Asia/Dhaka" },
  });
  await writeAudit({ req, action: "BRANCH_CREATED", resourceType: "Branch", resourceId: branch.id, branchId: branch.id, description: `Created branch ${branch.name} (${branch.code})` });
  sendSuccess(res, { status: 201, message: "Branch created", data: branch });
}));

const updateBranchSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  address: z.string().trim().min(3).max(300).optional(),
  city: z.string().trim().min(2).max(100).optional(),
  phone: z.string().trim().max(30).optional(),
  email: z.string().trim().toLowerCase().email().optional().or(z.literal("")),
  openTime: z.string().regex(timeRe).optional(),
  closeTime: z.string().regex(timeRe).optional(),
  timezone: z.string().trim().min(2).max(60).optional(),
  isActive: z.boolean().optional(),
});

router.patch("/:id", authenticate, requireRoles("SUPER_ADMIN", "BRANCH_MANAGER"), validate({ body: updateBranchSchema }), asyncHandler(async (req, res) => {
  const branch = await prisma.branch.findUnique({ where: { id: req.params.id } });
  if (!branch) throw new ApiError(404, "Branch not found");
  if (req.auth.role === "BRANCH_MANAGER") {
    if (req.auth.branchId !== branch.id) throw new ApiError(403, "You can only update your own branch");
    if (req.body.isActive !== undefined || req.body.name !== undefined || req.body.timezone !== undefined) {
      throw new ApiError(403, "Branch managers can update address, contact details and opening hours only");
    }
  }
  const updated = await prisma.branch.update({ where: { id: branch.id }, data: req.body });
  await writeAudit({ req, action: "BRANCH_UPDATED", resourceType: "Branch", resourceId: branch.id, branchId: branch.id, description: `Updated branch ${branch.name}`, metadata: req.body });
  sendSuccess(res, { message: "Branch updated", data: updated });
}));

export default router;
