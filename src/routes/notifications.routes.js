import { Router } from "express";
import { prisma } from "../config/prisma.js";
import { authenticate } from "../middlewares/auth.js";
import { parsePagination, buildMeta } from "../middlewares/validate.js";
import { ApiError, asyncHandler, sendSuccess } from "../utils/api-response.js";

const router = Router();
router.use(authenticate);

router.get("/", asyncHandler(async (req, res) => {
  const { page, limit, skip } = parsePagination(req.query);
  const where = { userId: req.auth.id };
  if (req.query.unread === "true") where.readAt = null;
  const [items, total, unreadCount] = await Promise.all([
    prisma.notification.findMany({
      where,
      include: { deliveries: true },
      orderBy: { createdAt: "desc" },
      skip,
      take: limit,
    }),
    prisma.notification.count({ where }),
    prisma.notification.count({ where: { userId: req.auth.id, readAt: null } }),
  ]);
  sendSuccess(res, { data: items, meta: { ...buildMeta({ page, limit, total }), unreadCount } });
}));

router.patch("/:id/read", asyncHandler(async (req, res) => {
  const notification = await prisma.notification.findUnique({ where: { id: req.params.id } });
  if (!notification) throw new ApiError(404, "Notification not found");
  if (notification.userId !== req.auth.id) throw new ApiError(403, "You cannot modify this notification");
  const updated = await prisma.notification.update({ where: { id: notification.id }, data: { readAt: notification.readAt || new Date() } });
  sendSuccess(res, { message: "Notification marked as read", data: updated });
}));

router.post("/read-all", asyncHandler(async (req, res) => {
  const result = await prisma.notification.updateMany({ where: { userId: req.auth.id, readAt: null }, data: { readAt: new Date() } });
  sendSuccess(res, { message: "All notifications marked as read", data: { updated: result.count } });
}));

export default router;
