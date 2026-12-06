import express from "express";
import cors from "cors";
import helmet from "helmet";
import morgan from "morgan";
import mongoose from "mongoose";
import { toNodeHandler } from "better-auth/node";
import { corsOptions } from "./config/cors.js";
import { connectDatabase } from "./config/database.js";
import { env, isProduction } from "./config/env.js";
import { auth, connectAuthDatabase } from "./auth/auth.js";
import { apiLimiter } from "./middlewares/rate-limit.middleware.js";
import { errorHandler, notFoundHandler } from "./middlewares/error.middleware.js";
import authRoutes from "./modules/auth/authRoutes.js";
import doctorRoutes from "./modules/doctors/doctor.routes.js";
import patientRoutes from "./modules/patients/patient.routes.js";
import { doctorFollowRouter, patientFollowRouter } from "./modules/follows/follow.routes.js";
import articleRoutes, { doctorArticleRouter } from "./modules/articles/article.routes.js";
import categoryRoutes from "./modules/categories/category.routes.js";
import userRoutes from "./modules/users/user.routes.js";
import activityRoutes from "./modules/activities/activity.routes.js";
import analyticsRoutes from "./modules/analytics/analytics.routes.js";

const app = express();

app.set("trust proxy", 1);
app.use(helmet({ crossOriginResourcePolicy: { policy: "cross-origin" } }));
app.use(cors(corsOptions));
app.use(morgan(isProduction ? "combined" : "dev"));

app.get("/", (_req, res) => {
  res.json({
    success: true,
    message: "Doctor Tracker API is running",
    health: "/health",
  });
});

app.get("/favicon.ico", (_req, res) => {
  res.status(204).end();
});

app.get("/health", (_req, res) => {
  res.json({
    success: true,
    message: "Doctor Tracker API is healthy",
    data: {
      uptime: process.uptime(),
      database: mongoose.connection.readyState === 1 ? "connected" : "idle",
    },
  });
});

// Vercel serverless functions import app directly without running server.js bootstrap().
app.use(async (_req, _res, next) => {
  try {
    await Promise.all([connectDatabase(), connectAuthDatabase()]);
    next();
  } catch (error) {
    next(error);
  }
});

app.all("/api/auth", toNodeHandler(auth));
app.all("/api/auth/*splat", toNodeHandler(auth));
app.use(express.json({ limit: "1mb" }));
app.use(express.urlencoded({ extended: true, limit: "1mb" }));

app.use("/api/v1", apiLimiter);
app.use("/api/v1/auth", authRoutes);
app.use("/api/v1/doctors", doctorFollowRouter);
app.use("/api/v1/doctors", doctorRoutes);
app.use("/api/v1/patients", patientFollowRouter);
app.use("/api/v1/patients", patientRoutes);
app.use("/api/v1/articles", articleRoutes);
app.use("/api/v1/doctor", doctorArticleRouter);
app.use("/api/v1/users", userRoutes);
app.use("/api/v1/categories", categoryRoutes);
app.use("/api/v1/activities", activityRoutes);
app.use("/api/v1/analytics", analyticsRoutes);

app.use(notFoundHandler);
app.use(errorHandler);

export default app;
