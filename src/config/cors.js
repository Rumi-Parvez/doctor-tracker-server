import { env } from "./env.js";
import { ApiError } from "../utils/api-response.js";

export function normalizeOrigin(origin) {
  return origin ? String(origin).trim().replace(/\/+$/, "") : "";
}

function splitOrigins(value) {
  if (!value) return [];
  return String(value)
    .split(",")
    .map(normalizeOrigin)
    .filter(Boolean);
}

const staticAllowedOrigins = Array.from(
  new Set([
    ...splitOrigins(env.FRONTEND_URL),
    ...splitOrigins(env.CORS_ORIGINS),
    normalizeOrigin(env.BETTER_AUTH_URL),
    process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : "",
    process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : "",
    "http://localhost:3000",
    "http://127.0.0.1:3000",
  ].filter(Boolean))
);

const vercelAppOriginPattern = /^https:\/\/doctor-tracker(?:-[a-z0-9-]+)*\.vercel\.app$/i;
const localhostOriginPattern = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i;

export function isAllowedOrigin(origin) {
  if (!origin) return true;
  const normalized = normalizeOrigin(origin);
  if (staticAllowedOrigins.includes(normalized)) return true;
  if (vercelAppOriginPattern.test(normalized)) return true;
  if (localhostOriginPattern.test(normalized)) return true;
  return false;
}

export function getTrustedOrigins(request) {
  const dynamicOrigins = [...staticAllowedOrigins];
  const reqOrigin = request?.headers?.get?.("origin");
  if (reqOrigin && isAllowedOrigin(reqOrigin)) {
    dynamicOrigins.push(normalizeOrigin(reqOrigin));
  }
  return Array.from(new Set(dynamicOrigins));
}

export const corsOptions = {
  origin(origin, callback) {
    if (isAllowedOrigin(origin)) {
      return callback(null, true);
    }
    return callback(new ApiError(403, `Origin ${origin} is not allowed by CORS`));
  },
  credentials: true,
  methods: ["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization", "X-Requested-With"],
  exposedHeaders: ["set-auth-token"],
};

export { staticAllowedOrigins as allowedOrigins };
