import { prisma } from "../config/prisma.js";
import { emitToRoom } from "../realtime/socket.js";

/**
 * Persist a notification, record simulated delivery channels, and push it in realtime.
 */
export async function notify({ userId, title, message, type = "INFO", resourceType = null, resourceId = null, channels = ["IN_APP"] }) {
  if (!userId) return null;
  try {
    const notification = await prisma.notification.create({
      data: {
        userId,
        title,
        message,
        type,
        resourceType,
        resourceId: resourceId ? String(resourceId) : null,
        deliveries: {
          create: (channels.length ? channels : ["IN_APP"]).map((channel) => ({
            channel,
            status: channel === "IN_APP" ? "SENT" : "QUEUED",
            sentAt: channel === "IN_APP" ? new Date() : null,
          })),
        },
      },
    });
    emitToRoom(`user:${userId}`, "notification:new", {
      id: notification.id,
      title,
      message,
      type,
      resourceType,
      resourceId,
      createdAt: notification.createdAt,
    });
    return notification;
  } catch (error) {
    console.error("[notify] failed", error.message);
    return null;
  }
}

export async function notifyMany(userIds, payload) {
  const unique = [...new Set(userIds.filter(Boolean))];
  return Promise.all(unique.map((userId) => notify({ userId, ...payload })));
}
