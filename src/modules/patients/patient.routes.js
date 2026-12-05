import { Router } from "express";
import { requireAuth } from "../../auth/authMiddleware.js";
import { requireRole } from "../../auth/roleMiddleware.js";
import { validate } from "../../middlewares/validate.middleware.js";
import {
  createPatient,
  deletePatient,
  getCareHistory,
  getMyPatient,
  getPatient,
  listPatients,
  updateCareStatus,
  updateMyPatient,
  updatePatient,
} from "./patient.controller.js";
import {
  createPatientSchema,
  updateCareStatusSchema,
  updateMyPatientSchema,
  updatePatientSchema,
} from "./patient.validation.js";

const router = Router();

router.use(requireAuth);

router.get("/", requireRole("admin"), listPatients);
router.post("/", requireRole("admin"), validate(createPatientSchema), createPatient);
router.get("/me", requireRole("patient"), getMyPatient);
router.patch("/me", requireRole("patient"), validate(updateMyPatientSchema), updateMyPatient);
router.get("/:id", getPatient);
router.patch("/:id", requireRole("admin", "doctor"), validate(updatePatientSchema), updatePatient);
router.delete("/:id", requireRole("admin"), deletePatient);
router.patch("/:id/care-status", requireRole("admin", "doctor"), validate(updateCareStatusSchema), updateCareStatus);
router.get("/:id/history", getCareHistory);

export default router;
