import { Router } from "express";
import { prisma } from "../config/prisma.js";
import { authenticate, requirePermission } from "../middlewares/auth.js";
import { ApiError, asyncHandler, sendSuccess } from "../utils/api-response.js";
import { addDaysStr, dateStrToUtcDate, formatInTz, todayStrInTz, zonedDateTimeToUtc } from "../utils/time.js";
import { toNumberLike } from "../utils/serializers.js";

const router = Router();

const ACTIVE_ORDER_STATUSES = ["REQUESTED", "AUTHORIZED", "SAMPLE_COLLECTED", "PROCESSING", "RESULT_ENTERED", "UNDER_REVIEW"];

/**
 * Role-aware analytics summary.
 * - SUPER_ADMIN: organization-wide, optional branchId filter
 * - BRANCH_MANAGER / ACCOUNTANT: forced to their assigned branch
 * - DOCTOR: own appointments, consultations and attributed revenue
 */
router.get("/summary", authenticate, requirePermission("analytics.read"), asyncHandler(async (req, res) => {
  const auth = req.auth;
  let branchId = null;

  if (auth.role === "SUPER_ADMIN") {
    branchId = req.query.branchId ? String(req.query.branchId) : null;
  } else if (auth.role === "DOCTOR") {
    branchId = null;
  } else {
    if (!auth.branchId) throw new ApiError(403, "Your account is not assigned to a branch");
    if (req.query.branchId && String(req.query.branchId) !== auth.branchId) {
      throw new ApiError(403, "You can only view analytics for your assigned branch");
    }
    branchId = auth.branchId;
  }

  const days = Math.min(90, Math.max(7, Number.parseInt(req.query.days, 10) || 14));
  const isDoctor = auth.role === "DOCTOR";
  const now = new Date();

  let tz = "Asia/Dhaka";
  let branch = null;
  if (branchId) {
    branch = await prisma.branch.findUnique({ where: { id: branchId }, select: { id: true, name: true, code: true, timezone: true } });
    if (!branch) throw new ApiError(404, "Branch not found");
    tz = branch.timezone || tz;
  } else {
    const org = await prisma.organization.findFirst({ select: { name: true, timezone: true } });
    tz = org?.timezone || tz;
  }

  const today = todayStrInTz(tz, now);
  const todayStart = zonedDateTimeToUtc(today, "00:00", tz);
  const tomorrowStart = zonedDateTimeToUtc(addDaysStr(today, 1), "00:00", tz);
  const monthStart = zonedDateTimeToUtc(`${today.slice(0, 8)}01`, "00:00", tz);
  const trendStartStr = addDaysStr(today, -(days - 1));
  const trendStart = zonedDateTimeToUtc(trendStartStr, "00:00", tz);
  const todayUtcDate = dateStrToUtcDate(today);

  const apptBase = {};
  if (branchId) apptBase.branchId = branchId;
  if (isDoctor) apptBase.doctorId = auth.doctorId;

  const invoiceBase = {};
  if (branchId) invoiceBase.branchId = branchId;

  // For doctors, attribute an invoice when it belongs to their appointment or their diagnostic order.
  const invoiceScope = isDoctor
    ? { OR: [{ appointment: { doctorId: auth.doctorId } }, { order: { doctorId: auth.doctorId } }] }
    : {};
  const invoiceWhere = { ...invoiceBase, ...invoiceScope };

  const orderBase = branchId ? { branchId } : {};
  if (isDoctor) orderBase.doctorId = auth.doctorId;

  const paymentRangeToday = { gte: todayStart, lt: tomorrowStart };
  const paymentRangeMonth = { gte: monthStart, lt: tomorrowStart };

  const [
    totalPatients,
    totalAppointments,
    todayAppointments,
    completedToday,
    upcomingAppointments,
    statusGroups,
    revenueTodayAgg,
    revenueMonthAgg,
    outstandingAgg,
    pendingLabOrders,
    pendingReports,
    waitingQueue,
    activeDoctors,
    completedTotalAgg,
  ] = await Promise.all([
    isDoctor
      ? prisma.appointment.findMany({ where: { doctorId: auth.doctorId }, select: { patientId: true }, distinct: ["patientId"] }).then((r) => r.length)
      : prisma.patient.count({ where: { user: { status: "ACTIVE" }, ...(branchId ? { branchId } : {}) } }),
    prisma.appointment.count({ where: apptBase }),
    prisma.appointment.count({ where: { ...apptBase, startsAt: { gte: todayStart, lt: tomorrowStart } } }),
    prisma.appointment.count({ where: { ...apptBase, status: "COMPLETED", completedAt: { gte: todayStart, lt: tomorrowStart } } }),
    prisma.appointment.count({ where: { ...apptBase, status: { in: ["PENDING", "CONFIRMED"] }, startsAt: { gte: now } } }),
    prisma.appointment.groupBy({ by: ["status"], where: apptBase, _count: { _all: true } }),
    prisma.payment.aggregate({ where: { status: "COMPLETED", paidAt: paymentRangeToday, invoice: invoiceWhere }, _sum: { amount: true }, _count: { _all: true } }),
    prisma.payment.aggregate({ where: { status: "COMPLETED", paidAt: paymentRangeMonth, invoice: invoiceWhere }, _sum: { amount: true }, _count: { _all: true } }),
    prisma.invoice.aggregate({ where: { ...invoiceWhere, status: { in: ["UNPAID", "PARTIAL"] } }, _sum: { balance: true }, _count: { _all: true } }),
    prisma.diagnosticOrder.count({ where: { ...orderBase, status: { in: ACTIVE_ORDER_STATUSES } } }),
    prisma.medicalReport.count({ where: { ...(branchId ? { branchId } : {}), ...(isDoctor ? { doctorId: auth.doctorId } : {}), status: "UNDER_REVIEW" } }),
    prisma.queueEntry.count({ where: { ...(branchId ? { branchId } : {}), ...(isDoctor ? { doctorId: auth.doctorId } : {}), queueDate: todayUtcDate, status: "WAITING" } }),
    isDoctor
      ? Promise.resolve(1)
      : prisma.doctor.count({ where: { isActive: true, user: { status: "ACTIVE" }, ...(branchId ? { assignments: { some: { branchId, isActive: true } } } : {}) } }),
    prisma.appointment.aggregate({ where: { ...apptBase, status: "COMPLETED" }, _sum: { consultationFee: true }, _count: { _all: true } }),
  ]);

  // Trends over the selected window (bucketed in branch/org local timezone).
  const [trendAppointments, trendPayments] = await Promise.all([
    prisma.appointment.findMany({
      where: { ...apptBase, startsAt: { gte: trendStart, lt: tomorrowStart } },
      select: { startsAt: true, status: true },
    }),
    prisma.payment.findMany({
      where: { status: "COMPLETED", paidAt: { gte: trendStart, lt: tomorrowStart }, invoice: invoiceWhere },
      select: { amount: true, paidAt: true },
    }),
  ]);

  const buckets = new Map();
  for (let i = 0; i < days; i++) {
    const d = addDaysStr(trendStartStr, i);
    buckets.set(d, { date: d, appointments: 0, completed: 0, revenue: 0, payments: 0 });
  }
  for (const a of trendAppointments) {
    const key = formatInTz(a.startsAt, tz).slice(0, 10);
    const b = buckets.get(key);
    if (b) {
      b.appointments += 1;
      if (a.status === "COMPLETED") b.completed += 1;
    }
  }
  for (const p of trendPayments) {
    const key = formatInTz(p.paidAt, tz).slice(0, 10);
    const b = buckets.get(key);
    if (b) {
      b.revenue = Math.round((b.revenue + toNumberLike(p.amount)) * 100) / 100;
      b.payments += 1;
    }
  }

  // Top doctors by completed appointments.
  const doctorGroups = await prisma.appointment.groupBy({
    by: ["doctorId"],
    where: { ...apptBase, status: "COMPLETED" },
    _count: { _all: true },
    _sum: { consultationFee: true },
    orderBy: { _count: { doctorId: "desc" } },
    take: 5,
  });
  const doctorIds = doctorGroups.map((g) => g.doctorId);
  const doctorRows = doctorIds.length
    ? await prisma.doctor.findMany({
        where: { id: { in: doctorIds } },
        include: { user: { select: { fullName: true, avatar: true } }, specialization: { select: { name: true } } },
      })
    : [];
  const doctorById = new Map(doctorRows.map((d) => [d.id, d]));
  const topDoctors = doctorGroups.map((g) => {
    const d = doctorById.get(g.doctorId);
    return {
      doctorId: g.doctorId,
      fullName: d?.user?.fullName || "Doctor",
      avatar: d?.user?.avatar || "",
      specialization: d?.specialization?.name || "",
      completedAppointments: g._count._all,
      consultationRevenue: toNumberLike(g._sum.consultationFee) || 0,
    };
  });

  // Top diagnostic tests by ordered volume.
  const topTests = [];
  if (["SUPER_ADMIN", "BRANCH_MANAGER", "ACCOUNTANT"].includes(auth.role)) {
    const itemGroups = await prisma.diagnosticOrderItem.groupBy({
      by: ["testId"],
      where: { order: branchId ? { branchId } : {} },
      _count: { _all: true },
      _sum: { price: true },
      orderBy: { _count: { testId: "desc" } },
      take: 5,
    });
    const testRows = itemGroups.length
      ? await prisma.diagnosticTest.findMany({ where: { id: { in: itemGroups.map((g) => g.testId) } }, select: { id: true, code: true, name: true } })
      : [];
    const testById = new Map(testRows.map((t) => [t.id, t]));
    for (const g of itemGroups) {
      const t = testById.get(g.testId);
      topTests.push({
        testId: g.testId,
        code: t?.code || "",
        name: t?.name || "Test",
        timesOrdered: g._count._all,
        revenue: toNumberLike(g._sum.price) || 0,
      });
    }
  }

  // Branch performance comparison (super admin org-wide view only).
  let branchPerformance = [];
  if (auth.role === "SUPER_ADMIN" && !branchId) {
    const branches = await prisma.branch.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true, code: true, city: true, isActive: true } });
    branchPerformance = await Promise.all(
      branches.map(async (b) => {
        const [appointments, completed, revenueAgg, outstanding, pendingLabs] = await Promise.all([
          prisma.appointment.count({ where: { branchId: b.id } }),
          prisma.appointment.count({ where: { branchId: b.id, status: "COMPLETED" } }),
          prisma.payment.aggregate({ where: { status: "COMPLETED", paidAt: { gte: monthStart, lt: tomorrowStart }, invoice: { branchId: b.id } }, _sum: { amount: true } }),
          prisma.invoice.aggregate({ where: { branchId: b.id, status: { in: ["UNPAID", "PARTIAL"] } }, _sum: { balance: true } }),
          prisma.diagnosticOrder.count({ where: { branchId: b.id, status: { in: ACTIVE_ORDER_STATUSES } } }),
        ]);
        return {
          branchId: b.id,
          name: b.name,
          code: b.code,
          city: b.city,
          isActive: b.isActive,
          appointments,
          completed,
          revenueThisMonth: toNumberLike(revenueAgg._sum.amount) || 0,
          outstanding: toNumberLike(outstanding._sum.balance) || 0,
          pendingLabOrders: pendingLabs,
        };
      })
    );
  }

  const recentAppointments = await prisma.appointment.findMany({
    where: apptBase,
    orderBy: { createdAt: "desc" },
    take: 6,
    include: {
      patient: { include: { user: { select: { fullName: true } } } },
      doctor: { include: { user: { select: { fullName: true } } } },
      branch: { select: { id: true, name: true, code: true } },
    },
  });

  let recentActivity = [];
  if (["SUPER_ADMIN", "BRANCH_MANAGER"].includes(auth.role)) {
    recentActivity = await prisma.auditLog.findMany({
      where: branchId ? { branchId } : {},
      orderBy: { createdAt: "desc" },
      take: 8,
      include: { actor: { select: { id: true, fullName: true, role: true } } },
    });
  }

  const totalCompleted = completedTotalAgg._count._all;
  const completionRate = totalAppointments > 0 ? Math.round((totalCompleted / totalAppointments) * 1000) / 10 : 0;

  sendSuccess(res, {
    data: {
      scope: {
        role: auth.role,
        branchId,
        branchName: branch?.name || null,
        timezone: tz,
        today,
        days,
      },
      kpis: {
        totalPatients,
        totalAppointments,
        todayAppointments,
        completedToday,
        upcomingAppointments,
        waitingQueue,
        activeDoctors,
        completionRate,
        consultationRevenueTotal: toNumberLike(completedTotalAgg._sum.consultationFee) || 0,
        revenueToday: toNumberLike(revenueTodayAgg._sum.amount) || 0,
        paymentsToday: revenueTodayAgg._count._all,
        revenueThisMonth: toNumberLike(revenueMonthAgg._sum.amount) || 0,
        outstandingBalance: toNumberLike(outstandingAgg._sum.balance) || 0,
        outstandingInvoices: outstandingAgg._count._all,
        pendingLabOrders,
        pendingReports,
      },
      appointmentStatus: statusGroups.map((g) => ({ status: g.status, count: g._count._all })),
      trends: [...buckets.values()],
      topDoctors,
      topTests,
      branchPerformance,
      recentAppointments: recentAppointments.map((a) => ({
        id: a.id,
        appointmentCode: a.appointmentCode,
        startsAt: a.startsAt,
        status: a.status,
        patientName: a.patient.user.fullName,
        doctorName: a.doctor.user.fullName,
        branchName: a.branch.name,
      })),
      recentActivity: recentActivity.map((l) => ({
        id: l.id,
        action: l.action,
        description: l.description,
        actorName: l.actor?.fullName || "System",
        actorRole: l.actor?.role || null,
        createdAt: l.createdAt,
      })),
    },
  });
}));

export default router;
