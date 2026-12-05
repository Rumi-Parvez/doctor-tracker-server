import { MongoClient } from "mongodb";
import { betterAuth } from "better-auth";
import { APIError } from "better-auth/api";
import { mongodbAdapter } from "@better-auth/mongo-adapter";
import { z } from "zod";
import { User } from "../models/user.model.js";
import { env } from "../config/env.js";

const authMongoClient = new MongoClient(env.BETTER_AUTH_MONGODB_URI);
export const authDatabase = authMongoClient.db();

export async function connectAuthDatabase() {
  await authMongoClient.connect();
}

export async function disconnectAuthDatabase() {
  await authMongoClient.close();
}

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
  emailAndPassword: {
    enabled: true,
    minPasswordLength: 8,
    maxPasswordLength: 72,
    revokeSessionsOnPasswordReset: true,
  },
  socialProviders,
  trustedOrigins: [env.FRONTEND_URL, env.BETTER_AUTH_URL, "http://localhost:3000", "http://127.0.0.1:3000"],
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
