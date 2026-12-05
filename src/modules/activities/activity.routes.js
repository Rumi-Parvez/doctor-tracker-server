import { Router } from "express";
import { requireAuth } from "../../auth/authMiddleware.js";
import { requireRole } from "../../auth/roleMiddleware.js";
import { Activity } from "../../models/activity.model.js";
import { asyncHandler } from "../../utils/async-handler.js";
import { sendSuccess } from "../../utils/api-response.js";
import { buildMeta, getPagination, parseDateRange } from "../../utils/pagination.js";
import { escapeRegex } from "../../utils/pagination.js";

export const listActivities = asyncHandler(async (req, res) => {
  const { page, limit, skip } = getPagination(req.query);
  const filter = {};
  if (req.query.actorRole) filter.actorRole = req.query.actorRole;
  if (req.query.action) filter.action = req.query.action;
  if (req.query.targetType) filter.targetType = req.query.targetType;
  if (req.query.search) filter.description = new RegExp(escapeRegex(req.query.search), "i");
  if (req.query.range) {
    const { start, end } = parseDateRange(req.query);
    filter.createdAt = { $gte: start, $lte: end };
  }

  const [activities, total] = await Promise.all([
    Activity.find(filter)
      .populate("actorId", "fullName email role avatar")
      .sort("-createdAt")
      .skip(skip)
      .limit(limit)
      .lean(),
    Activity.countDocuments(filter),
  ]);

  return sendSuccess(res, {
    message: "Activities fetched successfully",
    data: activities,
    meta: buildMeta({ page, limit, total }),
  });
});

export const getMyActivities = asyncHandler(async (req, res) => {
  const { page, limit, skip } = getPagination(req.query);
  const filter = { actorId: req.user._id };
  const [activities, total] = await Promise.all([
    Activity.find(filter).sort("-createdAt").skip(skip).limit(limit).lean(),
    Activity.countDocuments(filter),
  ]);
  return sendSuccess(res, {
    message: "Your activities fetched successfully",
    data: activities,
    meta: buildMeta({ page, limit, total }),
  });
});

const router = Router();
router.use(requireAuth);
router.get("/me", getMyActivities);
router.get("/", requireRole("admin"), listActivities);

export default router;
