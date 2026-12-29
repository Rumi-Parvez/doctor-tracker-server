/**
 * Timezone helpers. All appointment instants are stored in UTC (timestamptz),
 * while schedules are authored in the branch's local timezone (e.g. Asia/Dhaka).
 */

export function isValidDateStr(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ""))) return false;
  const [y, m, d] = value.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function isValidTimeStr(value) {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(String(value || ""))) return false;
  return true;
}

export function timeToMinutes(time) {
  const [h, m] = String(time).split(":").map(Number);
  return h * 60 + m;
}

export function minutesToTime(total) {
  const h = Math.floor(total / 60);
  const m = total % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

export function dateStrToUtcDate(dateStr) {
  return new Date(`${dateStr}T00:00:00.000Z`);
}

export function utcDateToDateStr(date) {
  return new Date(date).toISOString().slice(0, 10);
}

export function addDaysStr(dateStr, days) {
  const dt = dateStrToUtcDate(dateStr);
  dt.setUTCDate(dt.getUTCDate() + days);
  return utcDateToDateStr(dt);
}

export function dayOfWeekForDate(dateStr) {
  return dateStrToUtcDate(dateStr).getUTCDay();
}

export function todayStrInTz(timeZone, now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  return `${map.year}-${map.month}-${map.day}`;
}

export function localTimeInTz(date, timeZone) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hourCycle: "h23",
    hour: "2-digit",
    minute: "2-digit",
  }).formatToParts(date);
  const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  return `${map.hour}:${map.minute}`;
}

function tzOffsetMs(instant, timeZone) {
  const dtf = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const parts = dtf.formatToParts(instant);
  const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  const asUtc = Date.UTC(
    Number(map.year),
    Number(map.month) - 1,
    Number(map.day),
    Number(map.hour),
    Number(map.minute),
    Number(map.second)
  );
  return asUtc - instant.getTime();
}

/** Convert a branch-local date + HH:mm into the correct UTC instant. */
export function zonedDateTimeToUtc(dateStr, timeStr, timeZone) {
  const [y, m, d] = dateStr.split("-").map(Number);
  const [hh, mm] = timeStr.split(":").map(Number);
  const wallClockAsUtc = Date.UTC(y, m - 1, d, hh, mm, 0, 0);
  let offset = tzOffsetMs(new Date(wallClockAsUtc), timeZone);
  let utc = new Date(wallClockAsUtc - offset);
  const refined = tzOffsetMs(utc, timeZone);
  if (refined !== offset) utc = new Date(wallClockAsUtc - refined);
  return utc;
}

/** Format a UTC instant as "YYYY-MM-DD HH:mm" in the given timezone. */
export function formatInTz(date, timeZone) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hourCycle: "h23",
    hour: "2-digit",
    minute: "2-digit",
  }).formatToParts(date);
  const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  return `${map.year}-${map.month}-${map.day} ${map.hour}:${map.minute}`;
}

export function monthRange(monthStr) {
  // monthStr = YYYY-MM
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(monthStr || ""))) return null;
  const [y, m] = monthStr.split("-").map(Number);
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const dates = [];
  for (let d = 1; d <= daysInMonth; d++) {
    dates.push(`${monthStr}-${String(d).padStart(2, "0")}`);
  }
  return dates;
}
