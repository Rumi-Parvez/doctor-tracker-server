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

export const allowedOrigins = Array.from(
  new Set(
    [
      ...splitOrigins(env.FRONTEND_URL),
      ...splitOrigins(env.CORS_ORIGINS),
      "https://carepoint-three-pi.vercel.app",
      "https://doctor-tracker-xi-seven.vercel.app",
      "http://localhost:3000",
      "http://127.0.0.1:3000",
    ].filter(Boolean)
  )
);

export function isAllowedOrigin(origin) {
  if (!origin) return true;
  return allowedOrigins.includes(normalizeOrigin(origin));
}

export const corsOptions = {
  origin(origin, callback) {
    if (isAllowedOrigin(origin)) return callback(null, true);
    return callback(new ApiError(403, `Origin ${origin} is not allowed by CORS`));
  },
  credentials: true,
  methods: ["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization", "X-Requested-With", "X-Request-Id", "Idempotency-Key"],
  exposedHeaders: ["X-Request-Id"],
};
