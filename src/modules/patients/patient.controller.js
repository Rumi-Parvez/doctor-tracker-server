import mongoose from "mongoose";
import { User } from "../../models/user.model.js";
import { Follow } from "../../models/follow.model.js";
import { CareStatusHistory } from "../../models/care-status-history.model.js";
import { ApiError, sendSuccess } from "../../utils/api-response.js";
import { asyncHandler } from "../../utils/async-handler.js";
import { buildCreatedAtFilter, buildMeta, buildSort, escapeRegex, getPagination } from "../../utils/pagination.js";
import { canAccessPatient, isAssignedDoctor } from "../../auth/roleMiddleware.js";
import { createAuthAccount, revokeAuthSessions, syncAuthUser } from "../../auth/authService.js";
import { ensureAssignableDoctors, serializePatient } from "../../services/user.service.js";
import { logActivity } from "../../services/activity.service.js";

const doctorPopulate = {
  path: "patientProfile.assignedDoctorIds",
  select: "fullName email avatar status doctorProfile.specialization doctorProfile.hospital",
};

function normalizePatient(patient, extra = {}) {
  const base = serializePatient(patient);
  const assigned = patient?.patientProfile?.assignedDoctorIds || [];
  const assignedDoctors = assigned.filter((d) => d && typeof d === "object" && d._id);
  return {
    ...base,
    patientProfile: {
      ...(base.patientProfile || {}),
      assignedDoctorIds: assigned.map((d) => (typeof d === "object" ? d._id : d)),
    },
    assignedDoctors,
    ...extra,
  };
}

async function findPatientOrThrow(id) {
  if (!mongoose.isValidObjectId(id)) throw new ApiError(400, "Invalid patient id");
  const patient = await User.findOne({ _id: id, role: "patient", isDeleted: false }).populate(doctorPopulate);
  if (!patient) throw new ApiError(404, "Patient not found");
  return patient;
}

function parseDob(value) {
  if (!value) return undefined;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new ApiError(422, "Invalid date of birth");
  return date;
}

export const listPatients = asyncHandler(async (req, res) => {
  const { page, limit, skip } = getPagination(req.query);
  const filter = { role: "patient", isDeleted: false };
  if (req.query.careStatus) filter["patientProfile.careStatus"] = req.query.careStatus;
  if (req.query.status) filter.status = req.query.status;
  if (req.query.gender) filter["patientProfile.gender"] = req.query.gender;
  if (req.query.condition) filter["patientProfile.condition"] = new RegExp(escapeRegex(req.query.condition), "i");
  const createdAtFilter = buildCreatedAtFilter(req.query);
  if (createdAtFilter) filter.createdAt = createdAtFilter;
  if (req.query.doctorId) {
    if (!mongoose.isValidObjectId(req.query.doctorId)) throw new ApiError(400, "Invalid doctor id");
    filter["patientProfile.assignedDoctorIds"] = req.query.doctorId;
  }
  if (req.query.search) {
    const rx = new RegExp(escapeRegex(req.query.search), "i");
    filter.$or = [{ fullName: rx }, { email: rx }, { phone: rx }, { "patientProfile.condition": rx }];
  }

  const [patients, total] = await Promise.all([
    User.find(filter)
      .populate(doctorPopulate)
      .sort(buildSort(req.query, ["fullName", "createdAt"], "-createdAt"))
      .skip(skip)
      .limit(limit)
      .lean(),
    User.countDocuments(filter),
  ]);

  return sendSuccess(res, {
    message: "Patients fetched successfully",
    data: patients.map((p) => normalizePatient(p)),
    meta: buildMeta({ page, limit, total }),
  });
});

export const createPatient = asyncHandler(async (req, res) => {
  const { fullName, email, password, phone, avatar, dateOfBirth, gender, condition, assignedDoctorIds, careStatus, status } = req.body;
  const existing = await User.findOne({ email });
  if (existing) throw new ApiError(409, "An account with this email already exists");

  const doctorIds = await ensureAssignableDoctors(assignedDoctorIds);
  const patient = await createAuthAccount({ fullName, email, password, phone, avatar, role: "patient" });
  patient.status = status;
  patient.patientProfile = {
    dateOfBirth: parseDob(dateOfBirth),
    gender,
    condition: condition || "",
    assignedDoctorIds: doctorIds,
    careStatus,
  };
  await patient.save();

  await logActivity({
    actor: req.user,
    action: "PATIENT_CREATED",
    targetType: "user",
    targetId: patient._id,
    description: `Created patient record for ${patient.fullName}`,
  });

  await patient.populate(doctorPopulate);
  return sendSuccess(res, {
    status: 201,
    message: "Patient created successfully",
    data: normalizePatient(patient),
  });
});

export const getMyPatient = asyncHandler(async (req, res) => {
  const patient = await User.findById(req.user._id).populate(doctorPopulate);
  return sendSuccess(res, {
    message: "Patient profile fetched successfully",
    data: normalizePatient(patient, { canManageCare: false }),
  });
});

export const updateMyPatient = asyncHandler(async (req, res) => {
  const patient = await User.findById(req.user._id).populate(doctorPopulate);
  const { fullName, phone, avatar, dateOfBirth, gender } = req.body;

  if (fullName !== undefined) patient.fullName = fullName;
  if (phone !== undefined) patient.phone = phone;
  if (avatar !== undefined) patient.avatar = avatar;
  if (dateOfBirth !== undefined) patient.patientProfile.dateOfBirth = parseDob(dateOfBirth);
  if (gender !== undefined) patient.patientProfile.gender = gender;

  await patient.save();
  await syncAuthUser(patient.authId, { fullName, phone, avatar });
  await logActivity({
    actor: patient,
    action: "PATIENT_PROFILE_UPDATED",
    targetType: "user",
    targetId: patient._id,
    description: `${patient.fullName} updated their patient profile`,
  });

  return sendSuccess(res, { message: "Profile updated successfully", data: normalizePatient(patient) });
});

export const getPatient = asyncHandler(async (req, res) => {
  const patient = await findPatientOrThrow(req.params.id);
  if (!canAccessPatient(req.user, patient)) {
    throw new ApiError(403, "You do not have access to this patient record");
  }

  const history = await CareStatusHistory.find({ patientId: patient._id })
    .populate("changedBy", "fullName role avatar")
    .sort("-createdAt")
    .limit(20)
    .lean();

  return sendSuccess(res, {
    message: "Patient fetched successfully",
    data: normalizePatient(patient, {
      careHistory: history,
      canManageCare:
        req.user.role === "admin" || (req.user.role === "doctor" && isAssignedDoctor(patient, req.user._id)),
    }),
  });
});

export const updatePatient = asyncHandler(async (req, res) => {
  const patient = await findPatientOrThrow(req.params.id);
  const isAdmin = req.user.role === "admin";
  const assigned = isAssignedDoctor(patient, req.user._id);

  if (!isAdmin && !assigned) throw new ApiError(403, "You are not assigned to this patient");

  const body = req.body;
  if (!isAdmin) {
    const allowed = ["careStatus", "condition", "note"];
    const illegal = Object.keys(body).filter((key) => !allowed.includes(key));
    if (illegal.length) {
      throw new ApiError(403, "Doctors can only update care status and clinical condition for assigned patients");
    }
  }

  if (body.condition !== undefined) {
    patient.patientProfile.condition = body.condition;
  }

  if (isAdmin) {
    if (body.fullName !== undefined) patient.fullName = body.fullName;
    if (body.email !== undefined && body.email !== patient.email) {
      const exists = await User.findOne({ email: body.email, _id: { $ne: patient._id } });
      if (exists) throw new ApiError(409, "An account with this email already exists");
      patient.email = body.email;
    }
    if (body.phone !== undefined) patient.phone = body.phone;
    if (body.avatar !== undefined) patient.avatar = body.avatar;
    if (body.status !== undefined) patient.status = body.status;
    if (body.dateOfBirth !== undefined) patient.patientProfile.dateOfBirth = parseDob(body.dateOfBirth);
    if (body.gender !== undefined) patient.patientProfile.gender = body.gender;
    if (body.assignedDoctorIds !== undefined) {
      patient.patientProfile.assignedDoctorIds = await ensureAssignableDoctors(body.assignedDoctorIds);
    }
  }

  if (body.careStatus !== undefined) {
    const oldStatus = patient.patientProfile.careStatus;
    if (oldStatus !== body.careStatus) {
      patient.patientProfile.careStatus = body.careStatus;
      await patient.save();
      await CareStatusHistory.create({
        patientId: patient._id,
        changedBy: req.user._id,
        oldStatus,
        newStatus: body.careStatus,
        note: body.note || "",
      });
      await logActivity({
        actor: req.user,
        action: "PATIENT_STATUS_UPDATED",
        targetType: "user",
        targetId: patient._id,
        description: `Care status changed from ${oldStatus} to ${body.careStatus} for ${patient.fullName}`,
      });
    } else {
      await patient.save();
    }
  } else {
    await patient.save();
  }

  await patient.populate(doctorPopulate);
  if (isAdmin) {
    await syncAuthUser(patient.authId, {
      fullName: body.fullName,
      email: body.email,
      phone: body.phone,
      avatar: body.avatar,
    });
    if (body.status && body.status !== "active") {
      await revokeAuthSessions(patient.authId);
    }
  }
  return sendSuccess(res, { message: "Patient updated successfully", data: normalizePatient(patient) });
});

export const updateCareStatus = asyncHandler(async (req, res) => {
  const patient = await findPatientOrThrow(req.params.id);
  const isAdmin = req.user.role === "admin";
  const assigned = isAssignedDoctor(patient, req.user._id);
  if (!isAdmin && !assigned) throw new ApiError(403, "You are not assigned to this patient");

  const { careStatus, condition, note } = req.body;
  if (condition !== undefined) {
    patient.patientProfile.condition = condition;
  }
  const oldStatus = patient.patientProfile.careStatus;
  if (oldStatus === careStatus) {
    if (condition !== undefined) await patient.save();
    return sendSuccess(res, {
      message: condition !== undefined ? "Patient condition updated successfully" : "Care status is already up to date",
      data: { patientId: patient._id, oldStatus, newStatus: careStatus, condition: patient.patientProfile.condition, changed: false },
    });
  }

  patient.patientProfile.careStatus = careStatus;
  await patient.save();
  await CareStatusHistory.create({
    patientId: patient._id,
    changedBy: req.user._id,
    oldStatus,
    newStatus: careStatus,
    note: note || "",
  });
  await logActivity({
    actor: req.user,
    action: "PATIENT_STATUS_UPDATED",
    targetType: "user",
    targetId: patient._id,
    description: `Care status changed from ${oldStatus} to ${careStatus} for ${patient.fullName}`,
  });

  return sendSuccess(res, {
    message: "Patient care status updated successfully",
    data: { patientId: patient._id, oldStatus, newStatus: careStatus, changed: true },
  });
});

export const getCareHistory = asyncHandler(async (req, res) => {
  const patient = await findPatientOrThrow(req.params.id);
  if (!canAccessPatient(req.user, patient)) {
    throw new ApiError(403, "You do not have access to this patient record");
  }
  const history = await CareStatusHistory.find({ patientId: patient._id })
    .populate("changedBy", "fullName role avatar")
    .sort("-createdAt")
    .limit(50)
    .lean();
  return sendSuccess(res, { message: "Care history fetched successfully", data: history });
});

export const deletePatient = asyncHandler(async (req, res) => {
  const patient = await findPatientOrThrow(req.params.id);
  patient.isDeleted = true;
  patient.status = "suspended";
  await patient.save();
  await revokeAuthSessions(patient.authId);
  await Follow.deleteMany({ patientId: patient._id });
  await logActivity({
    actor: req.user,
    action: "PATIENT_ARCHIVED",
    targetType: "user",
    targetId: patient._id,
    description: `Archived patient record for ${patient.fullName}`,
  });
  return sendSuccess(res, { message: "Patient archived successfully", data: null });
});
