import { Activity } from "../models/activity.model.js";

export async function logActivity({ actor, actorId, actorRole, action, targetType, targetId, description }) {
  try {
    await Activity.create({
      actorId: actorId || actor?._id,
      actorRole: actorRole || actor?.role,
      action,
      targetType,
      targetId,
      description,
    });
  } catch (error) {
    console.error("[activity] failed to log", action, error.message);
  }
}
