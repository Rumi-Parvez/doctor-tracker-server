import crypto from "node:crypto";
import express from "express";
import helmet from "helmet";
import cors from "cors";
import cookieParser from "cookie-parser";
import morgan from "morgan";
import swaggerUi from "swagger-ui-express";
import { corsOptions } from "./config/cors.js";
import { env, isProduction } from "./config/env.js";
import { prisma } from "./config/prisma.js";
import routes from "./routes/index.js";
import { openApiSpec } from "./docs/openapi.js";
import { apiLimiter } from "./middlewares/rate-limit.middleware.js";
import { notFoundHandler, errorHandler } from "./middlewares/error.middleware.js";

export function createApp() {
  const app = express();

  app.disable("x-powered-by");
  app.set("trust proxy", 1);

  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginEmbedderPolicy: false,
      crossOriginResourcePolicy: { policy: "cross-origin" },
    })
  );
  app.use(cors(corsOptions));
  app.use(cookieParser());
  app.use(express.json({ limit: "1mb" }));
  app.use(express.urlencoded({ extended: true, limit: "1mb" }));

  app.use((req, res, next) => {
    req.id = req.header("X-Request-Id") || crypto.randomUUID();
    res.setHeader("X-Request-Id", req.id);
    next();
  });

  if (env.NODE_ENV === "development") {
    app.use(morgan("dev"));
  }

  app.get("/health", async (_req, res) => {
    try {
      await prisma.$queryRaw`SELECT 1`;
      res.json({
        success: true,
        message: "CarePoint API is healthy",
        data: { status: "ok", database: "connected", timestamp: new Date().toISOString() },
      });
    } catch {
      res.status(503).json({
        success: false,
        message: "Database unavailable",
        data: { status: "degraded", database: "disconnected", timestamp: new Date().toISOString() },
      });
    }
  });

  app.get("/api-docs.json", (_req, res) => res.json(openApiSpec));
  app.use(
    "/api-docs",
    swaggerUi.serve,
    swaggerUi.setup(openApiSpec, {
      customSiteTitle: "CarePoint API Docs",
      swaggerOptions: { persistAuthorization: true, withCredentials: true, docExpansion: "none", filter: true },
    })
  );

  app.get("/", (_req, res) => {
    res.json({
      success: true,
      message: "CarePoint Healthcare & Diagnostic Center API",
      data: {
        version: "2.0.0",
        docs: "/api-docs",
        openapi: "/api-docs.json",
        health: "/health",
        apiBase: "/api/v1",
      },
    });
  });

  app.use("/api/v1", apiLimiter, routes);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

const app = createApp();
export default app;
