import { Router } from "express";
import { prisma } from "../config/prisma.js";
import { asyncHandler, sendSuccess, ApiError } from "../utils/api-response.js";
import { getDayAvailability, getMonthAvailability } from "../services/availability.service.js";
import { expireReservations } from "../services/appointment.service.js";

const router = Router();

async function resolveBranchId(doctorId, branchId) {
  if (branchId) return branchId;
  const first = await prisma.doctorBranchAssignment.findFirst({
    where: { doctorId, isActive: true, branch: { isActive: true } },
    orderBy: { createdAt: "asc" },
  });
  if (!first) throw new ApiError(404, "Doctor has no active branch assignment");
  return first.branchId;
}

router.get("/doctors/:doctorId/slots", asyncHandler(async (req, res) => {
  const { doctorId } = req.params;
  const date = String(req.query.date || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new ApiError(422, "date query (YYYY-MM-DD) is required");
  const branchId = await resolveBranchId(doctorId, req.query.branchId ? String(req.query.branchId) : null);
  await expireReservations();
  const availability = await getDayAvailability({ doctorId, branchId, date });
  sendSuccess(res, { message: "Availability loaded", data: availability });
}));

router.get("/doctors/:doctorId/month", asyncHandler(async (req, res) => {
  const { doctorId } = req.params;
  const month = String(req.query.month || "");
  if (!/^\d{4}-\d{2}$/.test(month)) throw new ApiError(422, "month query (YYYY-MM) is required");
  const branchId = await resolveBranchId(doctorId, req.query.branchId ? String(req.query.branchId) : null);
  await expireReservations();
  const availability = await getMonthAvailability({ doctorId, branchId, month });
  sendSuccess(res, { message: "Monthly availability loaded", data: availability });
}));

export default router;
