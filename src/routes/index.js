import { Router } from "express";
import authRoutes from "./auth.routes.js";
import publicRoutes from "./public.routes.js";
import branchRoutes from "./branches.routes.js";
import userRoutes from "./users.routes.js";
import doctorRoutes from "./doctors.routes.js";
import availabilityRoutes from "./availability.routes.js";
import leaveRoutes from "./leaves.routes.js";
import patientRoutes from "./patients.routes.js";
import appointmentRoutes from "./appointments.routes.js";
import queueRoutes from "./queue.routes.js";
import consultationRoutes from "./consultations.routes.js";
import diagnosticsRoutes from "./diagnostics.routes.js";
import billingRoutes from "./billing.routes.js";
import notificationRoutes from "./notifications.routes.js";
import analyticsRoutes from "./analytics.routes.js";
import auditRoutes from "./audit.routes.js";
import contentRoutes from "./content.routes.js";
import aiRoutes from "./ai.routes.js";

const router = Router();

router.use("/auth", authRoutes);
router.use("/public", publicRoutes);
router.use("/branches", branchRoutes);
router.use("/users", userRoutes);
router.use("/doctors", doctorRoutes);
router.use("/availability", availabilityRoutes);
router.use("/leaves", leaveRoutes);
router.use("/patients", patientRoutes);
router.use("/appointments", appointmentRoutes);
router.use("/queue", queueRoutes);
router.use("/consultations", consultationRoutes);
router.use("/notifications", notificationRoutes);
router.use("/analytics", analyticsRoutes);
router.use("/ai", aiRoutes);

// Routers below declare their own full resource paths.
router.use("/", diagnosticsRoutes);
router.use("/", billingRoutes);
router.use("/", auditRoutes);
router.use("/", contentRoutes);

export default router;
