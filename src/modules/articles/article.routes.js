import { Router } from "express";
import { optionalAuth, requireAuth } from "../../auth/authMiddleware.js";
import { requireRole } from "../../auth/roleMiddleware.js";
import { validate } from "../../middlewares/validate.middleware.js";
import {
  approveArticle,
  createArticle,
  deleteArticle,
  getArticleBySlug,
  getMyArticles,
  listArticles,
  rejectArticle,
  submitArticle,
  unpublishArticle,
  updateArticle,
} from "./article.controller.js";
import {
  approveArticleSchema,
  createArticleSchema,
  rejectArticleSchema,
  updateArticleSchema,
} from "./article.validation.js";

const router = Router();

router.get("/", optionalAuth, listArticles);
router.get("/:slug", optionalAuth, getArticleBySlug);
router.post("/", requireAuth, requireRole("doctor"), validate(createArticleSchema), createArticle);
router.patch("/:id", requireAuth, requireRole("doctor", "admin"), validate(updateArticleSchema), updateArticle);
router.delete("/:id", requireAuth, requireRole("doctor", "admin"), deleteArticle);
router.patch("/:id/submit", requireAuth, requireRole("doctor"), submitArticle);
router.patch("/:id/approve", requireAuth, requireRole("admin"), validate(approveArticleSchema), approveArticle);
router.patch("/:id/reject", requireAuth, requireRole("admin"), validate(rejectArticleSchema), rejectArticle);
router.patch("/:id/unpublish", requireAuth, requireRole("admin"), unpublishArticle);

export const doctorArticleRouter = Router();
doctorArticleRouter.get("/me/articles", requireAuth, requireRole("doctor"), getMyArticles);

export default router;
