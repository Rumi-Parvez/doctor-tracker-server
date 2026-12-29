import test from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import { setup, login, as, EMAILS, DEMO_PASSWORD, addDays } from "./helpers.js";

test("staff accounts: branch-bound listing, creation rules, profile edits, role changes and suspension", async () => {
  const { app, prisma, data } = await setup();
  const admin = await login(app, EMAILS.admin);
  const manager = await login(app, EMAILS.manager);
  const managerGul = await login(app, EMAILS.managerGul);
  const reception = await login(app, EMAILS.reception);
  const doctor = await login(app, EMAILS.doctor);
  const patient = await login(app, EMAILS.patient);

  // Only super admins and branch managers can use the staff directory.
  assert.equal((await request(app).get("/api/v1/users")).status, 401);
  for (const [who, token] of [["receptionist", reception], ["doctor", doctor], ["patient", patient]]) {
    assert.equal((await as(app, token).get("/api/v1/users")).status, 403, `${who} cannot list staff`);
    assert.equal((await as(app, token).post("/api/v1/users").send({ fullName: "Nope", email: "nope@careguid.com", password: "TestPass@123", role: "RECEPTIONIST", branchId: data.branches.dhk.id })).status, 403, `${who} cannot create staff`);
  }

  // Seeded directory: 9 staff accounts (patients, doctors and the super admin are not staff records).
  const adminList = await as(app, admin).get("/api/v1/users").query({ limit: 50 });
  assert.equal(adminList.status, 200);
  assert.equal(adminList.body.meta.total, 9);
  assert.ok(adminList.body.data.every((u) => !["PATIENT", "DOCTOR", "SUPER_ADMIN"].includes(u.role)));
  assert.ok(adminList.body.data.every((u) => u.passwordHash === undefined && u.branch?.name));
  const onlyReception = await as(app, admin).get("/api/v1/users").query({ role: "RECEPTIONIST" });
  assert.equal(onlyReception.body.meta.total, 3);
  assert.ok(onlyReception.body.data.every((u) => u.role === "RECEPTIONIST"));
  const gulStaff = await as(app, admin).get("/api/v1/users").query({ branchId: data.branches.gul.id });
  assert.equal(gulStaff.body.meta.total, 2);
  assert.ok(gulStaff.body.data.every((u) => u.branchId === data.branches.gul.id));
  const searched = await as(app, admin).get("/api/v1/users").query({ search: "Nazmul" });
  assert.deepEqual(searched.body.data.map((u) => u.email), [EMAILS.accountant]);

  // Branch managers see only manageable staff in their own branch (not themselves or other managers).
  const mgrList = await as(app, manager).get("/api/v1/users").query({ limit: 50 });
  assert.equal(mgrList.status, 200);
  assert.equal(mgrList.body.meta.total, 4);
  assert.ok(mgrList.body.data.every((u) => u.branchId === data.branches.dhk.id && u.role !== "BRANCH_MANAGER"));
  assert.ok(!mgrList.body.data.some((u) => u.role === "BRANCH_MANAGER"));
  // A manager cannot widen the list with query filters.
  const mgrFiltered = await as(app, manager).get("/api/v1/users").query({ branchId: data.branches.gul.id, role: "RECEPTIONIST" });
  assert.ok(mgrFiltered.body.data.every((u) => u.branchId === data.branches.dhk.id));

  // Manager creates a branch staff account; the branch is always forced to their own branch.
  const newStaffBody = { fullName: "New Accountant", email: "new.accountant@careguid.com", password: "TestPass@123", role: "ACCOUNTANT", branchId: data.branches.gul.id, phone: "+880 1711-000777" };
  const created = await as(app, manager).post("/api/v1/users").send(newStaffBody);
  assert.equal(created.status, 201);
  const newStaff = created.body.data;
  assert.equal(newStaff.email, "new.accountant@careguid.com");
  assert.equal(newStaff.role, "ACCOUNTANT");
  assert.equal(newStaff.branchId, data.branches.dhk.id, "branch managers cannot create staff for another branch");
  assert.equal(newStaff.branch.name, "Dhanmondi");
  assert.equal(newStaff.passwordHash, undefined);
  const createdRow = await prisma.user.findUnique({ where: { id: newStaff.id } });
  assert.notEqual(createdRow.passwordHash, "TestPass@123", "password is stored hashed");
  assert.ok(await prisma.notification.findFirst({ where: { userId: newStaff.id, title: "Welcome to CareGuid" } }));
  assert.ok(await prisma.auditLog.findFirst({ where: { action: "STAFF_CREATED", resourceId: newStaff.id } }));

  // The created account can log in and is confined to the Dhanmondi branch.
  const newStaffToken = await login(app, "new.accountant@careguid.com", "TestPass@123");
  const newStaffInvoices = await as(app, newStaffToken).get("/api/v1/invoices").query({ limit: 50 });
  assert.equal(newStaffInvoices.status, 200);
  assert.ok(newStaffInvoices.body.data.every((i) => i.branchId === data.branches.dhk.id));

  // Creation rules and validation.
  assert.equal((await as(app, manager).post("/api/v1/users").send({ ...newStaffBody, email: "new.manager@careguid.com", role: "BRANCH_MANAGER" })).status, 403, "managers cannot create managers");
  assert.equal((await as(app, manager).post("/api/v1/users").send({ ...newStaffBody, email: "new.admin@careguid.com", role: "SUPER_ADMIN" })).status, 422);
  assert.equal((await as(app, manager).post("/api/v1/users").send({ ...newStaffBody, email: EMAILS.patient })).status, 409, "duplicate email across all account types");
  assert.equal((await as(app, manager).post("/api/v1/users").send({ ...newStaffBody, email: "bad-email", role: "RECEPTIONIST" })).status, 422);
  assert.equal((await as(app, manager).post("/api/v1/users").send({ ...newStaffBody, email: "short.pw@careguid.com", password: "short" })).status, 422);
  assert.equal((await as(app, manager).post("/api/v1/users").send({ ...newStaffBody, email: "no.role@careguid.com", role: "PATIENT" })).status, 422, "staff endpoint cannot create patients");
  assert.equal((await as(app, admin).post("/api/v1/users").send({ fullName: "Branchless Manager", email: "branchless.manager@careguid.com", password: "TestPass@123", role: "BRANCH_MANAGER" })).status, 422);
  assert.equal((await as(app, admin).post("/api/v1/users").send({ fullName: "Branchless Staff", email: "branchless.staff@careguid.com", password: "TestPass@123", role: "RECEPTIONIST" })).status, 422);
  assert.equal((await as(app, admin).post("/api/v1/users").send({ fullName: "Ghost Branch", email: "ghost.branch@careguid.com", password: "TestPass@123", role: "RECEPTIONIST", branchId: "00000000-0000-4000-8000-000000000000" })).status, 422);
  const ctgManager = await as(app, admin).post("/api/v1/users").send({ fullName: "Chattogram Manager", email: "manager.new.ctg@careguid.com", password: "TestPass@123", role: "BRANCH_MANAGER", branchId: data.branches.ctg.id });
  assert.equal(ctgManager.status, 201);
  assert.equal(ctgManager.body.data.role, "BRANCH_MANAGER");
  assert.equal(ctgManager.body.data.branchId, data.branches.ctg.id);

  // Profile edits: managers may edit names/contact details of their own branch staff only.
  const renamed = await as(app, manager).patch(`/api/v1/users/${data.staff.receptionDhk.id}`).send({ fullName: "Jannatul Ferdous Chowdhury", phone: "+880 1711-000399" });
  assert.equal(renamed.status, 200);
  assert.equal(renamed.body.data.fullName, "Jannatul Ferdous Chowdhury");
  assert.equal(renamed.body.data.phone, "+880 1711-000399");
  assert.ok(await prisma.auditLog.findFirst({ where: { action: "STAFF_UPDATED", resourceId: data.staff.receptionDhk.id } }));
  assert.equal((await as(app, manager).patch(`/api/v1/users/${data.staff.receptionDhk.id}`).send({ role: "ACCOUNTANT" })).status, 403, "managers cannot change roles");
  assert.equal((await as(app, manager).patch(`/api/v1/users/${data.staff.receptionDhk.id}`).send({ branchId: data.branches.gul.id })).status, 403, "managers cannot move staff between branches");
  assert.equal((await as(app, manager).patch(`/api/v1/users/${data.staff.receptionGul.id}`).send({ fullName: "Cross Branch Edit" })).status, 403);
  assert.equal((await as(app, manager).patch(`/api/v1/users/${data.staff.managerGul.id}`).send({ fullName: "Peer Manager Edit" })).status, 403);
  assert.equal((await as(app, manager).patch(`/api/v1/users/${data.doctors.ayesha.user.id}`).send({ fullName: "Doctor Edit" })).status, 403, "doctors are managed via the doctors module");
  assert.equal((await as(app, manager).patch(`/api/v1/users/${data.patients.fatema.userId}`).send({ fullName: "Patient Edit" })).status, 403, "patients are managed via the patients module");
  assert.equal((await as(app, manager).patch(`/api/v1/users/${data.staff.receptionDhk.id}`).send({ fullName: "X" })).status, 422);
  assert.equal((await as(app, manager).patch("/api/v1/users/00000000-0000-4000-8000-000000000000").send({ fullName: "Ghost User" })).status, 404);
  assert.equal((await as(app, admin).patch(`/api/v1/users/${data.patients.fatema.userId}`).send({ fullName: "Admin Patient Edit" })).status, 403);
  assert.equal((await as(app, reception).patch(`/api/v1/users/${data.staff.receptionDhk.id}`).send({ fullName: "Reception Edit" })).status, 403);

  // Super admin moves and promotes the new accountant; branch managers still cannot.
  const moved = await as(app, admin).patch(`/api/v1/users/${newStaff.id}`).send({ role: "RECEPTIONIST", branchId: data.branches.gul.id });
  assert.equal(moved.status, 200);
  assert.equal(moved.body.data.role, "RECEPTIONIST");
  assert.equal(moved.body.data.branchId, data.branches.gul.id);
  assert.equal((await as(app, admin).patch(`/api/v1/users/${newStaff.id}`).send({ role: "BRANCH_MANAGER", branchId: null })).status, 422, "branch managers need a branch");
  const promoted = await as(app, admin).patch(`/api/v1/users/${newStaff.id}`).send({ role: "BRANCH_MANAGER", branchId: data.branches.gul.id });
  assert.equal(promoted.status, 200);
  assert.equal(promoted.body.data.role, "BRANCH_MANAGER");
  assert.equal((await as(app, managerGul).patch(`/api/v1/users/${newStaff.id}`).send({ fullName: "New Manager Renamed" })).status, 403, "managers cannot manage peer managers");
  assert.equal((await as(app, admin).patch(`/api/v1/users/${newStaff.id}`).send({ branchId: "00000000-0000-4000-8000-000000000000" })).status, 422);

  // Suspension / reactivation.
  const suspended = await as(app, manager).patch(`/api/v1/users/${data.staff.receptionDhk.id}/status`).send({ status: "SUSPENDED" });
  assert.equal(suspended.status, 200);
  assert.equal(suspended.body.data.status, "SUSPENDED");
  const blockedLogin = await request(app).post("/api/v1/auth/login").send({ email: EMAILS.reception, password: DEMO_PASSWORD });
  assert.equal(blockedLogin.status, 403, "suspended staff cannot sign in");
  const reactivated = await as(app, admin).patch(`/api/v1/users/${data.staff.receptionDhk.id}/status`).send({ status: "ACTIVE" });
  assert.equal(reactivated.status, 200);
  assert.equal(reactivated.body.data.status, "ACTIVE");
  assert.equal((await request(app).post("/api/v1/auth/login").send({ email: EMAILS.reception, password: DEMO_PASSWORD })).status, 200);
  assert.equal((await as(app, manager).patch(`/api/v1/users/${data.staff.receptionDhk.id}/status`).send({ status: "LOCKED" })).status, 422);
  assert.equal((await as(app, manager).patch(`/api/v1/users/${data.staff.receptionGul.id}/status`).send({ status: "SUSPENDED" })).status, 403);
  assert.equal((await as(app, admin).patch(`/api/v1/users/${data.admin.id}/status`).send({ status: "SUSPENDED" })).status, 400, "cannot suspend own account");
  assert.equal((await as(app, manager).patch(`/api/v1/users/${data.staff.managerDhk.id}/status`).send({ status: "SUSPENDED" })).status, 403);
  assert.equal((await as(app, admin).patch("/api/v1/users/00000000-0000-4000-8000-000000000000/status").send({ status: "SUSPENDED" })).status, 404);
  assert.ok(await prisma.auditLog.findFirst({ where: { action: "STAFF_STATUS_CHANGED", resourceId: data.staff.receptionDhk.id } }));
});

test("branches: public directory, admin overview, creation, manager-limited edits and deactivation", async () => {
  const { app, prisma, data } = await setup();
  const admin = await login(app, EMAILS.admin);
  const manager = await login(app, EMAILS.manager);
  const managerGul = await login(app, EMAILS.managerGul);
  const reception = await login(app, EMAILS.reception);
  const doctor = await login(app, EMAILS.doctor);
  const patient = await login(app, EMAILS.patient);

  // Public list: active branches with parent organisation summary.
  const publicList = await request(app).get("/api/v1/branches");
  assert.equal(publicList.status, 200);
  assert.equal(publicList.body.data.length, 3);
  assert.ok(publicList.body.data.every((b) => b.isActive && b.organization.name === "CareGuid Healthcare & Diagnostic Center"));

  // Admin overview: super admin only.
  for (const [who, token] of [["manager", manager], ["managerGul", managerGul], ["receptionist", reception], ["doctor", doctor], ["patient", patient]]) {
    assert.equal((await as(app, token).get("/api/v1/branches/admin")).status, 403, `${who} cannot view the branch admin overview`);
  }
  assert.equal((await request(app).get("/api/v1/branches/admin")).status, 401);
  const overview = await as(app, admin).get("/api/v1/branches/admin");
  assert.equal(overview.status, 200);
  assert.equal(overview.body.data.length, 3);
  const byCode = Object.fromEntries(overview.body.data.map((b) => [b.code, b]));
  // The `staff` relation on a branch counts every user whose primary branch is that branch
  // (staff + doctors' home branch + registered patients): Dhanmondi 5+5+3 = 13, Gulshan 2+2+1 = 5, Chattogram 2+1+1 = 4.
  assert.deepEqual(byCode["DHK-DHAN"]._count, { staff: 13, appointments: 7, doctorAssignments: 5, invoices: 5 });
  assert.deepEqual(byCode["DHK-GUL"]._count, { staff: 5, appointments: 2, doctorAssignments: 5, invoices: 1 });
  assert.deepEqual(byCode["CTG-AGR"]._count, { staff: 4, appointments: 1, doctorAssignments: 3, invoices: 0 });

  // Branch creation: super admin only, validated, uppercase code, defaults from organisation.
  const branchBody = { name: "Uttara", code: "dhk-utt", address: "House 10, Sector 7, Uttara", city: "Dhaka", openTime: "09:00", closeTime: "20:00", phone: "+880 1711-000909", email: "uttara@careguid.com" };
  for (const [who, token] of [["manager", manager], ["receptionist", reception], ["doctor", doctor], ["patient", patient]]) {
    assert.equal((await as(app, token).post("/api/v1/branches").send(branchBody)).status, 403, `${who} cannot create branches`);
  }
  assert.equal((await request(app).post("/api/v1/branches").send(branchBody)).status, 401);
  const invalidBodies = [
    { ...branchBody, name: "U" },
    { ...branchBody, code: "X" },
    { ...branchBody, address: "No" },
    { ...branchBody, city: "" },
    { ...branchBody, email: "not-an-email" },
    { ...branchBody, openTime: "25:00" },
    { ...branchBody, closeTime: "8:00" },
  ];
  for (const body of invalidBodies) {
    assert.equal((await as(app, admin).post("/api/v1/branches").send(body)).status, 422, JSON.stringify(body));
  }
  const created = await as(app, admin).post("/api/v1/branches").send(branchBody);
  assert.equal(created.status, 201);
  const uttara = created.body.data;
  assert.equal(uttara.code, "DHK-UTT", "codes are normalised to uppercase");
  assert.equal(uttara.timezone, "Asia/Dhaka", "timezone defaults to the organisation timezone");
  assert.equal(uttara.isActive, true);
  assert.equal(uttara.organizationId, data.org.id);
  assert.ok(await prisma.auditLog.findFirst({ where: { action: "BRANCH_CREATED", resourceId: uttara.id } }));
  assert.equal((await as(app, admin).post("/api/v1/branches").send({ ...branchBody, email: "dup@careguid.com" })).status, 409, "duplicate branch code");
  assert.equal((await prisma.auditLog.count({ where: { action: "BRANCH_CREATED", resourceId: uttara.id } })), 1, "failed creation is not audited as a new branch");
  assert.equal((await request(app).get("/api/v1/branches")).body.data.length, 4);
  assert.equal((await request(app).get("/api/v1/public/organization")).body.data.branches.length, 4);

  // Branch managers may edit only contact/opening-hours details of their own branch.
  const mgrUpdate = await as(app, manager).patch(`/api/v1/branches/${data.branches.dhk.id}`).send({ phone: "+880 1711-000999", address: "House 12, Road 5 (new), Dhanmondi" });
  assert.equal(mgrUpdate.status, 200);
  assert.equal(mgrUpdate.body.data.phone, "+880 1711-000999");
  assert.equal(mgrUpdate.body.data.address, "House 12, Road 5 (new), Dhanmondi");
  assert.ok(await prisma.auditLog.findFirst({ where: { action: "BRANCH_UPDATED", resourceId: data.branches.dhk.id } }));
  for (const body of [{ name: "Renamed" }, { timezone: "UTC" }, { isActive: false }]) {
    assert.equal((await as(app, manager).patch(`/api/v1/branches/${data.branches.dhk.id}`).send(body)).status, 403, `manager cannot update ${Object.keys(body)[0]}`);
  }
  assert.equal((await as(app, manager).patch(`/api/v1/branches/${data.branches.gul.id}`).send({ phone: "+880 1711-000998" })).status, 403);
  assert.equal((await as(app, manager).patch("/api/v1/branches/00000000-0000-4000-8000-000000000000").send({ phone: "+880 1711-000997" })).status, 404);
  assert.equal((await as(app, manager).patch(`/api/v1/branches/${data.branches.dhk.id}`).send({ phone: "x".repeat(31) })).status, 422);
  assert.equal((await as(app, manager).patch(`/api/v1/branches/${data.branches.dhk.id}`).send({ openTime: "07:00" })).status, 200, "opening hours are editable by the branch manager within time format");
  assert.equal((await as(app, manager).patch(`/api/v1/branches/${data.branches.dhk.id}`).send({ openTime: "7am" })).status, 422);
  for (const [who, token] of [["receptionist", reception], ["doctor", doctor], ["patient", patient]]) {
    assert.equal((await as(app, token).patch(`/api/v1/branches/${data.branches.dhk.id}`).send({ phone: "+880 1711-000996" })).status, 403, `${who} cannot edit branches`);
  }

  // Super admin edits name/status of the new branch and can shrink opening hours; deactivation hides it from the public.
  const adminUpdate = await as(app, admin).patch(`/api/v1/branches/${uttara.id}`).send({ name: "Uttara Sector 7", isActive: false, openTime: "10:00", timezone: "Asia/Dhaka" });
  assert.equal(adminUpdate.status, 200);
  assert.equal(adminUpdate.body.data.name, "Uttara Sector 7");
  assert.equal(adminUpdate.body.data.isActive, false);
  assert.equal((await as(app, admin).patch(`/api/v1/branches/${uttara.id}`).send({ openTime: "9am" })).status, 422);
  assert.equal((await as(app, admin).patch("/api/v1/branches/00000000-0000-4000-8000-000000000000").send({ name: "Ghost" })).status, 404);
  const publicAfter = await request(app).get("/api/v1/branches");
  assert.equal(publicAfter.body.data.length, 3);
  assert.ok(!publicAfter.body.data.some((b) => b.id === uttara.id));
  assert.equal((await request(app).get("/api/v1/public/organization")).body.data.branches.length, 3);
  const adminOverviewAfter = await as(app, admin).get("/api/v1/branches/admin");
  assert.equal(adminOverviewAfter.body.data.length, 4, "admin overview still lists inactive branches");
  assert.equal(adminOverviewAfter.body.data.find((b) => b.id === uttara.id).isActive, false);
});

test("doctors: creation, profile permissions, branch assignments and deactivation", async () => {
  const { app, prisma, data } = await setup();
  const admin = await login(app, EMAILS.admin);
  const manager = await login(app, EMAILS.manager);
  const managerGul = await login(app, EMAILS.managerGul);
  const reception = await login(app, EMAILS.reception);
  const doctor = await login(app, EMAILS.doctor);
  const patient = await login(app, EMAILS.patient);

  const specs = (await request(app).get("/api/v1/public/specializations")).body.data;
  const specId = (slug) => specs.find((s) => s.slug === slug).id;
  const generalMedicine = specId("general-medicine");
  const dermatology = specId("dermatology");
  const pediatrics = specId("pediatrics");
  const ayeshaId = data.doctors.ayesha.doctor.id;
  const kabirId = data.doctors.kabir.doctor.id;
  const arshadId = data.doctors.arshad.doctor.id;
  const farhanaId = data.doctors.farhana.doctor.id;

  // Creation guards.
  const newDocBody = {
    fullName: "Nadia Sultana", email: "dr.nadia.sultana@careguid.com", password: "Doctor@12345", phone: "+880 1711-000888",
    specializationId: generalMedicine, qualifications: "MBBS, FCPS (Medicine)", experienceYears: 6, consultationFee: 700, branchId: data.branches.dhk.id,
    bio: "Dr. Nadia Sultana sees general medicine outpatients.", branchConsultationFee: 750,
  };
  for (const [who, token] of [["receptionist", reception], ["doctor", doctor], ["patient", patient]]) {
    assert.equal((await as(app, token).post("/api/v1/doctors").send(newDocBody)).status, 403, `${who} cannot create doctors`);
  }
  assert.equal((await request(app).post("/api/v1/doctors").send(newDocBody)).status, 401);
  assert.equal((await as(app, managerGul).post("/api/v1/doctors").send(newDocBody)).status, 403, "managers can only add doctors to their own branch");
  for (const body of [
    {},
    { ...newDocBody, email: "not-an-email" },
    { ...newDocBody, password: "short" },
    { ...newDocBody, specializationId: "00000000-0000-4000-8000-000000000000" },
    { ...newDocBody, branchId: "00000000-0000-4000-8000-000000000000" },
    { ...newDocBody, email: EMAILS.patient },
    { ...newDocBody, consultationFee: -1 },
  ]) {
    const res = await as(app, admin).post("/api/v1/doctors").send(body);
    assert.ok([409, 422].includes(res.status), `invalid doctor payload rejected (got ${res.status})`);
  }

  // Branch manager creates a doctor in their own branch.
  const created = await as(app, manager).post("/api/v1/doctors").send(newDocBody);
  assert.equal(created.status, 201);
  const newDoc = created.body.data;
  assert.equal(newDoc.user.role, "DOCTOR");
  assert.equal(newDoc.user.branchId, data.branches.dhk.id);
  assert.equal(newDoc.user.passwordHash, undefined);
  assert.equal(newDoc.doctor.consultationFee, 700);
  assert.equal(newDoc.doctor.specialization.id, generalMedicine);
  assert.equal(newDoc.doctor.assignments.length, 1);
  assert.equal(newDoc.doctor.assignments[0].branchId, data.branches.dhk.id);
  assert.equal(newDoc.doctor.assignments[0].consultationFee, 750);
  assert.ok(newDoc.doctor.doctorCode);
  assert.ok(await prisma.notification.findFirst({ where: { userId: newDoc.user.id, title: "Welcome to CareGuid" } }));
  assert.ok(await prisma.auditLog.findFirst({ where: { action: "DOCTOR_CREATED", resourceId: newDoc.doctor.id } }));
  assert.equal((await request(app).get("/api/v1/doctors")).body.meta.total, 9);
  // The new doctor's account works and has the doctor role.
  const newDocToken = await login(app, "dr.nadia.sultana@careguid.com", "Doctor@12345");
  assert.equal((await as(app, newDocToken).get("/api/v1/auth/me")).body.data.role, "DOCTOR");
  assert.equal((await as(app, newDocToken).post("/api/v1/users").send({})).status, 403);

  // Super admin creates another doctor at Chattogram.
  const ctgDoc = await as(app, admin).post("/api/v1/doctors").send({
    fullName: "Imtiaz Karim", email: "dr.imtiaz.karim@careguid.com", password: "Doctor@12345", specializationId: pediatrics,
    experienceYears: 4, consultationFee: 800, branchId: data.branches.ctg.id, qualifications: "MBBS", bio: "Paediatrician at Chattogram.",
  });
  assert.equal(ctgDoc.status, 201);
  assert.equal(ctgDoc.body.data.user.branchId, data.branches.ctg.id);
  assert.equal(ctgDoc.body.data.doctor.assignments[0].consultationFee, 800);
  const ctgDocId = ctgDoc.body.data.doctor.id;
  const ctgDocEmail = "dr.imtiaz.karim@careguid.com";
  assert.equal((await request(app).get("/api/v1/doctors")).body.meta.total, 10);

  // Profile editing permissions.
  for (const [who, token] of [["receptionist", reception], ["patient", patient]]) {
    assert.equal((await as(app, token).patch(`/api/v1/doctors/${ayeshaId}`).send({ bio: "Nope" })).status, 403, `${who} cannot edit doctors`);
  }
  const ownEdit = await as(app, doctor).patch(`/api/v1/doctors/${ayeshaId}`).send({
    fullName: "Ayesha Rahman", phone: "+880 1711-000699", bio: "Updated professional biography for Dr. Ayesha Rahman.", qualifications: "MBBS, FCPS, MD",
    consultationFee: 9999, specializationId: dermatology,
  });
  assert.equal(ownEdit.status, 200);
  assert.equal(ownEdit.body.data.bio, "Updated professional biography for Dr. Ayesha Rahman.");
  assert.equal(ownEdit.body.data.qualifications, "MBBS, FCPS, MD");
  assert.equal(ownEdit.body.data.consultationFee, 800, "doctors cannot change their own consultation fee");
  assert.equal(ownEdit.body.data.specializationId, generalMedicine, "doctors cannot change their own specialization");
  assert.equal((await prisma.user.findUnique({ where: { id: data.doctors.ayesha.user.id } })).phone, "+880 1711-000699", "contact phone is stored on the user account");
  assert.equal((await as(app, doctor).get("/api/v1/auth/me")).body.data.phone, "+880 1711-000699");
  assert.equal((await as(app, doctor).patch(`/api/v1/doctors/${kabirId}`).send({ bio: "Not mine" })).status, 403);
  assert.ok(await prisma.auditLog.findFirst({ where: { action: "DOCTOR_UPDATED", resourceId: ayeshaId } }));
  assert.equal((await request(app).get(`/api/v1/doctors/${ayeshaId}`)).body.data.bio, "Updated professional biography for Dr. Ayesha Rahman.");

  // Managers edit only doctors assigned to their branch; admins edit anyone.
  const mgrEdit = await as(app, manager).patch(`/api/v1/doctors/${kabirId}`).send({ consultationFee: 1600 });
  assert.equal(mgrEdit.status, 200);
  assert.equal(mgrEdit.body.data.consultationFee, 1600);
  assert.equal((await as(app, manager).patch(`/api/v1/doctors/${arshadId}`).send({ consultationFee: 100 })).status, 403, "Dr. Arshad is Chattogram-only");
  const gulEdit = await as(app, managerGul).patch(`/api/v1/doctors/${farhanaId}`).send({ bio: "Gulshan neurologist with 13 years of experience." });
  assert.equal(gulEdit.status, 200);
  assert.equal(gulEdit.body.data.bio, "Gulshan neurologist with 13 years of experience.");
  assert.equal((await as(app, managerGul).patch(`/api/v1/doctors/${newDoc.doctor.id}`).send({ bio: "Not at my branch" })).status, 403);
  const adminEdit = await as(app, admin).patch(`/api/v1/doctors/${newDoc.doctor.id}`).send({ specializationId: dermatology, consultationFee: 900 });
  assert.equal(adminEdit.status, 200);
  assert.equal(adminEdit.body.data.specialization.slug, "dermatology");
  assert.equal(adminEdit.body.data.consultationFee, 900);
  assert.equal((await as(app, admin).patch(`/api/v1/doctors/${newDoc.doctor.id}`).send({ specializationId: "00000000-0000-4000-8000-000000000000" })).status, 422);
  assert.equal((await as(app, admin).patch("/api/v1/doctors/00000000-0000-4000-8000-000000000000").send({ bio: "Ghost" })).status, 404);

  // Branch assignments.
  const newId = newDoc.doctor.id;
  assert.equal((await as(app, reception).post(`/api/v1/doctors/${newId}/branches`).send({ branchId: data.branches.gul.id })).status, 403);
  assert.equal((await as(app, manager).post(`/api/v1/doctors/${newId}/branches`).send({ branchId: data.branches.gul.id })).status, 403);
  assert.equal((await as(app, admin).post(`/api/v1/doctors/${newId}/branches`).send({ branchId: "00000000-0000-4000-8000-000000000000" })).status, 422);
  assert.equal((await as(app, admin).post("/api/v1/doctors/00000000-0000-4000-8000-000000000000/branches").send({ branchId: data.branches.gul.id })).status, 404);
  const assigned = await as(app, admin).post(`/api/v1/doctors/${newId}/branches`).send({ branchId: data.branches.gul.id, consultationFee: 900 });
  assert.equal(assigned.status, 201);
  assert.equal(assigned.body.data.branchId, data.branches.gul.id);
  assert.equal(assigned.body.data.consultationFee, 900);
  assert.equal(assigned.body.data.isActive, true);
  assert.ok(await prisma.notification.findFirst({ where: { userId: newDoc.user.id, title: "Branch assignment updated" } }));
  assert.ok(await prisma.auditLog.findFirst({ where: { action: "DOCTOR_BRANCH_ASSIGNED", resourceId: newId, branchId: data.branches.gul.id } }));
  // Upsert updates the fee for an existing assignment.
  const reassigned = await as(app, managerGul).post(`/api/v1/doctors/${newId}/branches`).send({ branchId: data.branches.gul.id, consultationFee: 950 });
  assert.equal(reassigned.status, 201);
  assert.equal(reassigned.body.data.consultationFee, 950);
  assert.equal((await as(app, managerGul).post(`/api/v1/doctors/${newId}/branches`).send({ branchId: data.branches.dhk.id })).status, 403);
  const doctorNow = await request(app).get(`/api/v1/doctors/${newId}`);
  assert.deepEqual(doctorNow.body.data.assignments.map((a) => a.branchId).sort(), [data.branches.dhk.id, data.branches.gul.id].sort());

  // Removing assignments is blocked for other branches and when upcoming appointments exist.
  const removed = await as(app, managerGul).delete(`/api/v1/doctors/${newId}/branches/${data.branches.gul.id}`);
  assert.equal(removed.status, 200);
  assert.equal((await prisma.doctorBranchAssignment.findUnique({ where: { doctorId_branchId: { doctorId: newId, branchId: data.branches.gul.id } } })).isActive, false);
  assert.equal((await as(app, manager).delete(`/api/v1/doctors/${newId}/branches/${data.branches.dhk.id}`)).status, 200, "own-branch removal with no upcoming appointments");
  assert.equal((await request(app).get(`/api/v1/doctors/${newId}`)).status, 404, "a doctor with no active branch assignment is not listed publicly");
  const readded = await as(app, admin).post(`/api/v1/doctors/${newId}/branches`).send({ branchId: data.branches.gul.id, consultationFee: 900 });
  assert.equal(readded.status, 201);
  assert.equal(readded.body.data.isActive, true);
  assert.equal((await as(app, manager).delete(`/api/v1/doctors/${newId}/branches/${data.branches.gul.id}`)).status, 403, "not the manager's branch");
  assert.equal((await as(app, admin).delete(`/api/v1/doctors/${newId}/branches/${data.branches.ctg.id}`)).status, 404, "assignment never existed");
  assert.equal((await as(app, admin).delete(`/api/v1/doctors/${ayeshaId}/branches/${data.branches.dhk.id}`)).status, 409, "upcoming appointments block removal");
  assert.equal((await as(app, admin).delete(`/api/v1/doctors/${newId}/branches/${data.branches.gul.id}`)).status, 200);
  assert.ok(await prisma.auditLog.findFirst({ where: { action: "DOCTOR_BRANCH_REMOVED", resourceId: newId, branchId: data.branches.gul.id } }));
  // Re-assign the new doctor to Dhanmondi so they return to the public directory before the deactivation checks.
  assert.equal((await as(app, manager).post(`/api/v1/doctors/${newId}/branches`).send({ branchId: data.branches.dhk.id, consultationFee: 800 })).status, 201);
  assert.equal((await request(app).get("/api/v1/doctors")).body.meta.total, 10);

  // Deactivation: only doctors.manage roles, managers restricted to their own branch.
  for (const [who, token] of [["receptionist", reception], ["doctor", doctor], ["patient", patient]]) {
    assert.equal((await as(app, token).delete(`/api/v1/doctors/${ctgDocId}`)).status, 403, `${who} cannot deactivate doctors`);
  }
  assert.equal((await as(app, manager).delete(`/api/v1/doctors/${ctgDocId}`)).status, 403, "Chattogram doctor is outside the Dhanmondi manager's scope");
  assert.equal((await as(app, managerGul).delete(`/api/v1/doctors/${ctgDocId}`)).status, 403);
  assert.equal((await as(app, admin).delete("/api/v1/doctors/00000000-0000-4000-8000-000000000000")).status, 404);
  const deactivated = await as(app, admin).delete(`/api/v1/doctors/${ctgDocId}`);
  assert.equal(deactivated.status, 200);
  const ctgRow = await prisma.doctor.findUnique({ where: { id: ctgDocId }, include: { user: true, assignments: true } });
  assert.equal(ctgRow.isActive, false);
  assert.equal(ctgRow.user.status, "SUSPENDED");
  assert.ok(ctgRow.assignments.every((a) => a.isActive === false));
  assert.ok(await prisma.auditLog.findFirst({ where: { action: "DOCTOR_DEACTIVATED", resourceId: ctgDocId } }));
  assert.equal((await request(app).get(`/api/v1/doctors/${ctgDocId}`)).status, 404);
  assert.equal((await request(app).get("/api/v1/doctors")).body.meta.total, 9, "deactivated doctor drops out of the directory");
  assert.equal((await request(app).post("/api/v1/auth/login").send({ email: ctgDocEmail, password: "Doctor@12345" })).status, 403, "deactivated doctor cannot log in");
  assert.equal((await as(app, manager).delete(`/api/v1/doctors/${newId}`)).status, 200, "branch manager deactivates a doctor assigned to their branch");
  assert.equal((await request(app).get("/api/v1/doctors")).body.meta.total, 8);
  assert.equal((await prisma.doctor.findUnique({ where: { id: newId } })).isActive, false);
  assert.equal((await prisma.user.findUnique({ where: { id: newDoc.user.id } })).status, "SUSPENDED");
});

test("schedules, exceptions and doctor leaves: validation, overlap protection and role/branch scoping", async () => {
  const { app, prisma, data } = await setup();
  const admin = await login(app, EMAILS.admin);
  const manager = await login(app, EMAILS.manager);
  const managerGul = await login(app, EMAILS.managerGul);
  const reception = await login(app, EMAILS.reception);
  const doctor = await login(app, EMAILS.doctor);
  const patient = await login(app, EMAILS.patient);

  const ayeshaId = data.doctors.ayesha.doctor.id;
  const kabirId = data.doctors.kabir.doctor.id;
  const tanvirId = data.doctors.tanvir.doctor.id;
  const dhkId = data.branches.dhk.id;
  const gulId = data.branches.gul.id;

  /* ------------------------------ Schedules ------------------------------ */

  assert.equal((await request(app).get(`/api/v1/doctors/${ayeshaId}/schedules`)).status, 401);
  assert.equal((await as(app, patient).get(`/api/v1/doctors/${ayeshaId}/schedules`)).status, 403);
  const ownSchedules = await as(app, doctor).get(`/api/v1/doctors/${ayeshaId}/schedules`);
  assert.equal(ownSchedules.status, 200);
  assert.equal(ownSchedules.body.data.length, 17);
  assert.ok(ownSchedules.body.data.every((s) => s.doctorId === ayeshaId && s.branch?.timezone === "Asia/Dhaka"));
  assert.equal((await as(app, doctor).get(`/api/v1/doctors/${kabirId}/schedules`)).status, 403, "doctors only view their own schedules");
  const receptionSchedules = await as(app, reception).get(`/api/v1/doctors/${ayeshaId}/schedules`);
  assert.equal(receptionSchedules.status, 200);
  assert.equal(receptionSchedules.body.data.length, 14, "branch-scoped staff only see their own branch's schedules");
  assert.ok(receptionSchedules.body.data.every((s) => s.branchId === dhkId));
  assert.equal((await as(app, reception).get(`/api/v1/doctors/${ayeshaId}/schedules`).query({ branchId: gulId })).status, 403);
  const gulSchedules = await as(app, managerGul).get(`/api/v1/doctors/${ayeshaId}/schedules`);
  assert.equal(gulSchedules.status, 200);
  assert.equal(gulSchedules.body.data.length, 3, "Dr. Ayesha's Gulshan schedule is Sat/Mon/Wed evening");
  assert.ok(gulSchedules.body.data.every((s) => s.branchId === gulId));

  // Creation guards and validation (Dr. Kabir works Gulshan on Sun/Tue/Thu 17:00-21:00).
  const validSchedule = { branchId: gulId, dayOfWeek: 5, startTime: "09:00", endTime: "12:00", slotDuration: 20 };
  for (const [who, token] of [["receptionist", reception], ["patient", patient]]) {
    assert.equal((await as(app, token).post(`/api/v1/doctors/${kabirId}/schedules`).send(validSchedule)).status, 403, `${who} cannot create schedules`);
  }
  assert.equal((await as(app, manager).post(`/api/v1/doctors/${kabirId}/schedules`).send(validSchedule)).status, 403, "Dhanmondi manager cannot manage Gulshan schedules");
  assert.equal((await as(app, managerGul).post(`/api/v1/doctors/${ayeshaId}/schedules`).send({ ...validSchedule, branchId: dhkId })).status, 403);
  const badSchedules = [
    { ...validSchedule, dayOfWeek: 7 },
    { ...validSchedule, startTime: "9:00" },
    { ...validSchedule, endTime: "09:00" },
    { ...validSchedule, endTime: "08:30" },
    { ...validSchedule, slotDuration: 2 },
    { ...validSchedule, breakStart: "10:00" },
    { ...validSchedule, breakStart: "08:30", breakEnd: "09:30" },
    { ...validSchedule, breakStart: "11:00", breakEnd: "10:00" },
    { ...validSchedule, startTime: "07:00", endTime: "08:30" },
  ];
  for (const body of badSchedules) {
    assert.equal((await as(app, managerGul).post(`/api/v1/doctors/${kabirId}/schedules`).send(body)).status, 422, JSON.stringify(body));
  }
  // Overlap with an existing window, unassigned branch, unknown doctor.
  assert.equal((await as(app, managerGul).post(`/api/v1/doctors/${kabirId}/schedules`).send({ ...validSchedule, dayOfWeek: 2, startTime: "18:00", endTime: "19:00" })).status, 409);
  assert.equal((await as(app, admin).post(`/api/v1/doctors/${kabirId}/schedules`).send({ ...validSchedule, branchId: data.branches.ctg.id, startTime: "10:00", endTime: "11:00" })).status, 422, "not assigned to Chattogram");
  assert.equal((await as(app, admin).post(`/api/v1/doctors/${ayeshaId}/schedules`).send({ ...validSchedule, branchId: data.branches.ctg.id })).status, 422);
  assert.equal((await as(app, admin).post("/api/v1/doctors/00000000-0000-4000-8000-000000000000/schedules").send(validSchedule)).status, 404);
  // Break that falls outside the window is rejected as well.
  assert.equal((await as(app, managerGul).post(`/api/v1/doctors/${kabirId}/schedules`).send({ ...validSchedule, startTime: "10:00", endTime: "13:00", breakStart: "09:30", breakEnd: "10:30" })).status, 422);

  const createdSchedule = await as(app, managerGul).post(`/api/v1/doctors/${kabirId}/schedules`).send(validSchedule);
  assert.equal(createdSchedule.status, 201);
  const schedule = createdSchedule.body.data;
  assert.equal(schedule.doctorId, kabirId);
  assert.equal(schedule.branchId, gulId);
  assert.equal(schedule.dayOfWeek, 5);
  assert.equal(schedule.slotDuration, 20);
  assert.ok(await prisma.auditLog.findFirst({ where: { action: "SCHEDULE_CREATED", resourceId: schedule.id } }));
  // Non-overlapping second window on the same day is allowed.
  const secondWindow = await as(app, managerGul).post(`/api/v1/doctors/${kabirId}/schedules`).send({ ...validSchedule, startTime: "13:00", endTime: "15:00" });
  assert.equal(secondWindow.status, 201);

  // Updates.
  assert.equal((await as(app, reception).patch(`/api/v1/doctors/${kabirId}/schedules/${schedule.id}`).send({ slotDuration: 15 })).status, 403);
  assert.equal((await as(app, doctor).patch(`/api/v1/doctors/${kabirId}/schedules/${schedule.id}`).send({ slotDuration: 15 })).status, 403, "doctors cannot edit another doctor's schedule");
  assert.equal((await as(app, manager).patch(`/api/v1/doctors/${kabirId}/schedules/${schedule.id}`).send({ slotDuration: 15 })).status, 403);
  const updatedSchedule = await as(app, managerGul).patch(`/api/v1/doctors/${kabirId}/schedules/${schedule.id}`).send({ startTime: "09:30", endTime: "11:30", slotDuration: 15 });
  assert.equal(updatedSchedule.status, 200);
  assert.equal(updatedSchedule.body.data.startTime, "09:30");
  assert.equal(updatedSchedule.body.data.endTime, "11:30");
  assert.equal(updatedSchedule.body.data.slotDuration, 15);
  assert.ok(await prisma.auditLog.findFirst({ where: { action: "SCHEDULE_UPDATED", resourceId: schedule.id } }));
  assert.equal((await as(app, managerGul).patch(`/api/v1/doctors/${kabirId}/schedules/${schedule.id}`).send({ startTime: "12:00" })).status, 422, "start would be after end");
  assert.equal((await as(app, managerGul).patch(`/api/v1/doctors/${kabirId}/schedules/${schedule.id}`).send({ dayOfWeek: 2, startTime: "18:00", endTime: "19:00" })).status, 409, "would overlap the Tuesday 17:00-21:00 window");
  assert.equal((await as(app, managerGul).patch(`/api/v1/doctors/${kabirId}/schedules/${schedule.id}`).send({ startTime: "07:00", endTime: "07:30" })).status, 422, "outside branch hours");
  assert.equal((await as(app, managerGul).patch(`/api/v1/doctors/${kabirId}/schedules/${schedule.id}`).send({ slotDuration: 1 })).status, 422);
  assert.equal((await as(app, managerGul).patch(`/api/v1/doctors/${kabirId}/schedules/00000000-0000-4000-8000-000000000000`).send({ slotDuration: 15 })).status, 404);
  assert.equal((await as(app, admin).patch(`/api/v1/doctors/${ayeshaId}/schedules/${schedule.id}`).send({ slotDuration: 15 })).status, 404, "schedule must belong to the doctor in the path");

  // Deletion.
  assert.equal((await as(app, reception).delete(`/api/v1/doctors/${kabirId}/schedules/${schedule.id}`)).status, 403);
  assert.equal((await as(app, doctor).delete(`/api/v1/doctors/${kabirId}/schedules/${schedule.id}`)).status, 403);
  assert.equal((await as(app, manager).delete(`/api/v1/doctors/${kabirId}/schedules/${schedule.id}`)).status, 403);
  assert.equal((await as(app, managerGul).delete(`/api/v1/doctors/${kabirId}/schedules/${schedule.id}`)).status, 200);
  assert.equal((await as(app, managerGul).delete(`/api/v1/doctors/${kabirId}/schedules/${schedule.id}`)).status, 404);
  assert.ok(await prisma.auditLog.findFirst({ where: { action: "SCHEDULE_DELETED", resourceId: schedule.id } }));

  /* --------------------------- Schedule exceptions ------------------------ */

  const exceptionDate = addDays(data.today, 20);
  const exceptionBody = { branchId: gulId, date: exceptionDate, isClosed: true, note: "Clinic maintenance" };
  for (const [who, token] of [["receptionist", reception], ["patient", patient]]) {
    assert.equal((await as(app, token).post(`/api/v1/doctors/${kabirId}/exceptions`).send(exceptionBody)).status, 403, `${who} cannot create exceptions`);
    assert.equal((await as(app, token).delete(`/api/v1/doctors/${kabirId}/exceptions/00000000-0000-4000-8000-000000000000`)).status, 403, `${who} cannot delete exceptions`);
  }
  assert.equal((await as(app, manager).post(`/api/v1/doctors/${kabirId}/exceptions`).send(exceptionBody)).status, 403, "Dhanmondi manager cannot edit Gulshan exceptions");
  assert.equal((await as(app, managerGul).post(`/api/v1/doctors/${kabirId}/exceptions`).send({ ...exceptionBody, branchId: dhkId })).status, 403);
  assert.equal((await as(app, managerGul).post(`/api/v1/doctors/${kabirId}/exceptions`).send({ ...exceptionBody, date: "20-01-2026" })).status, 422);
  assert.equal((await as(app, managerGul).post(`/api/v1/doctors/${kabirId}/exceptions`).send({ ...exceptionBody, isClosed: false })).status, 422, "partial-day exceptions need start and end times");
  assert.equal((await as(app, managerGul).post(`/api/v1/doctors/${kabirId}/exceptions`).send({ ...exceptionBody, isClosed: false, startTime: "18:00", endTime: "17:00" })).status, 422);
  assert.equal((await as(app, managerGul).post(`/api/v1/doctors/${kabirId}/exceptions`).send({ ...exceptionBody, isClosed: false, startTime: "18:00", endTime: "18:30" })).status, 201, "partial-day exception with valid times");
  assert.equal((await as(app, admin).post(`/api/v1/doctors/${kabirId}/exceptions`).send({ ...exceptionBody, branchId: data.branches.ctg.id })).status, 422, "doctor not assigned to Chattogram");
  assert.equal((await as(app, admin).post("/api/v1/doctors/00000000-0000-4000-8000-000000000000/exceptions").send(exceptionBody)).status, 404);
  // A second exception on the same date for the same doctor/branch is refused (the partial-day one from above).
  assert.equal((await as(app, managerGul).post(`/api/v1/doctors/${kabirId}/exceptions`).send(exceptionBody)).status, 409, "one exception per doctor/branch/date");
  const closedBody = { ...exceptionBody, date: addDays(data.today, 21), note: "Clinic maintenance" };
  const closedException = await as(app, managerGul).post(`/api/v1/doctors/${kabirId}/exceptions`).send(closedBody);
  assert.equal(closedException.status, 201);
  assert.equal(closedException.body.data.isClosed, true);
  assert.equal(closedException.body.data.startTime, null);
  assert.equal(closedException.body.data.endTime, null);
  assert.equal(closedException.body.data.note, "Clinic maintenance");
  assert.ok(await prisma.auditLog.findFirst({ where: { action: "SCHEDULE_EXCEPTION_CREATED", resourceId: closedException.body.data.id } }));
  assert.equal((await as(app, managerGul).post(`/api/v1/doctors/${kabirId}/exceptions`).send(closedBody)).status, 409, "one exception per doctor/branch/date");
  const listedExceptions = await as(app, managerGul).get(`/api/v1/doctors/${kabirId}/exceptions`);
  assert.equal(listedExceptions.status, 200);
  assert.equal(listedExceptions.body.data.length, 2, "Gulshan manager lists both Gulshan exceptions");
  assert.equal((await as(app, manager).get(`/api/v1/doctors/${kabirId}/exceptions`)).body.data.length, 0, "Dhanmondi manager sees no Gulshan exceptions");
  assert.equal((await as(app, manager).get(`/api/v1/doctors/${kabirId}/exceptions?branchId=${gulId}`)).status, 403);
  assert.equal((await as(app, doctor).get(`/api/v1/doctors/${kabirId}/exceptions`)).status, 403, "another doctor cannot list exceptions");
  assert.equal((await as(app, reception).get(`/api/v1/doctors/${kabirId}/exceptions`)).status, 200);
  assert.equal((await as(app, patient).get(`/api/v1/doctors/${kabirId}/exceptions`)).status, 403);
  assert.equal((await as(app, manager).delete(`/api/v1/doctors/${kabirId}/exceptions/${closedException.body.data.id}`)).status, 403);
  assert.equal((await as(app, doctor).delete(`/api/v1/doctors/${kabirId}/exceptions/${closedException.body.data.id}`)).status, 403);
  assert.equal((await as(app, admin).delete(`/api/v1/doctors/${kabirId}/exceptions/${closedException.body.data.id}`)).status, 200);
  assert.equal((await as(app, admin).delete(`/api/v1/doctors/${kabirId}/exceptions/${closedException.body.data.id}`)).status, 404);
  assert.ok(await prisma.auditLog.findFirst({ where: { action: "SCHEDULE_EXCEPTION_DELETED", resourceId: closedException.body.data.id } }));

  /* --------------------------------- Leaves ------------------------------- */

  // Leave listings.
  assert.equal((await request(app).get("/api/v1/leaves")).status, 401);
  assert.equal((await as(app, reception).get("/api/v1/leaves")).status, 403);
  assert.equal((await as(app, patient).get("/api/v1/leaves")).status, 403);
  const allLeaves = await as(app, admin).get("/api/v1/leaves");
  assert.equal(allLeaves.status, 200);
  assert.equal(allLeaves.body.meta.total, 2);
  const pendingOnly = await as(app, admin).get("/api/v1/leaves").query({ status: "PENDING" });
  assert.equal(pendingOnly.body.meta.total, 1);
  assert.equal(pendingOnly.body.data[0].doctor.user.fullName, "Tanvir Ahmed");
  const mgrLeaves = await as(app, manager).get("/api/v1/leaves");
  assert.equal(mgrLeaves.body.meta.total, 1, "Dhanmondi manager sees Tanvir's leave; Arshad (Chattogram-only) is out of scope");
  assert.equal((await as(app, managerGul).get("/api/v1/leaves")).body.meta.total, 0);
  const ownLeaves = await as(app, doctor).get("/api/v1/leaves");
  assert.equal(ownLeaves.body.meta.total, 0, "Dr. Ayesha has no seeded leave requests");
  const ayeshaLeavesPath = await as(app, doctor).get(`/api/v1/doctors/${ayeshaId}/leaves`);
  assert.equal(ayeshaLeavesPath.status, 200);
  assert.equal((await as(app, doctor).get(`/api/v1/doctors/${kabirId}/leaves`)).status, 403);
  assert.equal((await as(app, reception).get(`/api/v1/doctors/${tanvirId}/leaves`)).status, 200);
  assert.equal((await as(app, patient).get(`/api/v1/doctors/${tanvirId}/leaves`)).status, 403);
  assert.equal((await as(app, manager).get(`/api/v1/doctors/${tanvirId}/leaves`)).body.data.length, 1);
  assert.equal((await as(app, managerGul).get(`/api/v1/doctors/${tanvirId}/leaves`)).status, 403, "Dr. Tanvir is not assigned to Gulshan");

  // Requesting leave.
  const leaveStart = addDays(data.today, 15);
  const leaveEnd = addDays(data.today, 16);
  for (const [who, token] of [["receptionist", reception], ["patient", patient]]) {
    assert.equal((await as(app, token).post(`/api/v1/doctors/${ayeshaId}/leaves`).send({ startDate: leaveStart, endDate: leaveEnd, reason: "Family function" })).status, 403, `${who} cannot request leave`);
  }
  assert.equal((await as(app, doctor).post(`/api/v1/doctors/${kabirId}/leaves`).send({ startDate: leaveStart, endDate: leaveEnd, reason: "Not my profile" })).status, 403);
  assert.equal((await as(app, doctor).post(`/api/v1/doctors/${ayeshaId}/leaves`).send({ startDate: leaveEnd, endDate: leaveStart, reason: "Backwards dates" })).status, 422);
  assert.equal((await as(app, doctor).post(`/api/v1/doctors/${ayeshaId}/leaves`).send({ startDate: leaveStart, endDate: leaveEnd, reason: "x" })).status, 422);
  assert.equal((await as(app, doctor).post(`/api/v1/doctors/${ayeshaId}/leaves`).send({ startDate: "15-01-2026", endDate: leaveEnd, reason: "Bad date format" })).status, 422);
  assert.equal((await as(app, doctor).post(`/api/v1/doctors/${ayeshaId}/leaves`).send({ startDate: leaveStart, endDate: leaveEnd, reason: "Unassigned branch", branchId: data.branches.ctg.id })).status, 422);
  const ownLeave = await as(app, doctor).post(`/api/v1/doctors/${ayeshaId}/leaves`).send({ startDate: leaveStart, endDate: leaveEnd, reason: "Family function", branchId: dhkId });
  assert.equal(ownLeave.status, 201);
  assert.equal(ownLeave.body.data.status, "PENDING");
  assert.equal(ownLeave.body.data.doctorId, ayeshaId);
  assert.equal(ownLeave.body.data.branchId, dhkId);
  assert.ok(await prisma.auditLog.findFirst({ where: { action: "LEAVE_REQUESTED", resourceId: ownLeave.body.data.id } }));
  // Manager submits for a doctor in their branch; branch defaults to their own.
  const mgrLeave = await as(app, manager).post(`/api/v1/doctors/${ayeshaId}/leaves`).send({ startDate: addDays(data.today, 22), endDate: addDays(data.today, 22), reason: "CME conference" });
  assert.equal(mgrLeave.status, 201);
  assert.equal(mgrLeave.body.data.branchId, dhkId);
  assert.equal(mgrLeave.body.data.requestedById, data.staff.managerDhk.id);
  assert.equal((await as(app, manager).post(`/api/v1/doctors/${ayeshaId}/leaves`).send({ startDate: leaveStart, endDate: leaveEnd, reason: "Other branch", branchId: gulId })).status, 403);
  assert.equal((await as(app, managerGul).post(`/api/v1/doctors/${tanvirId}/leaves`).send({ startDate: leaveStart, endDate: leaveEnd, reason: "Not my branch doctor" })).status, 403);
  assert.equal((await as(app, admin).post("/api/v1/doctors/00000000-0000-4000-8000-000000000000/leaves").send({ startDate: leaveStart, endDate: leaveEnd, reason: "Ghost doctor" })).status, 404);

  // Reviewing leave: only pending requests, branch-scoped for managers.
  const tanvirLeaveId = pendingOnly.body.data[0].id;
  assert.equal((await as(app, managerGul).patch(`/api/v1/leaves/${tanvirLeaveId}`).send({ status: "APPROVED" })).status, 403);
  assert.equal((await as(app, reception).patch(`/api/v1/leaves/${tanvirLeaveId}`).send({ status: "APPROVED" })).status, 403);
  assert.equal((await as(app, manager).patch(`/api/v1/leaves/${tanvirLeaveId}`).send({ status: "MAYBE" })).status, 422);
  assert.equal((await as(app, manager).patch(`/api/v1/leaves/${tanvirLeaveId}`).send({ status: "APPROVED", note: "Approved — please arrange cover." })).status, 200);
  const tanvirLeaveRow = await prisma.doctorLeave.findUnique({ where: { id: tanvirLeaveId } });
  assert.equal(tanvirLeaveRow.status, "APPROVED");
  assert.equal(tanvirLeaveRow.reviewedById, data.staff.managerDhk.id);
  assert.ok(await prisma.notification.findFirst({ where: { userId: data.doctors.tanvir.user.id, title: "Leave request approved", resourceId: tanvirLeaveId } }));
  assert.ok(await prisma.auditLog.findFirst({ where: { action: "LEAVE_APPROVED", resourceId: tanvirLeaveId } }));
  assert.equal((await as(app, manager).patch(`/api/v1/leaves/${tanvirLeaveId}`).send({ status: "REJECTED" })).status, 409, "already reviewed");
  assert.equal((await as(app, admin).patch("/api/v1/leaves/00000000-0000-4000-8000-000000000000").send({ status: "APPROVED" })).status, 404);
});
