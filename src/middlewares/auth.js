import { prisma } from "../config/prisma.js";
import { extractToken, verifyToken } from "../utils/auth.js";
import { ApiError } from "../utils/api-response.js";
import { can, BRANCH_BOUND_ROLES } from "../config/permissions.js";

const userInclude = {
  branch: { select: { id: true, name: true, code: true } },
  patient: { select: { id: true, patientCode: true, branchId: true } },
  doctor: {
    select: {
      id: true,
      doctorCode: true,
      specializationId: true,
      isActive: true,
      assignments: { where: { isActive: true }, select: { branchId: true } },
    },
  },
};

export async function loadUserFromToken(token, { allowSocket = false } = {}) {
  if (!token) return null;
  let payload;
  try {
    payload = verifyToken(token);
  } catch {
    return null;
  }
  if (!payload?.sub) return null;
  if (payload.typ === "socket" && !allowSocket) return null;
  if (payload.typ !== "access" && payload.typ !== "socket") return null;

  const user = await prisma.user.findUnique({ where: { id: payload.sub }, include: userInclude });
  if (!user) return null;
  return user;
}

export function buildAuthContext(user) {
  return {
    id: user.id,
    role: user.role,
    email: user.email,
    fullName: user.fullName,
    branchId: user.branchId ?? null,
    patientId: user.patient?.id ?? null,
    doctorId: user.doctor?.id ?? null,
    doctorBranchIds: user.doctor?.assignments?.map((a) => a.branchId) ?? [],
    user,
  };
}

export async function authenticate(req, _res, next) {
  try {
    const token = extractToken(req);
    const user = await loadUserFromToken(token);
    if (!user) throw new ApiError(401, "Authentication required. Please sign in.");
    if (user.status !== "ACTIVE") throw new ApiError(403, "Your account is not active. Contact an administrator.");
    req.user = user;
    req.auth = buildAuthContext(user);
    next();
  } catch (err) {
    next(err);
  }
}

export async function optionalAuth(req, _res, next) {
  try {
    const token = extractToken(req);
    if (token) {
      const user = await loadUserFromToken(token);
      if (user && user.status === "ACTIVE") {
        req.user = user;
        req.auth = buildAuthContext(user);
      }
    }
    next();
  } catch {
    next();
  }
}

export function requireRoles(...roles) {
  return (req, _res, next) => {
    if (!req.auth) return next(new ApiError(401, "Authentication required"));
    if (!roles.includes(req.auth.role)) {
      return next(new ApiError(403, "You do not have permission to perform this action"));
    }
    next();
  };
}

export function requirePermission(permission) {
  return (req, _res, next) => {
    if (!req.auth) return next(new ApiError(401, "Authentication required"));
    if (!can(req.auth.role, permission)) {
      return next(new ApiError(403, `Missing permission: ${permission}`));
    }
    next();
  };
}

export function isBranchRole(role) {
  return BRANCH_BOUND_ROLES.includes(role);
}

export function canAccessBranch(auth, branchId) {
  if (!branchId) return false;
  if (auth.role === "SUPER_ADMIN") return true;
  if (auth.role === "DOCTOR") return auth.doctorBranchIds.includes(branchId);
  if (auth.role === "PATIENT") return true;
  return auth.branchId === branchId;
}

export function assertBranchAccess(auth, branchId) {
  if (!canAccessBranch(auth, branchId)) {
    throw new ApiError(403, "You do not have access to this branch");
  }
}

/**
 * Resolve branch scope for list endpoints.
 * - SUPER_ADMIN: optional query branchId
 * - branch-bound roles: forced to own branch (cannot query another branch)
 * - DOCTOR: optional assigned branchId, otherwise all assigned branches (doctorId scope comes from caller)
 */
export function resolveBranchScope(req, { requireBranch = false } = {}) {
  const auth = req.auth;
  const requested = typeof req.query.branchId === "string" && req.query.branchId.trim() ? req.query.branchId.trim() : null;

  if (auth.role === "SUPER_ADMIN") {
    return { branchId: requested || null, branchIds: requested ? [requested] : null };
  }
  if (auth.role === "DOCTOR") {
    if (requested) {
      assertBranchAccess(auth, requested);
      return { branchId: requested, branchIds: [requested] };
    }
    return { branchId: null, branchIds: auth.doctorBranchIds };
  }
  if (auth.role === "PATIENT") {
    return { branchId: requested, branchIds: requested ? [requested] : null };
  }
  // branch-bound staff
  if (!auth.branchId) {
    if (requireBranch) throw new ApiError(403, "Your account is not assigned to a branch");
    return { branchId: null, branchIds: [] };
  }
  if (requested && requested !== auth.branchId) {
    throw new ApiError(403, "You can only access data for your assigned branch");
  }
  return { branchId: auth.branchId, branchIds: [auth.branchId] };
}
