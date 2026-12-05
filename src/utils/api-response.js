export class ApiError extends Error {
  constructor(statusCode, message, errors = null) {
    super(message);
    this.name = "ApiError";
    this.statusCode = statusCode;
    this.errors = errors;
    this.isOperational = true;
  }
}

export function sendSuccess(res, { status = 200, message = "Request successful", data = null, meta = null } = {}) {
  return res.status(status).json({ success: true, message, data, meta });
}
