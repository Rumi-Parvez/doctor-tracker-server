import { MongoClient } from "mongodb";
import { betterAuth } from "better-auth";
import { APIError } from "better-auth/api";
import { bearer } from "better-auth/plugins";
import { mongodbAdapter } from "@better-auth/mongo-adapter";
import { z } from "zod";
import { User } from "../models/user.model.js";
import { env, isProduction } from "../config/env.js";
import { getTrustedOrigins } from "../config/cors.js";

const authMongoClient = new MongoClient(env.BETTER_AUTH_MONGODB_URI, {
  serverSelectionTimeoutMS: 15000,
  maxPoolSize: 10,
});
export const authDatabase = authMongoClient.db();

let authConnectPromise = globalThis.__dtAuthMongoPromise || null;

export async function connectAuthDatabase() {
  if (!authConnectPromise) {
    authConnectPromise = authMongoClient.connect().catch((error) => {
      authConnectPromise = null;
      globalThis.__dtAuthMongoPromise = null;
      throw error;
    });
    globalThis.__dtAuthMongoPromise = authConnectPromise;
  }
  return authConnectPromise;
}

export async function disconnectAuthDatabase() {
  authConnectPromise = null;
  globalThis.__dtAuthMongoPromise = null;
  await authMongoClient.close();
}

const isHttpsDeployment = isProduction || env.BETTER_AUTH_URL.startsWith("https://");

const socialProviders =
  env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET
    ? {
        google: {
          clientId: env.GOOGLE_CLIENT_ID,
          clientSecret: env.GOOGLE_CLIENT_SECRET,
        },
      }
    : {};

export const auth = betterAuth({
  appName: "Doctor Tracker",
  baseURL: env.BETTER_AUTH_URL,
  basePath: "/api/auth",
  secret: env.BETTER_AUTH_SECRET,
  database: mongodbAdapter(authDatabase, { client: authMongoClient, transaction: false }),
  plugins: [bearer()],
  emailAndPassword: {
    enabled: true,
    minPasswordLength: 8,
    maxPasswordLength: 72,
    revokeSessionsOnPasswordReset: true,
  },
  socialProviders,
  trustedOrigins: getTrustedOrigins,
  advanced: {
    useSecureCookies: isHttpsDeployment,
    defaultCookieAttributes: isHttpsDeployment
      ? {
          sameSite: "none",
          secure: true,
          httpOnly: true,
          partitioned: true,
        }
      : {
          sameSite: "lax",
          httpOnly: true,
        },
  },
  user: {
    additionalFields: {
      role: {
        type: "string",
        required: true,
        input: true,
        defaultValue: "patient",
        validator: { input: z.enum(["patient", "doctor"]) },
      },
      phone: {
        type: "string",
        required: false,
        input: true,
        defaultValue: "",
      },
    },
  },
  databaseHooks: {
    user: {
      create: {
        before: async (user) => {
          const existing = await User.exists({ email: user.email });
          if (existing) {
            throw new APIError("CONFLICT", {
              message: "An account with this email already exists. Contact an administrator.",
            });
          }
        },
        after: async (user) => {
          const role = user.role === "doctor" ? "doctor" : "patient";
          await User.create({
            authId: user.id,
            fullName: user.name,
            email: user.email,
            phone: user.phone || "",
            avatar: user.image || "",
            role,
            status: "active",
            ...(role === "doctor"
              ? { doctorProfile: {} }
              : { patientProfile: { careStatus: "active", assignedDoctorIds: [] } }),
          });
        },
      },
      update: {
        before: async (user) => {
          if (Object.hasOwn(user, "role")) return false;
        },
      },
    },
    session: {
      create: {
        before: async (session) => {
          const profile = await User.findOne({ authId: session.userId }).select("status isDeleted").lean();
          if (!profile) return;
          if (profile.isDeleted) {
            throw new APIError("FORBIDDEN", { message: "Account not found. Contact an administrator." });
          }
          if (profile.status === "suspended") {
            throw new APIError("FORBIDDEN", { message: "This account is suspended. Contact the administrator." });
          }
          if (profile.status === "pending") {
            throw new APIError("FORBIDDEN", { message: "This account is pending approval." });
          }
        },
        after: async (session) => {
          await User.updateOne({ authId: session.userId }, { $set: { lastLoginAt: new Date() } });
        },
      },
    },
  },
});
