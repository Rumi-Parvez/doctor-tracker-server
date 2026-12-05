import { Router } from "express";
import { z } from "zod";
import mongoose from "mongoose";
import { requireAuth } from "../../auth/authMiddleware.js";
import { requireRole } from "../../auth/roleMiddleware.js";
import { validate } from "../../middlewares/validate.middleware.js";
import { User } from "../../models/user.model.js";
import { Follow } from "../../models/follow.model.js";
import { ApiError, sendSuccess } from "../../utils/api-response.js";
import { asyncHandler } from "../../utils/async-handler.js";
import { buildMeta, buildSort, escapeRegex, getPagination } from "../../utils/pagination.js";
import { serializeUser } from "../../services/user.service.js";
import { logActivity } from "../../services/activity.service.js";
import { ACCOUNT_STATUSES } from "../../utils/constants.js";
import { revokeAuthSessions, updateAuthRole } from "../../auth/authService.js";

const statusSchema = z.object({ status: z.enum(ACCOUNT_STATUSES) });
const roleSchema = z.object({ role: z.enum(["doctor", "patient"]) });

async function findUserOrThrow(id) {
  if (!mongoose.isValidObjectId(id)) throw new ApiError(400, "Invalid user id");
  const user = await User.findOne({ _id: id, isDeleted: false });
  if (!user) throw new ApiError(404, "User not found");
  return user;
}

export const listUsers = asyncHandler(async (req, res) => {
  const { page, limit, skip } = getPagination(req.query);
  const filter = { isDeleted: false };
  if (req.query.role) filter.role = req.query.role;
  if (req.query.status) filter.status = req.query.status;
  if (req.query.search) {
    const rx = new RegExp(escapeRegex(req.query.search), "i");
    filter.$or = [{ fullName: rx }, { email: rx }, { phone: rx }];
  }

  const [users, total] = await Promise.all([
    User.find(filter)
      .sort(buildSort(req.query, ["fullName", "createdAt", "lastLoginAt"], "-createdAt"))
      .skip(skip)
      .limit(limit)
      .lean(),
    User.countDocuments(filter),
  ]);

  return sendSuccess(res, {
    message: "Users fetched successfully",
    data: users.map(serializeUser),
    meta: buildMeta({ page, limit, total }),
  });
});

export const getUser = asyncHandler(async (req, res) => {
  const user = await findUserOrThrow(req.params.id);
  if (req.user.role !== "admin" && String(req.user._id) !== String(user._id)) {
    throw new ApiError(403, "You can only view your own account");
  }
  return sendSuccess(res, { message: "User fetched successfully", data: user.toJSON() });
});

export const updateUserStatus = asyncHandler(async (req, res) => {
  const user = await findUserOrThrow(req.params.id);
  const { status } = req.body;

  if (String(user._id) === String(req.user._id)) {
    throw new ApiError(400, "You cannot change your own account status");
  }
  if (user.role === "admin") {
    throw new ApiError(403, "Administrator accounts cannot be suspended from this screen");
  }

  const previous = user.status;
  user.status = status;
  await user.save();
  if (status !== "active") {
    await revokeAuthSessions(user.authId);
  }

  await logActivity({
    actor: req.user,
    action: status === "suspended" ? "ACCOUNT_SUSPENDED" : "ACCOUNT_STATUS_UPDATED",
    targetType: "user",
    targetId: user._id,
    description: `Changed account status for ${user.fullName} from ${previous} to ${status}`,
  });

  return sendSuccess(res, { message: `Account status updated to ${status}`, data: user.toJSON() });
});

export const updateUserRole = asyncHandler(async (req, res) => {
  const user = await findUserOrThrow(req.params.id);
  const { role } = req.body;

  if (String(user._id) === String(req.user._id)) {
    throw new ApiError(400, "You cannot change your own role");
  }
  if (user.role === "admin") {
    throw new ApiError(403, "Administrator roles cannot be changed from this screen");
  }
  if (user.role === role) {
    return sendSuccess(res, { message: "Role is already up to date", data: user.toJSON() });
  }

  const previous = user.role;
  user.role = role;
  if (role === "doctor" && !user.doctorProfile) {
    user.doctorProfile = {
      specialization: "General Medicine",
      hospital: "",
      qualification: "",
      experienceYears: 0,
      bio: "",
    };
    user.patientProfile = undefined;
  }
  if (role === "patient" && !user.patientProfile) {
    user.patientProfile = { assignedDoctorIds: [], careStatus: "active", gender: "" };
    user.doctorProfile = undefined;
    await Follow.deleteMany({ doctorId: user._id });
  }
  await user.save();
  await updateAuthRole(user.email, role);

  await logActivity({
    actor: req.user,
    action: "USER_ROLE_UPDATED",
    targetType: "user",
    targetId: user._id,
    description: `Changed role for ${user.fullName} from ${previous} to ${role}`,
  });

  return sendSuccess(res, { message: `Role updated to ${role}`, data: user.toJSON() });
});

const router = Router();
router.use(requireAuth, requireRole("admin"));
router.get("/", listUsers);
router.get("/:id", getUser);
router.patch("/:id/status", validate(statusSchema), updateUserStatus);
router.patch("/:id/role", validate(roleSchema), updateUserRole);

export default router;
