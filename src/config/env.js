import "dotenv/config";
import { z } from "zod";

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
  ADMIN_EMAIL: z.string().email().default("admin@doctortracker.com"),
  ADMIN_PASSWORD: z.string().min(8, "ADMIN_PASSWORD must be at least 8 characters").default("change-this-admin-password"),
  ADMIN_NAME: z.string().default("Platform Admin"),
});

const parsed = schema.safeParse({
  ...process.env,
  MONGODB_URI: process.env.MONGODB_URI || process.env.MONGODB_CLIENT_URL,
  BETTER_AUTH_MONGODB_URI: process.env.BETTER_AUTH_MONGODB_URI || process.env.MONGODB_CLIENT_URI,
});

if (!parsed.success) {
  console.error("Invalid environment configuration:");
  for (const issue of parsed.error.issues) {
    console.error(` - ${issue.path.join(".")}: ${issue.message}`);
  }
  process.exit(1);
}

export const env = parsed.data;
export const isProduction = env.NODE_ENV === "production";
