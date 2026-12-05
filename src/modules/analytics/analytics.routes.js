import { Router } from "express";
import { requireAuth } from "../../auth/authMiddleware.js";
import { requireRole } from "../../auth/roleMiddleware.js";
import {
  adminAccountStatus,
  adminArticleStats,
  adminOverview,
  adminPatientsPerDoctor,
  adminRecent,
  adminRegistrations,
  adminSpecializations,
  doctorOverview,
  patientOverview,
} from "./analytics.controller.js";

const router = Router();
router.use(requireAuth);

router.get("/admin/overview", requireRole("admin"), adminOverview);
router.get("/admin/registrations", requireRole("admin"), adminRegistrations);
router.get("/admin/patients-per-doctor", requireRole("admin"), adminPatientsPerDoctor);
router.get("/admin/specializations", requireRole("admin"), adminSpecializations);
router.get("/admin/articles", requireRole("admin"), adminArticleStats);
router.get("/admin/account-status", requireRole("admin"), adminAccountStatus);
router.get("/admin/recent", requireRole("admin"), adminRecent);

router.get("/doctor/overview", requireRole("doctor"), doctorOverview);
router.get("/patient/overview", requireRole("patient"), patientOverview);

export default router;
