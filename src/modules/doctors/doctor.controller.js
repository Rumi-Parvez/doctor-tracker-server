import mongoose from "mongoose";
import { User } from "../../models/user.model.js";
import { Follow } from "../../models/follow.model.js";
import { Article } from "../../models/article.model.js";
import { ApiError, sendSuccess } from "../../utils/api-response.js";
import { asyncHandler } from "../../utils/async-handler.js";
import { createAuthAccount, revokeAuthSessions, syncAuthUser } from "../../auth/authService.js";
import { buildCreatedAtFilter, buildMeta, buildSort, escapeRegex, getPagination } from "../../utils/pagination.js";
import { publicDoctorFields, serializeDoctor, getDoctorStats, serializePatient } from "../../services/user.service.js";
import { logActivity } from "../../services/activity.service.js";

function assertObjectId(id, label = "id") {
  if (!mongoose.isValidObjectId(id)) throw new ApiError(400, `Invalid ${label}`);
}

async function findDoctorOrThrow(id) {
  assertObjectId(id, "doctor id");
  const doctor = await User.findOne({ _id: id, role: "doctor", isDeleted: false });
  if (!doctor) throw new ApiError(404, "Doctor not found");
  return doctor;
}

export const listDoctors = asyncHandler(async (req, res) => {
  const { page, limit, skip } = getPagination(req.query);
  const isAdmin = req.user?.role === "admin";

  const filter = { role: "doctor", isDeleted: false };
  if (isAdmin) {
    if (req.query.status) filter.status = req.query.status;
  } else {
    filter.status = "active";
  }

  if (req.query.specialization) filter["doctorProfile.specialization"] = req.query.specialization;
  const createdAtFilter = buildCreatedAtFilter(req.query);
  if (createdAtFilter) filter.createdAt = createdAtFilter;
  if (req.query.search) {
    const rx = new RegExp(escapeRegex(req.query.search), "i");
    filter.$or = [
      { fullName: rx },
      { email: rx },
      { "doctorProfile.specialization": rx },
      { "doctorProfile.hospital": rx },
    ];
  }

  const sort = buildSort(req.query, ["fullName", "createdAt"], "-createdAt");
  const [doctors, total] = await Promise.all([
    User.find(filter).select(publicDoctorFields).sort(sort).skip(skip).limit(limit).lean(),
    User.countDocuments(filter),
  ]);

  const ids = doctors.map((d) => d._id);
  const [followerRows, patientRows, patientFollows] = await Promise.all([
    Follow.aggregate([{ $match: { doctorId: { $in: ids } } }, { $group: { _id: "$doctorId", count: { $sum: 1 } } }]),
    User.aggregate([
      { $match: { role: "patient", isDeleted: false, "patientProfile.assignedDoctorIds": { $in: ids } } },
      { $unwind: "$patientProfile.assignedDoctorIds" },
      { $match: { "patientProfile.assignedDoctorIds": { $in: ids } } },
      { $group: { _id: "$patientProfile.assignedDoctorIds", count: { $sum: 1 } } },
    ]),
    req.user?.role === "patient"
      ? Follow.find({ patientId: req.user._id, doctorId: { $in: ids } }).select("doctorId").lean()
      : Promise.resolve([]),
  ]);
  const followerMap = new Map(followerRows.map((r) => [String(r._id), r.count]));
  const patientMap = new Map(patientRows.map((r) => [String(r._id), r.count]));
  const followedSet = new Set(patientFollows.map((f) => String(f.doctorId)));

  const data = doctors.map((doctor) => ({
    ...serializeDoctor(doctor),
    followerCount: followerMap.get(String(doctor._id)) || 0,
    patientCount: patientMap.get(String(doctor._id)) || 0,
    isFollowing: followedSet.has(String(doctor._id)),
  }));

  return sendSuccess(res, {
    message: "Doctors fetched successfully",
    data,
    meta: buildMeta({ page, limit, total }),
  });
});

export const getDoctor = asyncHandler(async (req, res) => {
  const doctor = await findDoctorOrThrow(req.params.id);
  const isAdmin = req.user?.role === "admin";
  const isSelf = req.user && String(req.user._id) === String(doctor._id);
  if (doctor.status !== "active" && !isAdmin && !isSelf) {
    throw new ApiError(404, "Doctor not found");
  }

  const [stats, isFollowing] = await Promise.all([
    getDoctorStats(doctor._id),
    req.user?.role === "patient" ? Follow.exists({ patientId: req.user._id, doctorId: doctor._id }) : false,
  ]);

  return sendSuccess(res, {
    message: "Doctor fetched successfully",
    data: { ...serializeDoctor(doctor), stats, isFollowing: Boolean(isFollowing) },
  });
});

export const createDoctor = asyncHandler(async (req, res) => {
  const { fullName, email, password, phone, avatar, specialization, hospital, qualification, experienceYears, bio, status } = req.body;
  const existing = await User.findOne({ email });
  if (existing) throw new ApiError(409, "An account with this email already exists");

  const doctor = await createAuthAccount({ fullName, email, password, phone, avatar, role: "doctor" });
  doctor.status = status;
  doctor.doctorProfile = { specialization, hospital, qualification, experienceYears, bio };
  await doctor.save();

  await logActivity({
    actor: req.user,
    action: "DOCTOR_CREATED",
    targetType: "user",
    targetId: doctor._id,
    description: `Created doctor account for ${doctor.fullName}`,
  });

  return sendSuccess(res, {
    status: 201,
    message: "Doctor created successfully",
    data: serializeDoctor(doctor),
  });
});

export const updateDoctor = asyncHandler(async (req, res) => {
  const doctor = await findDoctorOrThrow(req.params.id);
  const isAdmin = req.user.role === "admin";
  const isSelf = String(req.user._id) === String(doctor._id);
  if (!isAdmin && !isSelf) throw new ApiError(403, "You can only update your own profile");

  const { fullName, email, phone, avatar, status, doctorProfile } = req.body;
  if (status !== undefined && !isAdmin) throw new ApiError(403, "Only an administrator can change account status");
  if (email !== undefined && !isAdmin) throw new ApiError(403, "Only an administrator can change the account email");

  if (email && email !== doctor.email) {
    const exists = await User.findOne({ email, _id: { $ne: doctor._id } });
    if (exists) throw new ApiError(409, "An account with this email already exists");
    doctor.email = email;
  }
  if (fullName !== undefined) doctor.fullName = fullName;
  if (phone !== undefined) doctor.phone = phone;
  if (avatar !== undefined) doctor.avatar = avatar;
  if (status !== undefined) doctor.status = status;
  if (doctorProfile) {
    doctor.doctorProfile = { ...(doctor.doctorProfile?.toObject?.() || doctor.doctorProfile || {}), ...doctorProfile };
  }

  await doctor.save();
  await syncAuthUser(doctor.authId, { fullName, email, phone, avatar });
  if (status && status !== "active") {
    await revokeAuthSessions(doctor.authId);
  }
  await logActivity({
    actor: req.user,
    action: status !== undefined ? "DOCTOR_STATUS_UPDATED" : "DOCTOR_UPDATED",
    targetType: "user",
    targetId: doctor._id,
    description: `${req.user.fullName} updated doctor ${doctor.fullName}`,
  });

  return sendSuccess(res, { message: "Doctor updated successfully", data: serializeDoctor(doctor) });
});

export const deleteDoctor = asyncHandler(async (req, res) => {
  const doctor = await findDoctorOrThrow(req.params.id);
  doctor.isDeleted = true;
  doctor.status = "suspended";
  await doctor.save();
  await revokeAuthSessions(doctor.authId);
  await Follow.deleteMany({ doctorId: doctor._id });
  await logActivity({
    actor: req.user,
    action: "DOCTOR_ARCHIVED",
    targetType: "user",
    targetId: doctor._id,
    description: `Archived doctor ${doctor.fullName}`,
  });
  return sendSuccess(res, { message: "Doctor archived successfully", data: null });
});

export const getDoctorPatients = asyncHandler(async (req, res) => {
  const doctor = await findDoctorOrThrow(req.params.id);
  if (req.user.role !== "admin" && String(req.user._id) !== String(doctor._id)) {
    throw new ApiError(403, "You can only view your own assigned patients");
  }

  const { page, limit, skip } = getPagination(req.query);
  const filter = { role: "patient", isDeleted: false, "patientProfile.assignedDoctorIds": doctor._id };
  if (req.query.careStatus) filter["patientProfile.careStatus"] = req.query.careStatus;
  if (req.query.gender) filter["patientProfile.gender"] = req.query.gender;
  if (req.query.condition) filter["patientProfile.condition"] = new RegExp(escapeRegex(req.query.condition), "i");
  const createdAtFilter = buildCreatedAtFilter(req.query);
  if (createdAtFilter) filter.createdAt = createdAtFilter;
  if (req.query.search) {
    const rx = new RegExp(escapeRegex(req.query.search), "i");
    filter.$or = [{ fullName: rx }, { email: rx }, { phone: rx }, { "patientProfile.condition": rx }];
  }

  const [patients, total] = await Promise.all([
    User.find(filter).sort(buildSort(req.query, ["fullName", "createdAt"], "-createdAt")).skip(skip).limit(limit).lean(),
    User.countDocuments(filter),
  ]);

  return sendSuccess(res, {
    message: "Assigned patients fetched successfully",
    data: patients.map(serializePatient),
    meta: buildMeta({ page, limit, total }),
  });
});

export const addDoctorPatient = asyncHandler(async (req, res) => {
  const doctor = await findDoctorOrThrow(req.params.id);
  const body = req.body;

  if ("patientId" in body) {
    assertObjectId(body.patientId, "patient id");
    const patient = await User.findOne({ _id: body.patientId, role: "patient", isDeleted: false });
    if (!patient) throw new ApiError(404, "Patient not found");

    const currentIds = (patient.patientProfile?.assignedDoctorIds || []).map(String);
    if (!currentIds.includes(String(doctor._id))) {
      patient.patientProfile = {
        ...(patient.patientProfile?.toObject?.() || patient.patientProfile || {}),
        assignedDoctorIds: [...(patient.patientProfile?.assignedDoctorIds || []), doctor._id],
      };
      await patient.save();
      await logActivity({
        actor: req.user,
        action: "PATIENT_ASSIGNED",
        targetType: "user",
        targetId: patient._id,
        description: `Assigned ${patient.fullName} to ${doctor.fullName}`,
      });
    }

    return sendSuccess(res, {
      status: 200,
      message: "Patient assigned to doctor successfully",
      data: serializePatient(patient),
    });
  }

  const existing = await User.findOne({ email: body.email });
  if (existing) throw new ApiError(409, "An account with this email already exists");

  const dob = body.dateOfBirth ? new Date(body.dateOfBirth) : undefined;
  const patient = await createAuthAccount({
    fullName: body.fullName,
    email: body.email,
    password: body.password,
    phone: body.phone,
    avatar: body.avatar,
    role: "patient",
  });
  patient.status = body.status;
  patient.patientProfile = {
    dateOfBirth: dob,
    gender: body.gender || "",
    condition: body.condition || "",
    assignedDoctorIds: [doctor._id],
    careStatus: body.careStatus || "active",
  };
  await patient.save();

  await logActivity({
    actor: req.user,
    action: "PATIENT_CREATED",
    targetType: "user",
    targetId: patient._id,
    description: `Added patient ${patient.fullName} under ${doctor.fullName}`,
  });

  return sendSuccess(res, {
    status: 201,
    message: "Patient added to doctor successfully",
    data: serializePatient(patient),
  });
});

export const removeDoctorPatient = asyncHandler(async (req, res) => {
  const doctor = await findDoctorOrThrow(req.params.id);
  assertObjectId(req.params.patientId, "patient id");
  const patient = await User.findOne({ _id: req.params.patientId, role: "patient", isDeleted: false });
  if (!patient) throw new ApiError(404, "Patient not found");

  const archivePatient = req.query.archive === "true";
  patient.patientProfile = {
    ...(patient.patientProfile?.toObject?.() || patient.patientProfile || {}),
    assignedDoctorIds: (patient.patientProfile?.assignedDoctorIds || []).filter(
      (assignedId) => String(assignedId) !== String(doctor._id)
    ),
  };

  if (archivePatient) {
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
      description: `Archived patient ${patient.fullName} from ${doctor.fullName}'s list`,
    });
    return sendSuccess(res, { message: "Patient deleted from doctor list and archived", data: null });
  }

  await patient.save();
  await logActivity({
    actor: req.user,
    action: "PATIENT_UNASSIGNED",
    targetType: "user",
    targetId: patient._id,
    description: `Removed ${patient.fullName} from ${doctor.fullName}'s patient list`,
  });

  return sendSuccess(res, { message: "Patient removed from doctor's patient list", data: null });
});

export const getDoctorArticles = asyncHandler(async (req, res) => {
  const doctor = await findDoctorOrThrow(req.params.id);
  const isOwner = req.user && String(req.user._id) === String(doctor._id);
  const isAdmin = req.user?.role === "admin";
  const { page, limit, skip } = getPagination(req.query);

  const filter = { authorId: doctor._id };
  if (!isOwner && !isAdmin) filter.status = "published";
  else if (req.query.status) filter.status = req.query.status;
  if (req.query.search) filter.title = new RegExp(escapeRegex(req.query.search), "i");

  const [articles, total] = await Promise.all([
    Article.find(filter)
      .populate("categoryId", "name slug")
      .sort("-createdAt")
      .skip(skip)
      .limit(limit)
      .lean(),
    Article.countDocuments(filter),
  ]);

  return sendSuccess(res, {
    message: "Doctor articles fetched successfully",
    data: articles,
    meta: buildMeta({ page, limit, total }),
  });
});

export const getDoctorFollowers = asyncHandler(async (req, res) => {
  const doctor = await findDoctorOrThrow(req.params.id);
  if (req.user.role !== "admin" && String(req.user._id) !== String(doctor._id)) {
    throw new ApiError(403, "You can only view your own followers");
  }

  const { page, limit, skip } = getPagination(req.query);
  const [follows, total] = await Promise.all([
    Follow.find({ doctorId: doctor._id })
      .populate("patientId", "fullName email avatar createdAt")
      .sort("-createdAt")
      .skip(skip)
      .limit(limit)
      .lean(),
    Follow.countDocuments({ doctorId: doctor._id }),
  ]);

  return sendSuccess(res, {
    message: "Followers fetched successfully",
    data: follows.filter((f) => f.patientId).map((f) => ({ ...f.patientId, followedAt: f.createdAt })),
    meta: buildMeta({ page, limit, total }),
  });
});

export const getMyDoctorProfile = asyncHandler(async (req, res) => {
  const [stats, articleRows] = await Promise.all([
    getDoctorStats(req.user._id),
    Article.aggregate([
      { $match: { authorId: req.user._id } },
      { $group: { _id: "$status", count: { $sum: 1 } } },
    ]),
  ]);
  const articleStats = articleRows.reduce((acc, row) => ({ ...acc, [row._id]: row.count }), {});
  return sendSuccess(res, {
    message: "Doctor profile fetched successfully",
    data: { ...serializeDoctor(req.user), stats, articleStats },
  });
});
