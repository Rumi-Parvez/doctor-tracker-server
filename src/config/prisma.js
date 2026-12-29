import { PrismaClient } from "@prisma/client";

const globalForPrisma = globalThis;

export const prisma =
  globalForPrisma.__carepointPrisma ||
  new PrismaClient({
    log: process.env.NODE_ENV === "development" ? ["warn", "error"] : ["error"],
  });

// Cache on globalThis in all environments (prevents exhausting Supabase pooler on Vercel warm starts)
globalForPrisma.__carepointPrisma = prisma;

export default prisma;
