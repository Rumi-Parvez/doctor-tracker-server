import { ApiError, sendSuccess } from "../../utils/api-response.js";
import { asyncHandler } from "../../utils/async-handler.js";
import { logActivity } from "../../services/activity.service.js";
import { syncAuthUser } from "../../auth/authService.js";
import { env } from "../../config/env.js";

export const authConfig = asyncHandler(async (_req, res) => {
  return sendSuccess(res, {
    message: "Auth configuration fetched",
    data: {
      googleEnabled: Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET),
    },
  });
});

export const me = asyncHandler(async (req, res) => {
  return sendSuccess(res, { message: "Profile fetched successfully", data: req.user.toJSON() });
});

export const updateMe = asyncHandler(async (req, res) => {
  const { fullName, phone, avatar, doctorProfile, patientProfile } = req.body;
  const user = req.user;

  if (fullName !== undefined) user.fullName = fullName;
  if (phone !== undefined) user.phone = phone;
  if (avatar !== undefined) user.avatar = avatar;

  if (doctorProfile) {
    if (user.role !== "doctor") throw new ApiError(403, "Only doctors can update a doctor profile");
    user.doctorProfile = { ...(user.doctorProfile?.toObject?.() || user.doctorProfile || {}), ...doctorProfile };
  }

  if (patientProfile) {
    if (user.role !== "patient") throw new ApiError(403, "Only patients can update a patient profile");
    if (patientProfile.dateOfBirth !== undefined) {
      const dob = patientProfile.dateOfBirth ? new Date(patientProfile.dateOfBirth) : undefined;
      if (dob && Number.isNaN(dob.getTime())) throw new ApiError(422, "Invalid date of birth");
      user.patientProfile.dateOfBirth = dob;
    }
    if (patientProfile.gender !== undefined) user.patientProfile.gender = patientProfile.gender;
  }

  await user.save();
  await syncAuthUser(user.authId, { fullName, phone, avatar });
  await logActivity({
    actor: user,
    action: "PROFILE_UPDATED",
    targetType: "user",
    targetId: user._id,
    description: `${user.fullName} updated their profile`,
  });

  return sendSuccess(res, { message: "Profile updated successfully", data: user.toJSON() });
});
