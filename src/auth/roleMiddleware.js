import { ApiError } from "../utils/api-response.js";

export function requireRole(...roles) {
  return (req, _res, next) => {
    if (!req.user) return next(new ApiError(401, "Authentication required"));
    if (!roles.includes(req.user.role)) {
      return next(new ApiError(403, "You do not have permission to perform this action"));
    }
    return next();
  };
}

export function isAssignedDoctor(patient, doctorId) {
  const ids = patient?.patientProfile?.assignedDoctorIds || [];
  return ids.some((id) => String(id?._id || id) === String(doctorId));
}

export function canAccessPatient(user, patient) {
  if (!user || !patient) return false;
  if (user.role === "admin") return true;
  if (user.role === "doctor") return isAssignedDoctor(patient, user._id);
  return String(patient._id) === String(user._id);
}
