import { ApiError } from "../utils/api-response.js";

export function validate(schema, source = "body") {
  return (req, _res, next) => {
    const result = schema.safeParse(req[source]);
    if (!result.success) {
      const errors = result.error.issues.map((issue) => ({
        field: issue.path.join(".") || source,
        message: issue.message,
      }));
      return next(new ApiError(422, "Validation failed", errors));
    }
    req[source] = result.data;
    return next();
  };
}
