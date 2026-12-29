import { prisma } from "../config/prisma.js";

export async function writeAudit({ req, action, resourceType, resourceId = null, branchId = null, description, metadata = null }) {
  try {
    await prisma.auditLog.create({
      data: {
        actorId: req?.auth?.id ?? null,
        actorRole: req?.auth?.role ?? null,
        action,
        resourceType,
        resourceId: resourceId ? String(resourceId) : null,
        branchId: branchId || null,
        description: description || action,
        metadata: metadata ?? undefined,
        requestId: req?.id || null,
        ipAddress: req?.ip || null,
      },
    });
  } catch (error) {
    console.error("[audit] failed to write audit log", action, error.message);
  }
}
