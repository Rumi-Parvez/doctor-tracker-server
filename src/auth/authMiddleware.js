import { User } from "../models/user.model.js";
import { ApiError } from "../utils/api-response.js";
import { asyncHandler } from "../utils/async-handler.js";
import { fromNodeHeaders } from "better-auth/node";
import { auth } from "./auth.js";

async function getSessionUser(req) {
  const session = await auth.api.getSession({ headers: fromNodeHeaders(req.headers) });
  if (!session?.user) return null;

  const existing = await User.findOne({ authId: session.user.id });
  if (existing) {
    return existing.isDeleted ? null : existing;
  }

  const normalizedEmail = String(session.user.email || "").toLowerCase().trim();
  if (!normalizedEmail) return null;

  const existingByEmail = await User.findOne({ email: normalizedEmail });
  if (existingByEmail) {
    if (existingByEmail.isDeleted) return null;
    if (!existingByEmail.authId) {
      existingByEmail.authId = session.user.id;
      if (!existingByEmail.avatar && session.user.image) existingByEmail.avatar = session.user.image;
      existingByEmail.lastLoginAt = new Date();
      await existingByEmail.save();
      return existingByEmail;
    }
    return null;
  }

  const role = session.user.role === "doctor" ? "doctor" : "patient";
  try {
    return await User.create({
      authId: session.user.id,
      fullName: session.user.name || normalizedEmail.split("@")[0],
      email: normalizedEmail,
      phone: session.user.phone || "",
      avatar: session.user.image || "",
      role,
      status: "active",
      lastLoginAt: new Date(),
      ...(role === "doctor"
        ? { doctorProfile: {} }
        : { patientProfile: { careStatus: "active", assignedDoctorIds: [] } }),
    });
  } catch (error) {
    if (error?.code === 11000) {
      return User.findOne({ authId: session.user.id, isDeleted: false });
    }
    throw error;
  }
}

export const requireAuth = asyncHandler(async (req, _res, next) => {
  const user = await getSessionUser(req);
  if (!user) throw new ApiError(401, "Account not found");
  if (user.status === "suspended") throw new ApiError(403, "This account is suspended. Contact the administrator.");
  if (user.status === "pending") throw new ApiError(403, "This account is pending approval.");

  req.user = user;
  next();
});

export const optionalAuth = asyncHandler(async (req, _res, next) => {
  const user = await getSessionUser(req);
  if (user && user.status === "active") req.user = user;
  next();
});
