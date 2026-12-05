import { Router } from "express";
import { requireAuth } from "../../auth/authMiddleware.js";
import { validate } from "../../middlewares/validate.middleware.js";
import { authConfig, me, updateMe } from "./authController.js";
import { updateProfileSchema } from "./authValidation.js";

const router = Router();

router.get("/config", authConfig);
router.get("/me", requireAuth, me);
router.patch("/me", requireAuth, validate(updateProfileSchema), updateMe);

export default router;
