import { User } from "../../models/user.model.js";
import { Article } from "../../models/article.model.js";
import { Follow } from "../../models/follow.model.js";
import { Activity } from "../../models/activity.model.js";
import { CareStatusHistory } from "../../models/care-status-history.model.js";
import { asyncHandler } from "../../utils/async-handler.js";
import { sendSuccess } from "../../utils/api-response.js";
import { parseDateRange } from "../../utils/pagination.js";
import { serializeDoctor, serializePatient, serializeUser } from "../../services/user.service.js";

const ACTIVE_USER = { isDeleted: false };

function startOf(date, unit) {
  const d = new Date(date);
  d.setUTCHours(0, 0, 0, 0);
  if (unit === "month") {
    d.setUTCDate(1);
  } else if (unit === "week") {
    const day = d.getUTCDay();
    const diff = day === 0 ? 6 : day - 1; // Monday start
    d.setUTCDate(d.getUTCDate() - diff);
  }
  return d;
}

function addUnit(date, unit) {
  const d = new Date(date);
  if (unit === "month") d.setUTCMonth(d.getUTCMonth() + 1);
  else if (unit === "week") d.setUTCDate(d.getUTCDate() + 7);
  else d.setUTCDate(d.getUTCDate() + 1);
  return d;
}

function buildBuckets(start, end, unit) {
  const buckets = [];
  let cursor = startOf(start, unit);
  const limit = new Date(end);
  let guard = 0;
  while (cursor <= limit && guard < 400) {
    buckets.push(cursor.toISOString().slice(0, 10));
    cursor = addUnit(cursor, unit);
    guard += 1;
  }
  return buckets;
}

function pickUnit(range, requested) {
  if (["day", "week", "month"].includes(requested)) return requested;
  if (range === "90d") return "week";
  if (range === "1y" || range === "year") return "month";
  return "day";
}

export const adminOverview = asyncHandler(async (req, res) => {
  const { start, end, range } = parseDateRange(req.query);

  const [
    totalUsers,
    totalDoctors,
    totalPatients,
    activeUsers,
    suspendedUsers,
    pendingUsers,
    totalArticles,
    pendingArticles,
    publishedArticles,
    rejectedArticles,
    draftArticles,
    unpublishedArticles,
    newUsersInRange,
    newDoctorsInRange,
    newPatientsInRange,
    totalFollows,
    totalCategories,
  ] = await Promise.all([
    User.countDocuments({ ...ACTIVE_USER }),
    User.countDocuments({ ...ACTIVE_USER, role: "doctor" }),
    User.countDocuments({ ...ACTIVE_USER, role: "patient" }),
    User.countDocuments({ ...ACTIVE_USER, status: "active" }),
    User.countDocuments({ ...ACTIVE_USER, status: "suspended" }),
    User.countDocuments({ ...ACTIVE_USER, status: "pending" }),
    Article.countDocuments({}),
    Article.countDocuments({ status: "pending" }),
    Article.countDocuments({ status: "published" }),
    Article.countDocuments({ status: "rejected" }),
    Article.countDocuments({ status: "draft" }),
    Article.countDocuments({ status: "unpublished" }),
    User.countDocuments({ ...ACTIVE_USER, createdAt: { $gte: start, $lte: end } }),
    User.countDocuments({ ...ACTIVE_USER, role: "doctor", createdAt: { $gte: start, $lte: end } }),
    User.countDocuments({ ...ACTIVE_USER, role: "patient", createdAt: { $gte: start, $lte: end } }),
    Follow.countDocuments({}),
    User.countDocuments({ ...ACTIVE_USER, role: "doctor" }),
  ]);

  const categories = await Article.distinct("categoryId");

  return sendSuccess(res, {
    message: "Admin overview fetched successfully",
    data: {
      totalUsers,
      totalDoctors,
      totalPatients,
      activeUsers,
      suspendedUsers,
      pendingUsers,
      totalArticles,
      pendingArticles,
      publishedArticles,
      rejectedArticles,
      draftArticles,
      unpublishedArticles,
      newUsersInRange,
      newDoctorsInRange,
      newPatientsInRange,
      newUsersThisMonth: newPatientsInRange,
      totalFollows,
      totalCategories: categories.length || totalCategories,
      range,
      rangeStart: start,
      rangeEnd: end,
    },
  });
});

export const adminRegistrations = asyncHandler(async (req, res) => {
  const { start, end, range } = parseDateRange(req.query);
  const unit = pickUnit(range, req.query.groupBy);
  const rows = await User.aggregate([
    { $match: { role: { $in: ["doctor", "patient"] }, isDeleted: false, createdAt: { $gte: start, $lte: end } } },
    {
      $group: {
        _id: { bucket: { $dateTrunc: { date: "$createdAt", unit } }, role: "$role" },
        count: { $sum: 1 },
      },
    },
  ]);

  const buckets = buildBuckets(start, end, unit);
  const map = new Map(buckets.map((key) => [key, { date: key, doctors: 0, patients: 0 }]));
  for (const row of rows) {
    const key = new Date(row._id.bucket).toISOString().slice(0, 10);
    const entry = map.get(key) || { date: key, doctors: 0, patients: 0 };
    if (row._id.role === "doctor") entry.doctors += row.count;
    else entry.patients += row.count;
    map.set(key, entry);
  }

  return sendSuccess(res, {
    message: "Registration trends fetched successfully",
    data: [...map.values()],
    meta: { groupBy: unit },
  });
});

export const adminPatientsPerDoctor = asyncHandler(async (_req, res) => {
  const rows = await User.aggregate([
    { $match: { role: "patient", isDeleted: false, "patientProfile.assignedDoctorIds": { $exists: true, $ne: [] } } },
    { $unwind: "$patientProfile.assignedDoctorIds" },
    { $group: { _id: "$patientProfile.assignedDoctorIds", patientCount: { $sum: 1 } } },
    { $sort: { patientCount: -1 } },
    { $limit: 10 },
    { $lookup: { from: "users", localField: "_id", foreignField: "_id", as: "doctor" } },
    { $unwind: "$doctor" },
    {
      $project: {
        _id: 0,
        doctorId: "$_id",
        doctorName: "$doctor.fullName",
        avatar: "$doctor.avatar",
        specialization: "$doctor.doctorProfile.specialization",
        patientCount: 1,
      },
    },
  ]);

  return sendSuccess(res, { message: "Patients per doctor fetched successfully", data: rows });
});

export const adminSpecializations = asyncHandler(async (_req, res) => {
  const rows = await User.aggregate([
    { $match: { role: "doctor", isDeleted: false } },
    { $group: { _id: "$doctorProfile.specialization", count: { $sum: 1 } } },
    { $sort: { count: -1 } },
    { $project: { _id: 0, specialization: { $ifNull: ["$_id", "Unspecified"] }, count: 1 } },
  ]);
  return sendSuccess(res, { message: "Specialization distribution fetched successfully", data: rows });
});

export const adminArticleStats = asyncHandler(async (_req, res) => {
  const rows = await Article.aggregate([{ $group: { _id: "$status", count: { $sum: 1 } } }]);
  const data = { draft: 0, pending: 0, published: 0, rejected: 0, unpublished: 0, total: 0 };
  for (const row of rows) {
    data[row._id] = row.count;
    data.total += row.count;
  }
  return sendSuccess(res, { message: "Article analytics fetched successfully", data });
});

export const adminAccountStatus = asyncHandler(async (_req, res) => {
  const rows = await User.aggregate([
    { $match: { isDeleted: false } },
    { $group: { _id: "$status", count: { $sum: 1 } } },
  ]);
  const data = { active: 0, suspended: 0, pending: 0 };
  for (const row of rows) data[row._id] = row.count;
  return sendSuccess(res, { message: "Account status fetched successfully", data });
});

export const adminRecent = asyncHandler(async (_req, res) => {
  const [recentUsers, recentDoctors, recentPatients, pendingArticles, recentActivities] = await Promise.all([
    User.find({ isDeleted: false }).sort("-createdAt").limit(6).select("fullName email role status avatar createdAt").lean(),
    User.find({ role: "doctor", isDeleted: false })
      .sort("-createdAt")
      .limit(5)
      .select("fullName email status avatar doctorProfile createdAt")
      .lean(),
    User.find({ role: "patient", isDeleted: false })
      .sort("-createdAt")
      .limit(5)
      .select("fullName email status avatar patientProfile createdAt")
      .lean(),
    Article.find({ status: "pending" })
      .populate("authorId", "fullName avatar doctorProfile.specialization")
      .populate("categoryId", "name")
      .sort("-submittedAt")
      .limit(5)
      .lean(),
    Activity.find({}).populate("actorId", "fullName role avatar").sort("-createdAt").limit(8).lean(),
  ]);

  return sendSuccess(res, {
    message: "Recent dashboard data fetched successfully",
    data: {
      recentUsers: recentUsers.map(serializeUser),
      recentDoctors: recentDoctors.map(serializeDoctor),
      recentPatients: recentPatients.map(serializePatient),
      pendingArticles,
      recentActivities,
    },
  });
});

export const doctorOverview = asyncHandler(async (req, res) => {
  const doctorId = req.user._id;
  const patientFilter = { role: "patient", isDeleted: false, "patientProfile.assignedDoctorIds": doctorId };

  const trendStart = new Date();
  trendStart.setUTCMonth(trendStart.getUTCMonth() - 5);
  trendStart.setUTCDate(1);
  trendStart.setUTCHours(0, 0, 0, 0);

  const [totalAssignedPatients, careRows, articleRows, totalFollowers, recentPatients, followUpPatients, recentArticles, recentActivities, trendRows, recentHistory] =
    await Promise.all([
      User.countDocuments(patientFilter),
      User.aggregate([
        { $match: patientFilter },
        { $group: { _id: "$patientProfile.careStatus", count: { $sum: 1 } } },
      ]),
      Article.aggregate([{ $match: { authorId: doctorId } }, { $group: { _id: "$status", count: { $sum: 1 } } }]),
      Follow.countDocuments({ doctorId }),
      User.find(patientFilter).sort("-updatedAt").limit(6).select("fullName email avatar patientProfile createdAt updatedAt").lean(),
      User.find({ ...patientFilter, "patientProfile.careStatus": "follow_up_required" })
        .sort("-updatedAt")
        .limit(5)
        .select("fullName email avatar patientProfile createdAt updatedAt")
        .lean(),
      Article.find({ authorId: doctorId })
        .populate("categoryId", "name slug")
        .sort("-createdAt")
        .limit(5)
        .lean(),
      Activity.find({ actorId: doctorId }).sort("-createdAt").limit(6).lean(),
      User.aggregate([
        { $match: { ...patientFilter, createdAt: { $gte: trendStart } } },
        {
          $group: {
            _id: { $dateTrunc: { date: "$createdAt", unit: "month" } },
            count: { $sum: 1 },
          },
        },
        { $sort: { _id: 1 } },
      ]),
      CareStatusHistory.find({ patientId: { $in: (await User.find(patientFilter).distinct("_id")) } })
        .populate("patientId", "fullName avatar")
        .populate("changedBy", "fullName role")
        .sort("-createdAt")
        .limit(6)
        .lean(),
    ]);

  const careStatus = { active: 0, follow_up_required: 0, completed: 0, archived: 0 };
  for (const row of careRows) careStatus[row._id] = row.count;
  const articleStats = { draft: 0, pending: 0, published: 0, rejected: 0, unpublished: 0, total: 0 };
  for (const row of articleRows) {
    articleStats[row._id] = row.count;
    articleStats.total += row.count;
  }

  const months = [];
  for (let i = 5; i >= 0; i -= 1) {
    const d = new Date();
    d.setUTCDate(1);
    d.setUTCHours(0, 0, 0, 0);
    d.setUTCMonth(d.getUTCMonth() - i);
    months.push(d.toISOString().slice(0, 10));
  }
  const trendMap = new Map(months.map((m) => [m, 0]));
  for (const row of trendRows) {
    const key = new Date(row._id).toISOString().slice(0, 10);
    if (trendMap.has(key)) trendMap.set(key, row.count);
  }

  return sendSuccess(res, {
    message: "Doctor overview fetched successfully",
    data: {
      totalAssignedPatients,
      activePatients: careStatus.active,
      followUpRequired: careStatus.follow_up_required,
      completedPatients: careStatus.completed,
      archivedPatients: careStatus.archived,
      totalPublishedArticles: articleStats.published,
      totalFollowers,
      careStatus,
      articleStats,
      recentPatients: recentPatients.map(serializePatient),
      followUpPatients: followUpPatients.map(serializePatient),
      recentArticles,
      recentActivities,
      recentHistory,
      patientTrend: [...trendMap.entries()].map(([date, count]) => ({ date, count })),
    },
  });
});

export const patientOverview = asyncHandler(async (req, res) => {
  const patient = await User.findById(req.user._id).populate({
    path: "patientProfile.assignedDoctorIds",
    select: "fullName email avatar status doctorProfile",
  });

  const follows = await Follow.find({ patientId: req.user._id })
    .populate("doctorId", "fullName email avatar status doctorProfile")
    .sort("-createdAt")
    .limit(6)
    .lean();
  const followedDoctors = follows.filter((f) => f.doctorId);
  const followedIds = followedDoctors.map((f) => f.doctorId._id);

  const [followingArticles, recommendedDoctors, latestArticles, careHistory, followingCount] = await Promise.all([
    followedIds.length
      ? Article.find({ authorId: { $in: followedIds }, status: "published" })
          .populate("authorId", "fullName avatar doctorProfile.specialization")
          .populate("categoryId", "name slug")
          .sort("-publishedAt")
          .limit(5)
          .lean()
      : [],
    User.find({ role: "doctor", status: "active", isDeleted: false, _id: { $nin: followedIds } })
      .sort("-createdAt")
      .limit(4)
      .select("fullName avatar doctorProfile createdAt")
      .lean(),
    Article.find({ status: "published" })
      .populate("authorId", "fullName avatar doctorProfile.specialization")
      .populate("categoryId", "name slug")
      .sort("-publishedAt")
      .limit(5)
      .lean(),
    CareStatusHistory.find({ patientId: req.user._id }).sort("-createdAt").limit(5).lean(),
    Follow.countDocuments({ patientId: req.user._id }),
  ]);

  const assignedDoctors = (patient?.patientProfile?.assignedDoctorIds || [])
    .filter((d) => d && d._id)
    .map((d) => serializeDoctor(d));

  return sendSuccess(res, {
    message: "Patient overview fetched successfully",
    data: {
      profile: patient ? serializePatient(patient) : req.user.toJSON(),
      assignedDoctors,
      careStatus: patient?.patientProfile?.careStatus || "active",
      followingCount,
      following: followedDoctors.map((f) => ({ ...f.doctorId, followedAt: f.createdAt })),
      followingArticles,
      recommendedDoctors,
      latestArticles,
      careHistory,
    },
  });
});
