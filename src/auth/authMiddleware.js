import { User } from "../models/user.model.js";
import { ApiError } from "../utils/api-response.js";
import { asyncHandler } from "../utils/async-handler.js";
import { fromNodeHeaders } from "better-auth/node";
import { auth } from "./auth.js";

async function getSessionUser(req) {
  const session = await auth.api.getSession({ headers: fromNodeHeaders(req.headers) });
  if (!session?.user) return null;
  return User.findOne({ authId: session.user.id, isDeleted: false });
}

export const requireAuth = asyncHandler(async (req, _res, next) => {
  const user = await getSessionUser(req);
  if (!user) throw new ApiError(401, "Account not found");
  if (user.status === "suspended") throw new ApiError(403, "This account is suspended. Contact the administrator.");
  if (user.status === "pending") throw new ApiError(403, "This account is pending approval.");

  req.user = user;
  next();
});

export const optionalAuth = asyncHandler(async (req, _res, next) => {
  const user = await getSessionUser(req);
  if (user && user.status === "active") req.user = user;
  next();
});
