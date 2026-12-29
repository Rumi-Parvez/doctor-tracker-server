import { Prisma } from "@prisma/client";
import { ZodError } from "zod";
import { ApiError } from "../utils/api-response.js";
import { isProduction } from "../config/env.js";

export function notFoundHandler(req, _res, next) {
  next(new ApiError(404, `Route not found: ${req.method} ${req.originalUrl}`));
}

function prismaErrorInfo(err) {
  const text = `${err?.message || ""}`;
  if (text.includes("Appointment_doctor_no_overlap") || text.includes("SlotReservation_doctor_no_overlap") || text.includes("23P01")) {
    return { statusCode: 409, message: "This slot is already booked or held. Please choose another time.", code: "SLOT_TAKEN" };
  }
  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === "P2002") {
      const target = Array.isArray(err.meta?.target) ? err.meta.target.join(", ") : err.meta?.target || "field";
      const field = String(target).split(",")[0].trim();
      return { statusCode: 409, message: `A record with this ${field} already exists`, errors: [{ field, message: "Already exists" }] };
    }
    if (err.code === "P2025") return { statusCode: 404, message: "Record not found" };
    if (err.code === "P2003") return { statusCode: 409, message: "This record is referenced by other data and cannot be modified" };
    if (err.code === "P2011" || err.code === "P2012") return { statusCode: 422, message: "Missing required field" };
    if (err.code === "P2023") return { statusCode: 400, message: "Invalid identifier format" };
  }
  if (err instanceof Prisma.PrismaClientValidationError) {
    return { statusCode: 400, message: "Invalid request data" };
  }
  return null;
}

export function errorHandler(err, _req, res, _next) {
  let statusCode = err.statusCode || 500;
  let message = err.message || "Internal server error";
  let errors = err.errors || null;
  let code = err.code || null;

  if (err instanceof ZodError) {
    statusCode = 422;
    message = "Validation failed";
    errors = err.issues.map((issue) => ({ field: issue.path.join("."), message: issue.message }));
  } else {
    const info = prismaErrorInfo(err);
    if (info) {
      statusCode = info.statusCode;
      message = info.message;
      errors = info.errors || null;
      code = info.code || code;
    } else if (err.type === "entity.parse.failed") {
      statusCode = 400;
      message = "Invalid JSON body";
    }
  }

  if (statusCode >= 500) console.error("[error]", err);

  res.status(statusCode).json({
    success: false,
    message,
    ...(code ? { code } : {}),
    errors,
    ...(isProduction ? {} : { stack: statusCode >= 500 ? err.stack : undefined }),
  });
}
