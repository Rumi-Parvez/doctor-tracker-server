import { Router } from "express";
import { prisma } from "../config/prisma.js";
import { asyncHandler, sendSuccess } from "../utils/api-response.js";

const router = Router();

router.get("/organization", asyncHandler(async (_req, res) => {
  const organization = await prisma.organization.findFirst({
    include: { branches: { where: { isActive: true }, orderBy: { name: "asc" } } },
  });
  sendSuccess(res, { data: organization });
}));

router.get("/specializations", asyncHandler(async (_req, res) => {
  const specializations = await prisma.specialization.findMany({
    where: { isActive: true },
    include: {
      _count: { select: { doctors: { where: { isActive: true, user: { status: "ACTIVE" } } } } },
    },
    orderBy: { name: "asc" },
  });
  sendSuccess(res, {
    data: specializations.map((s) => ({ ...s, doctorCount: s._count.doctors, _count: undefined })),
  });
}));

export default router;
