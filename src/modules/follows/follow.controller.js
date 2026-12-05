import mongoose from "mongoose";
import { Follow } from "../../models/follow.model.js";
import { User } from "../../models/user.model.js";
import { Article } from "../../models/article.model.js";
import { ApiError, sendSuccess } from "../../utils/api-response.js";
import { asyncHandler } from "../../utils/async-handler.js";
import { buildMeta, getPagination } from "../../utils/pagination.js";
import { logActivity } from "../../services/activity.service.js";

async function activeDoctorOrThrow(id) {
  if (!mongoose.isValidObjectId(id)) throw new ApiError(400, "Invalid doctor id");
  const doctor = await User.findOne({ _id: id, role: "doctor", isDeleted: false });
  if (!doctor) throw new ApiError(404, "Doctor not found");
  if (doctor.status !== "active") throw new ApiError(400, "This doctor is not currently accepting followers");
  return doctor;
}

export const followDoctor = asyncHandler(async (req, res) => {
  const doctor = await activeDoctorOrThrow(req.params.doctorId);
  if (String(doctor._id) === String(req.user._id)) throw new ApiError(400, "You cannot follow yourself");

  const existing = await Follow.findOne({ patientId: req.user._id, doctorId: doctor._id });
  if (!existing) {
    try {
      await Follow.create({ patientId: req.user._id, doctorId: doctor._id });
      await logActivity({
        actor: req.user,
        action: "DOCTOR_FOLLOWED",
        targetType: "user",
        targetId: doctor._id,
        description: `${req.user.fullName} followed ${doctor.fullName}`,
      });
    } catch (error) {
      if (error?.code !== 11000) throw error;
    }
  }

  const followerCount = await Follow.countDocuments({ doctorId: doctor._id });
  return sendSuccess(res, {
    message: existing ? "You already follow this doctor" : "Doctor followed successfully",
    data: { doctorId: doctor._id, isFollowing: true, followerCount },
  });
});

export const unfollowDoctor = asyncHandler(async (req, res) => {
  const doctor = await activeDoctorOrThrow(req.params.doctorId);
  const result = await Follow.deleteOne({ patientId: req.user._id, doctorId: doctor._id });
  if (result.deletedCount) {
    await logActivity({
      actor: req.user,
      action: "DOCTOR_UNFOLLOWED",
      targetType: "user",
      targetId: doctor._id,
      description: `${req.user.fullName} unfollowed ${doctor.fullName}`,
    });
  }
  const followerCount = await Follow.countDocuments({ doctorId: doctor._id });
  return sendSuccess(res, {
    message: "Doctor unfollowed successfully",
    data: { doctorId: doctor._id, isFollowing: false, followerCount },
  });
});

export const getFollowing = asyncHandler(async (req, res) => {
  const { page, limit, skip } = getPagination(req.query);
  const [follows, total] = await Promise.all([
    Follow.find({ patientId: req.user._id })
      .populate({
        path: "doctorId",
        select: "fullName email avatar status doctorProfile createdAt",
        match: { isDeleted: false },
      })
      .sort("-createdAt")
      .skip(skip)
      .limit(limit)
      .lean(),
    Follow.countDocuments({ patientId: req.user._id }),
  ]);

  const doctorIds = follows.filter((f) => f.doctorId).map((f) => f.doctorId._id);
  const counts = await Follow.aggregate([
    { $match: { doctorId: { $in: doctorIds } } },
    { $group: { _id: "$doctorId", count: { $sum: 1 } } },
  ]);
  const countMap = new Map(counts.map((c) => [String(c._id), c.count]));

  return sendSuccess(res, {
    message: "Following list fetched successfully",
    data: follows
      .filter((f) => f.doctorId)
      .map((f) => ({
        ...f.doctorId,
        followedAt: f.createdAt,
        followerCount: countMap.get(String(f.doctorId._id)) || 0,
      })),
    meta: buildMeta({ page, limit, total }),
  });
});

export const getFollowingArticles = asyncHandler(async (req, res) => {
  const { page, limit, skip } = getPagination(req.query);
  const follows = await Follow.find({ patientId: req.user._id }).select("doctorId").lean();
  const doctorIds = follows.map((f) => f.doctorId);
  if (!doctorIds.length) {
    return sendSuccess(res, {
      message: "Following articles fetched successfully",
      data: [],
      meta: buildMeta({ page, limit, total: 0 }),
    });
  }

  const filter = { authorId: { $in: doctorIds }, status: "published" };
  const [articles, total] = await Promise.all([
    Article.find(filter)
      .populate("authorId", "fullName avatar doctorProfile.specialization")
      .populate("categoryId", "name slug")
      .sort("-publishedAt")
      .skip(skip)
      .limit(limit)
      .lean(),
    Article.countDocuments(filter),
  ]);

  return sendSuccess(res, {
    message: "Following articles fetched successfully",
    data: articles,
    meta: buildMeta({ page, limit, total }),
  });
});

export const getFollowStatus = asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.doctorId)) throw new ApiError(400, "Invalid doctor id");
  if (req.user.role !== "patient") {
    return sendSuccess(res, { message: "Follow status fetched", data: { isFollowing: false } });
  }
  const isFollowing = await Follow.exists({ patientId: req.user._id, doctorId: req.params.doctorId });
  const followerCount = await Follow.countDocuments({ doctorId: req.params.doctorId });
  return sendSuccess(res, {
    message: "Follow status fetched",
    data: { isFollowing: Boolean(isFollowing), followerCount },
  });
});
