import { ObjectId } from "mongodb";
import { auth, authDatabase } from "./auth.js";
import { User } from "../models/user.model.js";
import { env } from "../config/env.js";

function toAuthObjectId(authId) {
  if (!authId) return null;
  if (ObjectId.isValid(authId)) return new ObjectId(authId);
  return authId;
}

export async function createAuthAccount({ fullName, email, password, phone, avatar, role }) {
  const result = await auth.api.signUpEmail({
    body: {
      name: fullName,
      email,
      password,
      phone: phone || "",
      image: avatar || "",
      role,
    },
    headers: new Headers({ origin: env.BETTER_AUTH_URL }),
    asResponse: false,
  });

  // Admin-provisioned accounts shouldn't leave an unused login session behind.
  const authObjectId = toAuthObjectId(result.user.id);
  await authDatabase.collection("session").deleteMany({ userId: { $in: [result.user.id, authObjectId].filter(Boolean) } });

  const user = await User.findOne({ authId: result.user.id });
  if (!user) throw new Error("Better Auth created an account without a Doctor Tracker profile");
  return user;
}

export async function updateAuthRole(email, role) {
  await authDatabase.collection("user").updateOne({ email }, { $set: { role } });
}

export async function syncAuthUser(authId, { fullName, email, avatar, phone } = {}) {
  if (!authId) return;
  const updates = {};
  if (fullName !== undefined) updates.name = fullName;
  if (email !== undefined) updates.email = email;
  if (avatar !== undefined) updates.image = avatar;
  if (phone !== undefined) updates.phone = phone;
  if (!Object.keys(updates).length) return;

  const authObjectId = toAuthObjectId(authId);
  await authDatabase.collection("user").updateMany(
    { $or: [{ id: authId }, ...(authObjectId ? [{ _id: authObjectId }] : [])] },
    { $set: updates }
  );
}

export async function revokeAuthSessions(authId) {
  if (!authId) return;
  const authObjectId = toAuthObjectId(authId);
  await authDatabase.collection("session").deleteMany({
    userId: { $in: [authId, authObjectId].filter(Boolean) },
  });
}
