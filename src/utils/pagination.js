export function getPagination(query = {}) {
  const page = Math.max(1, Number.parseInt(query.page, 10) || 1);
  const limit = Math.min(100, Math.max(1, Number.parseInt(query.limit, 10) || 10));
  return { page, limit, skip: (page - 1) * limit };
}

export function buildMeta({ page, limit, total }) {
  const totalPages = Math.max(1, Math.ceil(total / limit));
  return {
    page,
    limit,
    total,
    totalPages,
    hasNextPage: page < totalPages,
    hasPreviousPage: page > 1,
  };
}

export function buildSort(query = {}, allowedFields = [], fallback = "-createdAt") {
  const field = allowedFields.includes(query.sortBy) ? query.sortBy : null;
  if (!field) return fallback;
  return `${query.sortOrder === "asc" ? "" : "-"}${field}`;
}

export function escapeRegex(value = "") {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function parseDateRange(query = {}) {
  const now = new Date();
  const range = String(query.range || "30d");
  let start;
  let end = query.endDate ? new Date(query.endDate) : now;

  if (range === "custom" && query.startDate) {
    start = new Date(query.startDate);
  } else if (range === "7d") {
    start = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  } else if (range === "90d") {
    start = new Date(now.getTime() - 90 * 24 * 60 * 60 * 1000);
  } else if (range === "1y" || range === "year") {
    start = new Date(now.getFullYear(), 0, 1);
  } else {
    start = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
  }

  if (Number.isNaN(start.getTime())) start = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
  if (Number.isNaN(end.getTime())) end = now;
  end = new Date(end.getTime() + 24 * 60 * 60 * 1000 - 1);

  return { start, end, range };
}
