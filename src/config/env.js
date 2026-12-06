import "dotenv/config";
import { z } from "zod";

function normalizeUrl(value) {
  return value ? String(value).trim().replace(/\/+$/, "") : "";
}

const vercelBaseUrl = process.env.VERCEL_PROJECT_PRODUCTION_URL
  ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
  : process.env.VERCEL_URL
    ? `https://${process.env.VERCEL_URL}`
    : "";

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(5000),
  MONGODB_URI: z.string().min(1, "MONGODB_URI is required"),
  MONGODB_DB: z.string().default("doctor_tracker"),
  BETTER_AUTH_SECRET: z.string().min(32, "BETTER_AUTH_SECRET must be at least 32 characters"),
  BETTER_AUTH_URL: z.string().url().default("http://localhost:5000"),
  BETTER_AUTH_MONGODB_URI: z.string().min(1, "BETTER_AUTH_MONGODB_URI is required"),
  GOOGLE_CLIENT_ID: z.string().optional().default(""),
  GOOGLE_CLIENT_SECRET: z.string().optional().default(""),
  FRONTEND_URL: z.string().default("http://localhost:3000"),
  CORS_ORIGINS: z.string().optional().default(""),
  ADMIN_EMAIL: z.string().email().default("admin@doctortracker.com"),
  ADMIN_PASSWORD: z.string().min(8, "ADMIN_PASSWORD must be at least 8 characters").default("change-this-admin-password"),
  ADMIN_NAME: z.string().default("Platform Admin"),
});

const mongodbUri = process.env.MONGODB_URI || process.env.MONGODB_CLIENT_URL;
const betterAuthUrl = normalizeUrl(process.env.BETTER_AUTH_URL || vercelBaseUrl || "http://localhost:5000");

const parsed = schema.safeParse({
  ...process.env,
  NODE_ENV: process.env.NODE_ENV || (process.env.VERCEL ? "production" : "development"),
  MONGODB_URI: mongodbUri,
  BETTER_AUTH_URL: betterAuthUrl,
  BETTER_AUTH_MONGODB_URI:
    process.env.BETTER_AUTH_MONGODB_URI || process.env.MONGODB_CLIENT_URI || mongodbUri,
  FRONTEND_URL: normalizeUrl(process.env.FRONTEND_URL || "http://localhost:3000"),
});

if (!parsed.success) {
  console.error("Invalid environment configuration:");
  for (const issue of parsed.error.issues) {
    console.error(` - ${issue.path.join(".")}: ${issue.message}`);
  }
  if (process.env.VERCEL) {
    throw new Error("Invalid environment configuration on Vercel");
  }
  process.exit(1);
}

export const env = parsed.data;
export const isProduction = env.NODE_ENV === "production" || Boolean(process.env.VERCEL);
