import { Router } from "express";
import { prisma } from "../config/prisma.js";
import { authenticate, requirePermission } from "../middlewares/auth.js";
import { parsePagination, buildMeta, parseDateRangeFilter } from "../middlewares/validate.js";
import { ApiError, asyncHandler, sendSuccess } from "../utils/api-response.js";

const router = Router();

router.get("/audit-logs", authenticate, requirePermission("audit.read"), asyncHandler(async (req, res) => {
  const auth = req.auth;
  const { page, limit, skip } = parsePagination(req.query);
  const where = {};

  if (auth.role === "SUPER_ADMIN") {
    if (req.query.branchId) where.branchId = String(req.query.branchId);
  } else {
    if (!auth.branchId) throw new ApiError(403, "Your account is not assigned to a branch");
    if (req.query.branchId && String(req.query.branchId) !== auth.branchId) throw new ApiError(403, "You can only access audit logs for your branch");
    where.branchId = auth.branchId;
  }
  if (req.query.actorId) where.actorId = String(req.query.actorId);
  if (req.query.resourceType) where.resourceType = String(req.query.resourceType);
  if (req.query.action) where.action = { contains: String(req.query.action), mode: "insensitive" };
  if (req.query.requestId) where.requestId = String(req.query.requestId);
  if (req.query.search) {
    const q = String(req.query.search).trim();
    where.OR = [
      { description: { contains: q, mode: "insensitive" } },
      { action: { contains: q, mode: "insensitive" } },
      { resourceId: { contains: q, mode: "insensitive" } },
    ];
  }
  const createdAt = parseDateRangeFilter({ startDate: req.query.startDate, endDate: req.query.endDate });
  if (createdAt) where.createdAt = createdAt;

  const [items, total] = await Promise.all([
    prisma.auditLog.findMany({
      where,
      include: {
        actor: { select: { id: true, fullName: true, email: true, role: true } },
        branch: { select: { id: true, name: true, code: true } },
      },
      orderBy: { createdAt: "desc" },
      skip,
      take: limit,
    }),
    prisma.auditLog.count({ where }),
  ]);
  sendSuccess(res, { data: items, meta: buildMeta({ page, limit, total }) });
}));

export default router;
