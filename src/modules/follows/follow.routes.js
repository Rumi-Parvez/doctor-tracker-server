import { Router } from "express";
import { requireAuth } from "../../auth/authMiddleware.js";
import { requireRole } from "../../auth/roleMiddleware.js";
import {
  followDoctor,
  getFollowing,
  getFollowingArticles,
  getFollowStatus,
  unfollowDoctor,
} from "./follow.controller.js";

export const patientFollowRouter = Router();
patientFollowRouter.use(requireAuth);
patientFollowRouter.get("/me/following", requireRole("patient"), getFollowing);
patientFollowRouter.get("/me/following/articles", requireRole("patient"), getFollowingArticles);

export const doctorFollowRouter = Router();
doctorFollowRouter.post("/:doctorId/follow", requireAuth, requireRole("patient"), followDoctor);
doctorFollowRouter.delete("/:doctorId/follow", requireAuth, requireRole("patient"), unfollowDoctor);
doctorFollowRouter.get("/:doctorId/follow-status", requireAuth, getFollowStatus);
