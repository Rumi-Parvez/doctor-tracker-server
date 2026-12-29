import "dotenv/config";
import { z } from "zod";

function normalizeUrl(value) {
  return value ? String(value).trim().replace(/\/+$/, "") : "";
}

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(5000),
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  JWT_SECRET: z.string().min(16, "JWT_SECRET must be at least 16 characters"),
  JWT_EXPIRES_IN: z.string().default("8h"),
  FRONTEND_URL: z.string().default("http://localhost:3000"),
  CORS_ORIGINS: z.string().optional().default(""),
  HOLD_TTL_MINUTES: z.coerce.number().int().positive().default(5),
  ADMIN_NAME: z.string().default("Platform Admin"),
  ADMIN_EMAIL: z.string().email().default("admin@careguid.com"),
  ADMIN_PASSWORD: z.string().min(8).default("Admin@12345"),
  GEMINI_API_KEY: z.string().optional().default(""),
  GEMINI_MODEL: z.string().optional().default("gemini-helium"),
  OPENAI_API_KEY: z.string().optional().default(""),
  OPENAI_MODEL: z.string().optional().default("gpt-4o-mini"),
});

const parsed = schema.safeParse({
  ...process.env,
  FRONTEND_URL: normalizeUrl(process.env.FRONTEND_URL || "http://localhost:3000"),
});

if (!parsed.success) {
  console.error("Invalid environment configuration:");
  for (const issue of parsed.error.issues) {
    console.error(` - ${issue.path.join(".")}: ${issue.message}`);
  }
  if (process.env.NODE_ENV === "production") {
    throw new Error("Invalid environment configuration");
  }
  process.exit(1);
}

export const env = parsed.data;
export const isProduction = env.NODE_ENV === "production";
