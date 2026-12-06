import { Router } from "express";
import { optionalAuth, requireAuth } from "../../auth/authMiddleware.js";
import { requireRole } from "../../auth/roleMiddleware.js";
import { validate } from "../../middlewares/validate.middleware.js";
import {
  addDoctorPatient,
  createDoctor,
  deleteDoctor,
  getDoctor,
  getDoctorArticles,
  getDoctorFollowers,
  getDoctorPatients,
  getMyDoctorProfile,
  listDoctors,
  removeDoctorPatient,
  updateDoctor,
} from "./doctor.controller.js";
import { addDoctorPatientSchema, createDoctorSchema, updateDoctorSchema } from "./doctor.validation.js";

const router = Router();

router.get("/", optionalAuth, listDoctors);
router.get("/me/profile", requireAuth, requireRole("doctor"), getMyDoctorProfile);
router.get("/:id", optionalAuth, getDoctor);
router.post("/", requireAuth, requireRole("admin"), validate(createDoctorSchema), createDoctor);
router.patch("/:id", requireAuth, requireRole("admin", "doctor"), validate(updateDoctorSchema), updateDoctor);
router.delete("/:id", requireAuth, requireRole("admin"), deleteDoctor);
router.get("/:id/patients", requireAuth, requireRole("admin", "doctor"), getDoctorPatients);
router.post("/:id/patients", requireAuth, requireRole("admin"), validate(addDoctorPatientSchema), addDoctorPatient);
router.delete("/:id/patients/:patientId", requireAuth, requireRole("admin"), removeDoctorPatient);
router.get("/:id/articles", optionalAuth, getDoctorArticles);
router.get("/:id/followers", requireAuth, requireRole("admin", "doctor"), getDoctorFollowers);

export default router;
