import "dotenv/config";
import request from "supertest";

// Deterministic demo credentials for the test database. These are applied before the app/env module loads.
process.env.NODE_ENV = "test";
process.env.ADMIN_NAME = "Platform Admin";
process.env.ADMIN_EMAIL = "admin@careguid.com";
process.env.ADMIN_PASSWORD = "Admin@12345";
process.env.JWT_SECRET = process.env.JWT_SECRET || "careguid-test-secret-key-please-change";
process.env.JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN || "1h";
process.env.HOLD_TTL_MINUTES = process.env.HOLD_TTL_MINUTES || "5";

export const DEMO_PASSWORD = "Admin@12345";
export const ADMIN = { email: "admin@careguid.com", password: "Admin@12345" };
export const EMAILS = {
  admin: "admin@careguid.com",
  manager: "manager.dhanmondi@careguid.com",
  managerGul: "manager.gulshan@careguid.com",
  managerCtg: "manager.chattogram@careguid.com",
  doctor: "dr.ayesha.rahman@careguid.com",
  doctorKabir: "dr.rahman.kabir@careguid.com",
  doctorNusrat: "dr.nusrat.jahan@careguid.com",
  doctorTanvir: "dr.tanvir.ahmed@careguid.com",
  reception: "reception.dhanmondi@careguid.com",
  receptionGul: "reception.gulshan@careguid.com",
  receptionCtg: "reception.chattogram@careguid.com",
  labTech: "lab.tech@careguid.com",
  labReviewer: "lab.reviewer@careguid.com",
  accountant: "accountant@careguid.com",
  patient: "patient@careguid.com",
  patientFatema: "fatema.begum@careguid.com",
  patientKarim: "karim.hossain@careguid.com",
  patientNusrat: "nusrat.akter@careguid.com",
};

let ctxPromise = null;

async function loadContext() {
  if (!ctxPromise) {
    ctxPromise = (async () => {
      const app = (await import("../src/app.js")).default;
      const { prisma } = await import("../src/config/prisma.js");
      const seedMod = await import("../src/seeds/seed.js");
      return { app, prisma, seedMod };
    })();
  }
  return ctxPromise;
}

/**
 * Load the Express app and reseed the database with deterministic demo data.
 */
export async function setup({ seed = true } = {}) {
  const ctx = await loadContext();
  let data = null;
  if (seed) {
    data = await ctx.seedMod.seed({
      silent: true,
      adminName: "Platform Admin",
      adminEmail: ADMIN.email,
      adminPassword: ADMIN.password,
      password: DEMO_PASSWORD,
    });
  }
  return { ...ctx, data };
}

/** Today's date (YYYY-MM-DD) in Asia/Dhaka, independent of the machine clock timezone. */
export function todayDhaka() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

/** Add (or subtract) days to a YYYY-MM-DD string using UTC calendar math. */
export function addDays(dateStr, days) {
  const d = new Date(`${dateStr}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function monthOf(dateStr) {
  return dateStr.slice(0, 7);
}

export async function login(app, email, password = DEMO_PASSWORD) {
  const res = await request(app).post("/api/v1/auth/login").send({ email, password });
  if (res.status !== 200) {
    throw new Error(`Login failed for ${email}: ${res.status} ${JSON.stringify(res.body)}`);
  }
  return res.body.data.token;
}

export async function loginAll(app, keys) {
  const entries = await Promise.all(keys.map(async (key) => [key, await login(app, EMAILS[key])]));
  return Object.fromEntries(entries);
}

export const authHeader = (token) => ({ Authorization: `Bearer ${token}` });

/** Supertest wrapper that always sends the bearer token. */
export function as(app, token) {
  return {
    get: (url) => request(app).get(url).set(authHeader(token)),
    post: (url) => request(app).post(url).set(authHeader(token)),
    patch: (url) => request(app).patch(url).set(authHeader(token)),
    put: (url) => request(app).put(url).set(authHeader(token)),
    delete: (url) => request(app).delete(url).set(authHeader(token)),
  };
}

/** Pick the first available slot from a public availability response. */
export async function firstAvailableSlot(app, doctorId, branchId, date, { skip = 0 } = {}) {
  const res = await request(app)
    .get(`/api/v1/doctors/${doctorId}/availability`)
    .query({ date, branchId });
  if (res.status !== 200) throw new Error(`Availability failed: ${res.status} ${JSON.stringify(res.body)}`);
  const available = res.body.data.slots.filter((s) => s.status === "available");
  const slot = available[skip];
  if (!slot) throw new Error(`No available slots for doctor ${doctorId} on ${date} (found ${available.length})`);
  return slot;
}

export async function expectStatus(res, expected, label = "") {
  const list = Array.isArray(expected) ? expected : [expected];
  if (!list.includes(res.status)) {
    throw new Error(`${label ? label + " — " : ""}Expected status ${list.join("/")} but got ${res.status}: ${JSON.stringify(res.body)}`);
  }
  return res;
}
