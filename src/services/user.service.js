import { User } from "../models/user.model.js";
import { Follow } from "../models/follow.model.js";
import { Article } from "../models/article.model.js";
import { ApiError } from "../utils/api-response.js";

export const publicDoctorFields =
  "fullName email phone avatar role status doctorProfile createdAt updatedAt";

export function serializeUser(user) {
  if (!user) return null;
  return typeof user.toJSON === "function" ? user.toJSON() : user;
}

export function serializeDoctor(user) {
  const json = serializeUser(user);
  if (!json) return null;
  return {
    _id: json._id,
    fullName: json.fullName,
    email: json.email,
    phone: json.phone,
    avatar: json.avatar,
    status: json.status,
    role: json.role,
    doctorProfile: json.doctorProfile,
    createdAt: json.createdAt,
    updatedAt: json.updatedAt,
  };
}

export function serializePatient(user) {
  const json = serializeUser(user);
  if (!json) return null;
  return {
    _id: json._id,
    fullName: json.fullName,
    email: json.email,
    phone: json.phone,
    avatar: json.avatar,
    status: json.status,
    role: json.role,
    patientProfile: json.patientProfile,
    createdAt: json.createdAt,
    updatedAt: json.updatedAt,
  };
}

export async function getDoctorStats(doctorId) {
  const [followerCount, patientCount, publishedArticles] = await Promise.all([
    Follow.countDocuments({ doctorId }),
    User.countDocuments({ role: "patient", isDeleted: false, "patientProfile.assignedDoctorIds": doctorId }),
    Article.countDocuments({ authorId: doctorId, status: "published" }),
  ]);
  return { followerCount, patientCount, publishedArticles };
}

export async function getDoctorSummaries(ids = []) {
  if (!ids.length) return [];
  const doctors = await User.find({
    _id: { $in: ids },
    role: "doctor",
    isDeleted: false,
  }).select(publicDoctorFields).lean();
  return doctors.map((doctor) => serializeDoctor(doctor));
}

export async function ensureAssignableDoctors(ids = []) {
  if (!ids.length) return [];
  const unique = [...new Set(ids.map(String))];
  const count = await User.countDocuments({
    _id: { $in: unique },
    role: "doctor",
    isDeleted: false,
    status: "active",
  });
  if (count !== unique.length) {
    throw new ApiError(422, "One or more assigned doctors are invalid or inactive");
  }
  return unique;
}
