import { Router } from "express";
import { z } from "zod";
import { prisma } from "../config/prisma.js";
import { authenticate, requireRoles, canAccessBranch } from "../middlewares/auth.js";
import { validate, parsePagination, buildMeta } from "../middlewares/validate.js";
import { ApiError, asyncHandler, sendSuccess } from "../utils/api-response.js";
import { dateStrToUtcDate, zonedDateTimeToUtc, utcDateToDateStr, addDaysStr, formatInTz } from "../utils/time.js";
import { writeAudit } from "../services/audit.service.js";
import { notify } from "../services/notification.service.js";

const router = Router();

router.use(authenticate, requireRoles("SUPER_ADMIN", "BRANCH_MANAGER", "DOCTOR"));

router.get("/", asyncHandler(async (req, res) => {
  const { page, limit, skip } = parsePagination(req.query);
  const where = {};
  if (req.auth.role === "DOCTOR") where.doctorId = req.auth.doctorId;
  if (req.auth.role === "BRANCH_MANAGER") {
    where.doctor = { assignments: { some: { branchId: req.auth.branchId, isActive: true } } };
  }
  if (req.query.status) where.status = String(req.query.status);
  const [items, total] = await Promise.all([
    prisma.doctorLeave.findMany({
      where,
      include: {
        doctor: { include: { user: { select: { id: true, fullName: true, avatar: true } }, specialization: true } },
        branch: { select: { id: true, name: true, code: true } },
        requestedBy: { select: { id: true, fullName: true } },
        reviewedBy: { select: { id: true, fullName: true } },
      },
      orderBy: { createdAt: "desc" },
      skip,
      take: limit,
    }),
    prisma.doctorLeave.count({ where }),
  ]);
  sendSuccess(res, { data: items, meta: buildMeta({ page, limit, total }) });
}));

router.patch("/:id", validate({
  body: z.object({
    status: z.enum(["APPROVED", "REJECTED"]),
    note: z.string().trim().max(500).optional().default(""),
  }),
}), asyncHandler(async (req, res) => {
  const leave = await prisma.doctorLeave.findUnique({
    where: { id: req.params.id },
    include: {
      doctor: { include: { user: { select: { id: true, fullName: true } }, assignments: { where: { isActive: true } } } },
      branch: true,
    },
  });
  if (!leave) throw new ApiError(404, "Leave request not found");
  if (req.auth.role === "BRANCH_MANAGER") {
    const assigned = leave.doctor.assignments.some((a) => a.branchId === req.auth.branchId);
    if (!assigned || (leave.branchId && leave.branchId !== req.auth.branchId)) {
      throw new ApiError(403, "You can only review leave requests for doctors in your branch");
    }
  }
  if (leave.status !== "PENDING") throw new ApiError(409, `Leave request has already been ${leave.status.toLowerCase()}`);

  const updated = await prisma.doctorLeave.update({
    where: { id: leave.id },
    data: { status: req.body.status, reviewedById: req.auth.id, reviewedAt: new Date() },
    include: { doctor: { include: { user: { select: { id: true, fullName: true } } } }, branch: true },
  });

  await writeAudit({
    req,
    action: req.body.status === "APPROVED" ? "LEAVE_APPROVED" : "LEAVE_REJECTED",
    resourceType: "DoctorLeave",
    resourceId: leave.id,
    branchId: leave.branchId,
    description: `Leave ${leave.id} ${req.body.status.toLowerCase()} for Dr. ${leave.doctor.user.fullName}`,
    metadata: { note: req.body.note },
  });

  await notify({
    userId: leave.doctor.userId,
    title: `Leave request ${req.body.status.toLowerCase()}`,
    message: `Your leave request (${utcDateToDateStr(leave.startDate)} to ${utcDateToDateStr(leave.endDate)}) was ${req.body.status.toLowerCase()}.${req.body.note ? ` Note: ${req.body.note}` : ""}`,
    type: "SCHEDULE",
    resourceType: "doctor_leave",
    resourceId: leave.id,
  });

  let affectedAppointments = 0;
  if (req.body.status === "APPROVED") {
    const tz = leave.branch?.timezone || "Asia/Dhaka";
    const startStr = utcDateToDateStr(leave.startDate);
    const endStr = utcDateToDateStr(leave.endDate);
    const rangeStart = zonedDateTimeToUtc(startStr, "00:00", tz);
    const rangeEnd = zonedDateTimeToUtc(addDaysStr(endStr, 1), "00:00", tz);
    const affected = await prisma.appointment.findMany({
      where: {
        doctorId: leave.doctorId,
        startsAt: { gte: rangeStart, lt: rangeEnd },
        status: { in: ["PENDING", "CONFIRMED"] },
        ...(leave.branchId ? { branchId: leave.branchId } : {}),
      },
      include: { patient: { include: { user: { select: { id: true } } } }, branch: true },
    });
    affectedAppointments = affected.length;
    for (const appt of affected) {
      const local = formatInTz(appt.startsAt, appt.branch.timezone);
      await notify({
        userId: appt.patient.user.id,
        title: "Doctor unavailable — please reschedule",
        message: `Dr. ${leave.doctor.user.fullName} is on approved leave. Your appointment ${appt.appointmentCode} on ${local} at ${appt.branch.name} needs to be rescheduled. Please contact the branch or reschedule from your portal.`,
        type: "APPOINTMENT",
        resourceType: "appointment",
        resourceId: appt.id,
        channels: ["IN_APP", "EMAIL"],
      });
    }
  }

  sendSuccess(res, {
    message: `Leave request ${req.body.status.toLowerCase()}`,
    data: updated,
    meta: { affectedAppointments },
  });
}));

export default router;
