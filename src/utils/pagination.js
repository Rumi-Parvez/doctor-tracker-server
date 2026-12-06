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

export function buildCreatedAtFilter(query = {}) {
  const range = String(query.dateRange || "").trim();
  const fromRaw = query.dateFrom ? String(query.dateFrom).trim() : "";
  const toRaw = query.dateTo ? String(query.dateTo).trim() : "";
  const now = new Date();
  let start = null;
  let end = null;

  if (range === "today") {
    start = new Date(now);
    start.setUTCHours(0, 0, 0, 0);
  } else if (range === "7d") {
    start = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  } else if (range === "30d") {
    start = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
  } else if (range === "90d") {
    start = new Date(now.getTime() - 90 * 24 * 60 * 60 * 1000);
  } else if (range === "1y" || range === "year") {
    start = new Date(now.getTime() - 365 * 24 * 60 * 60 * 1000);
  }

  if (fromRaw) {
    const parsedFrom = new Date(fromRaw);
    if (!Number.isNaN(parsedFrom.getTime())) {
      parsedFrom.setUTCHours(0, 0, 0, 0);
      start = parsedFrom;
    }
  }

  if (toRaw) {
    const parsedTo = new Date(toRaw);
    if (!Number.isNaN(parsedTo.getTime())) {
      parsedTo.setUTCHours(23, 59, 59, 999);
      end = parsedTo;
    }
  }

  if (!start && !end) return undefined;
  const createdAt = {};
  if (start) createdAt.$gte = start;
  if (end) createdAt.$lte = end;
  return createdAt;
}
