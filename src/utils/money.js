import { Prisma } from "@prisma/client";

/** Convert any numeric-ish input to integer minor units (paisa/cents). */
export function toCents(value) {
  const num = Number(value ?? 0);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 100);
}

export function fromCents(cents) {
  return new Prisma.Decimal((Math.round(cents) / 100).toFixed(2));
}

export function decToNumber(value) {
  if (value === null || value === undefined) return 0;
  return Number(value);
}

export function toMoneyNumber(value) {
  return Math.round(decToNumber(value) * 100) / 100;
}

export function money(value) {
  return fromCents(toCents(value));
}
