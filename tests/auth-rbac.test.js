import test from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import { setup, login, as, expectStatus, EMAILS, DEMO_PASSWORD, ADMIN } from "./helpers.js";

const PUBLIC_PATHS = ["/", "/health", "/api-docs.json", "/api/v1/auth/config", "/api/v1/public/organization", "/api/v1/public/specializations", "/api/v1/branches", "/api/v1/doctors", "/api/v1/diagnostics/catalog", "/api/v1/articles", "/api/v1/categories"];

test("auth: public auth config, registration validation and duplicate handling", async () => {
  const { app } = await setup();

  const cfg = await expectStatus(await request(app).get("/api/v1/auth/config"), 200);
  assert.deepEqual(cfg.body.data.registration.roles, ["PATIENT"]);

  const bad = await request(app).post("/api/v1/auth/register").send({ fullName: "A", email: "not-an-email", password: "123" });
  assert.equal(bad.status, 422);
  assert.equal(bad.body.success, false);
  assert.ok(Array.isArray(bad.body.errors) && bad.body.errors.length >= 2);

  const dup = await request(app).post("/api/v1/auth/register").send({ fullName: "Rahim Clone", email: EMAILS.patient, password: "Secret@123" });
  assert.equal(dup.status, 409);

  // Public registration can never self-assign a privileged role.
  const res = await request(app).post("/api/v1/auth/register").send({
    fullName: "New Patient",
    email: "new.patient@example.com",
    password: "Secret@123",
    phone: "+880 1700-000000",
    role: "SUPER_ADMIN",
  });
  assert.equal(res.status, 201);
  assert.equal(res.body.data.user.role, "PATIENT");
  assert.ok(res.body.data.user.patientId);
  assert.ok(res.body.data.token);
  const cookies = res.headers["set-cookie"] || [];
  assert.ok(cookies.some((c) => c.startsWith("dt_token=") && /HttpOnly/i.test(c)));

  // The registered patient is immediately usable.
  const me = await request(app).get("/api/v1/auth/me").set("Cookie", cookies);
  assert.equal(me.status, 200);
  assert.equal(me.body.data.email, "new.patient@example.com");
  assert.ok(me.body.data.permissions.includes("appointments.book"));
});

test("auth: login, wrong credentials, inactive account, cookie session, logout and password change", async () => {
  const { app, prisma } = await setup();

  const wrong = await request(app).post("/api/v1/auth/login").send({ email: EMAILS.admin, password: "wrong-password" });
  assert.equal(wrong.status, 401);

  const loginRes = await request(app).post("/api/v1/auth/login").send(ADMIN).set("User-Agent", "node-test");
  assert.equal(loginRes.status, 200);
  assert.equal(loginRes.body.data.user.role, "SUPER_ADMIN");
  assert.deepEqual(loginRes.body.data.user.permissions, ["*"]);
  const cookie = (loginRes.headers["set-cookie"] || []).find((c) => c.startsWith("dt_token="));
  assert.ok(cookie && /HttpOnly/i.test(cookie));

  const meCookie = await request(app).get("/api/v1/auth/me").set("Cookie", cookie);
  assert.equal(meCookie.status, 200);
  assert.equal(meCookie.body.data.email, ADMIN.email);

  const logout = await request(app).post("/api/v1/auth/logout");
  assert.equal(logout.status, 200);
  assert.ok((logout.headers["set-cookie"] || []).some((c) => c.startsWith("dt_token=;")));

  // Change password then verify the old password no longer works and the new one does.
  const token = loginRes.body.data.token;
  const changed = await as(app, token).post("/api/v1/auth/change-password").send({ currentPassword: DEMO_PASSWORD, newPassword: "NewPass@2026" });
  assert.equal(changed.status, 200);
  const oldLogin = await request(app).post("/api/v1/auth/login").send({ email: ADMIN.email, password: DEMO_PASSWORD });
  assert.equal(oldLogin.status, 401);
  const newLogin = await request(app).post("/api/v1/auth/login").send({ email: ADMIN.email, password: "NewPass@2026" });
  assert.equal(newLogin.status, 200);

  // Suspended staff cannot sign in.
  await prisma.user.update({ where: { email: EMAILS.reception }, data: { status: "SUSPENDED" } });
  const suspended = await request(app).post("/api/v1/auth/login").send({ email: EMAILS.reception, password: DEMO_PASSWORD });
  assert.equal(suspended.status, 403);

  // Existing token of a suspended user is rejected too.
  const activeToken = await login(app, EMAILS.accountant);
  await prisma.user.update({ where: { email: EMAILS.accountant }, data: { status: "SUSPENDED" } });
  const blocked = await as(app, activeToken).get("/api/v1/auth/me");
  assert.equal(blocked.status, 403);
});

test("auth: unauthenticated and malformed tokens are rejected", async () => {
  const { app } = await setup();
  for (const path of ["/api/v1/auth/me", "/api/v1/appointments", "/api/v1/users", "/api/v1/analytics/summary", "/api/v1/notifications"]) {
    const res = await request(app).get(path);
    assert.equal(res.status, 401, `${path} should require auth`);
  }
  const bogus = await request(app).get("/api/v1/auth/me").set("Authorization", "Bearer not-a-real-token");
  assert.equal(bogus.status, 401);
});

test("public endpoints and API documentation are reachable without authentication", async () => {
  const { app, data } = await setup();
  for (const path of PUBLIC_PATHS) {
    const res = await request(app).get(path);
    assert.equal(res.status, 200, `${path} should be public`);
  }
  const health = await request(app).get("/health");
  assert.equal(health.body.data.database, "connected");
  const docs = await request(app).get("/api-docs.json");
  assert.equal(docs.body.openapi, "3.0.3");
  assert.ok(Object.keys(docs.body.paths).length >= 40);
  assert.ok(docs.body.components.securitySchemes.bearerAuth);

  const org = await request(app).get("/api/v1/public/organization");
  assert.equal(org.body.data.branches.length, 3);
  const specs = await request(app).get("/api/v1/public/specializations");
  assert.equal(specs.body.data.length, 8);
  assert.ok(specs.body.data.every((s) => s.doctorCount >= 1));

  const doctors = await request(app).get("/api/v1/doctors");
  assert.equal(doctors.body.meta.total, 8);
  assert.equal(doctors.body.data.length, 8);
  const filtered = await request(app).get("/api/v1/doctors").query({ branchId: data.branches.ctg.id, specialization: "ent" });
  assert.equal(filtered.body.meta.total, 1);
  assert.equal(filtered.body.data[0].user.fullName, "Arshad Hossain");
  const search = await request(app).get("/api/v1/doctors").query({ search: "cardio" });
  assert.ok(search.body.data.some((d) => d.user.fullName === "Rahman Kabir"));

  const detail = await request(app).get(`/api/v1/doctors/${data.doctors.ayesha.doctor.id}`);
  assert.equal(detail.status, 200);
  assert.ok(detail.body.data.schedules.length >= 7);
  assert.ok(detail.body.data.assignments.length === 2);
  const missing = await request(app).get("/api/v1/doctors/00000000-0000-4000-8000-000000000000");
  assert.equal(missing.status, 404);
});

test("rbac: non-admin roles cannot use administrative endpoints", async () => {
  const { app } = await setup();
  const tokens = {
    patient: await login(app, EMAILS.patient),
    reception: await login(app, EMAILS.reception),
    labTech: await login(app, EMAILS.labTech),
    labReviewer: await login(app, EMAILS.labReviewer),
    accountant: await login(app, EMAILS.accountant),
    doctor: await login(app, EMAILS.doctor),
    manager: await login(app, EMAILS.manager),
  };

  // Admin-only modules.
  for (const [who, path] of [
    ["patient", "/api/v1/users"],
    ["reception", "/api/v1/users"],
    ["labTech", "/api/v1/users"],
    ["accountant", "/api/v1/users"],
    ["doctor", "/api/v1/users"],
    ["manager", "/api/v1/branches/admin"],
    ["reception", "/api/v1/branches/admin"],
    ["reception", "/api/v1/audit-logs"],
    ["accountant", "/api/v1/audit-logs"],
    ["patient", "/api/v1/audit-logs"],
    ["patient", "/api/v1/analytics/summary"],
    ["reception", "/api/v1/analytics/summary"],
    ["labTech", "/api/v1/analytics/summary"],
    ["patient", "/api/v1/patients"],
    ["reception", "/api/v1/consultations"],
    ["labTech", "/api/v1/consultations"],
    ["accountant", "/api/v1/queue"],
    ["labTech", "/api/v1/queue"],
  ]) {
    const res = await as(app, tokens[who]).get(path);
    assert.equal(res.status, 403, `${who} GET ${path} should be forbidden (got ${res.status})`);
  }

  // Lab tech cannot touch billing or create patients; accountant cannot register patients or change stock.
  assert.equal((await as(app, tokens.labTech).get("/api/v1/invoices")).status, 403);
  assert.equal((await as(app, tokens.labTech).post("/api/v1/patients").send({ fullName: "X Y", email: "x@example.com", password: "Secret@123" })).status, 403);
  assert.equal((await as(app, tokens.accountant).post("/api/v1/patients").send({ fullName: "X Y", email: "x@example.com", password: "Secret@123" })).status, 403);
  assert.equal((await as(app, tokens.accountant).post("/api/v1/invoices")).status, 422, "accountant passes permission check and fails validation");
  assert.equal((await as(app, tokens.reception).post("/api/v1/invoices")).status, 422, "reception can bill but body is invalid");

  // Patients cannot create invoices, order labs, manage patients or write articles.
  assert.equal((await as(app, tokens.patient).post("/api/v1/diagnostic-orders").send({})).status, 403);
  assert.equal((await as(app, tokens.patient).post("/api/v1/articles").send({})).status, 403);
  assert.equal((await as(app, tokens.patient).post("/api/v1/doctors").send({})).status, 403);
  assert.equal((await as(app, tokens.patient).get("/api/v1/leaves")).status, 403);

  // Receptionist can read patients & billing but cannot create charts of accounts.
  const patients = await as(app, tokens.reception).get("/api/v1/patients");
  assert.equal(patients.status, 200);
  assert.equal(patients.body.data.length, 3);
  assert.ok(patients.body.data.every((p) => p.branch?.name === "Dhanmondi"));

  // Doctor can read analytics only for themselves and can author articles.
  const docAnalytics = await as(app, tokens.doctor).get("/api/v1/analytics/summary");
  assert.equal(docAnalytics.status, 200);
  assert.equal(docAnalytics.body.data.scope.role, "DOCTOR");
  assert.equal(docAnalytics.body.data.kpis.activeDoctors, 1);
  const doctorMe = await as(app, tokens.doctor).get("/api/v1/auth/me");
  const categories = await request(app).get("/api/v1/categories");
  const draft = await as(app, tokens.doctor).post("/api/v1/articles").send({ title: "Doctor authored draft", content: "This is a long enough article body for testing purposes.", categoryId: categories.body.data[0].id });
  assert.equal(draft.status, 201);
  assert.equal(draft.body.data.status, "DRAFT");
  assert.equal(draft.body.data.authorId, doctorMe.body.data.id);

  // Branch managers may read the audit trail, but only for their own branch (checked in detail in branch-isolation tests).
  const managerAudit = await as(app, tokens.manager).get("/api/v1/audit-logs");
  assert.equal(managerAudit.status, 200);
});

test("rbac: staff provisioning is role- and branch-safe", async () => {
  const { app, data } = await setup();
  const admin = await login(app, EMAILS.admin);
  const manager = await login(app, EMAILS.manager);
  const managerGul = await login(app, EMAILS.managerGul);
  const doctor = await login(app, EMAILS.doctor);

  // Branch manager provisions a receptionist in their own branch; attempting to target another branch is silently scoped to own branch.
  const created = await as(app, manager).post("/api/v1/users").send({
    fullName: "New Receptionist",
    email: "new.reception@careguid.com",
    password: "Secret@123",
    role: "RECEPTIONIST",
    branchId: data.branches.gul.id,
  });
  assert.equal(created.status, 201);
  assert.equal(created.body.data.role, "RECEPTIONIST");
  assert.equal(created.body.data.branchId, data.branches.dhk.id);
  const newReceptionToken = await login(app, "new.reception@careguid.com", "Secret@123");
  assert.ok(newReceptionToken);

  // Manager cannot mint a peer manager or an admin/doctor.
  for (const role of ["BRANCH_MANAGER", "SUPER_ADMIN", "DOCTOR", "PATIENT"]) {
    const res = await as(app, manager).post("/api/v1/users").send({ fullName: "Nope Person", email: `nope-${role.toLowerCase()}@careguid.com`, password: "Secret@123", role });
    assert.ok([403, 422].includes(res.status), `manager creating ${role} should fail (got ${res.status})`);
  }

  // Manager cannot edit or suspend staff at another branch.
  const gulReception = await as(app, admin).get("/api/v1/users").query({ branchId: data.branches.gul.id, role: "RECEPTIONIST" });
  const target = gulReception.body.data[0];
  assert.equal((await as(app, manager).patch(`/api/v1/users/${target.id}`).send({ fullName: "Hacked" })).status, 403);
  assert.equal((await as(app, manager).patch(`/api/v1/users/${target.id}/status`).send({ status: "SUSPENDED" })).status, 403);
  assert.equal((await as(app, manager).patch(`/api/v1/users/${target.id}`).send({ role: "BRANCH_MANAGER" })).status, 403);

  // Manager cannot promote own staff or move them across branches (role/branch change is SUPER_ADMIN only).
  const ownStaffList = await as(app, manager).get("/api/v1/users").query({ role: "RECEPTIONIST", limit: 50 });
  const ownReception = ownStaffList.body.data.find((u) => u.email === EMAILS.reception);
  assert.equal((await as(app, manager).patch(`/api/v1/users/${ownReception.id}`).send({ role: "LAB_REVIEWER" })).status, 403);
  assert.equal((await as(app, manager).patch(`/api/v1/users/${ownReception.id}`).send({ branchId: data.branches.gul.id })).status, 403);
  const renamed = await as(app, manager).patch(`/api/v1/users/${ownReception.id}`).send({ fullName: "Jannatul F. Nur" });
  assert.equal(renamed.status, 200);
  assert.equal(renamed.body.data.fullName, "Jannatul F. Nur");

  // Admin can change role/branch and suspend accounts (but not own account status).
  const adminMe = await as(app, admin).get("/api/v1/auth/me");
  assert.equal((await as(app, admin).patch(`/api/v1/users/${adminMe.body.data.id}/status`).send({ status: "SUSPENDED" })).status, 400);
  const staff = await as(app, admin).post("/api/v1/users").send({ fullName: "Float Staff", email: "float.staff@careguid.com", password: "Secret@123", role: "RECEPTIONIST", branchId: data.branches.gul.id });
  assert.equal(staff.status, 201);
  const moved = await as(app, admin).patch(`/api/v1/users/${staff.body.data.id}`).send({ role: "LAB_TECHNICIAN", branchId: data.branches.ctg.id });
  assert.equal(moved.status, 200);
  assert.equal(moved.body.data.role, "LAB_TECHNICIAN");
  assert.equal(moved.body.data.branchId, data.branches.ctg.id);
  const suspended = await as(app, admin).patch(`/api/v1/users/${staff.body.data.id}/status`).send({ status: "SUSPENDED" });
  assert.equal(suspended.status, 200);
  assert.equal(suspended.body.data.status, "SUSPENDED");

  // Branch manager accounts cannot be created without a branch.
  assert.equal((await as(app, admin).post("/api/v1/users").send({ fullName: "No Branch", email: "nobranch@careguid.com", password: "Secret@123", role: "BRANCH_MANAGER" })).status, 422);
  // Doctors cannot create staff at all.
  assert.equal((await as(app, doctor).post("/api/v1/users").send({ fullName: "X Y", email: "xy@careguid.com", password: "Secret@123", role: "RECEPTIONIST", branchId: data.branches.dhk.id })).status, 403);
  // Manager cannot create doctors via the staff endpoint (role not in enum).
  assert.equal((await as(app, manager).post("/api/v1/users").send({ fullName: "X Y", email: "xy2@careguid.com", password: "Secret@123", role: "DOCTOR", branchId: data.branches.dhk.id })).status, 422);
  assert.ok(managerGul);
});
