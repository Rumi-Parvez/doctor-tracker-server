import { PrismaClient } from "@prisma/client";

const globalForPrisma = globalThis;

function buildDatasourceUrl() {
  const raw = process.env.DATABASE_URL || "";
  if (!raw || !process.env.VERCEL) return raw;
  try {
    const parsed = new URL(raw);
    if (parsed.hostname.endsWith(".pooler.supabase.com")) {
      // Vercel serverless functions should always use Supabase Transaction Pooler (6543)
      // to avoid hitting the 15-client Session Mode cap (EMAXCONNSESSION).
      parsed.port = "6543";
      parsed.searchParams.set("pgbouncer", "true");
      parsed.searchParams.set("connection_limit", "1");
      if (!parsed.searchParams.has("sslmode")) {
        parsed.searchParams.set("sslmode", "require");
      }
      return parsed.toString();
    }
  } catch {
    // Fall back to the original URL if parsing fails
  }
  return raw;
}

export const prisma =
  globalForPrisma.__carepointPrisma ||
  new PrismaClient({
    datasourceUrl: buildDatasourceUrl() || undefined,
    log: process.env.NODE_ENV === "development" ? ["warn", "error"] : ["error"],
  });

// Cache on globalThis in all environments (prevents exhausting Supabase pooler on Vercel warm starts)
globalForPrisma.__carepointPrisma = prisma;

export default prisma;
