/**
 * OpenAPI 3.0 specification for the CareGuid Healthcare & Diagnostic Center API.
 * Served at /api-docs (Swagger UI) and /api-docs.json.
 */

const json = (schema = { type: "object" }) => ({ "application/json": { schema } });
const ok = (description = "Success", schema) => ({ description, content: json(schema) });
const created = (description = "Created", schema) => ({ description, content: json(schema) });
const noContent = (description = "No content") => ({ description });

const ref = (name) => ({ $ref: `#/components/schemas/${name}` });
const paramRef = (name) => ({ $ref: `#/components/parameters/${name}` });

const VALIDATION_ERROR = { $ref: "#/components/responses/ValidationError" };
const AUTH_ERROR = { $ref: "#/components/responses/Unauthorized" };
const FORBIDDEN = { $ref: "#/components/responses/Forbidden" };
const NOT_FOUND = { $ref: "#/components/responses/NotFound" };
const CONFLICT = { $ref: "#/components/responses/Conflict" };

const uuid = { type: "string", format: "uuid" };
const dateStr = { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$", example: "2026-12-30" };
const timeStr = { type: "string", pattern: "^([01]\\d|2[0-3]):[0-5]\\d$", example: "10:00" };

function op({ tag, summary, description, auth = true, params = [], body, query, responses = {}, security }) {
  const operation = {
    tags: [tag],
    summary,
    ...(description ? { description } : {}),
    ...(auth ? { security: security || [{ bearerAuth: [] }, { cookieAuth: [] }] } : { security: [] }),
    ...(params.length || query?.length ? { parameters: [...params, ...(query || [])] } : {}),
    ...(body ? { requestBody: { required: true, content: json(body) } } : {}),
    responses: {
      200: ok(),
      ...(auth ? { 401: AUTH_ERROR, 403: FORBIDDEN } : {}),
      ...responses,
    },
  };
  return operation;
}

const idParam = (name = "id", description = "Resource UUID") => ({ name, in: "path", required: true, description, schema: uuid });
const q = (name, description, schema = { type: "string" }, required = false) => ({ name, in: "query", required, description, schema });

const commonListQuery = [
  q("page", "Page number (1-based)", { type: "integer", minimum: 1, default: 1 }),
  q("limit", "Items per page (max 100)", { type: "integer", minimum: 1, maximum: 100, default: 10 }),
  q("search", "Free-text search where supported"),
];

const paths = {
  "/health": {
    get: {
      tags: ["System"],
      summary: "Liveness and database connectivity check",
      security: [],
      responses: { 200: ok("Service healthy", { type: "object", properties: { success: { type: "boolean" }, message: { type: "string" }, data: { type: "object", properties: { status: { type: "string" }, database: { type: "string" }, timestamp: { type: "string", format: "date-time" } } } } }) },
    },
  },

  /* ------------------------------- Auth ------------------------------- */
  "/auth/config": {
    get: op({ tag: "Auth", summary: "Public auth configuration", auth: false }),
  },
  "/auth/register": {
    post: op({
      tag: "Auth",
      summary: "Register a patient account (public registration is PATIENT-only)",
      auth: false,
      body: ref("RegisterRequest"),
      responses: { 201: created("Registered and signed in"), 409: CONFLICT, 422: VALIDATION_ERROR },
    }),
  },
  "/auth/login": {
    post: op({
      tag: "Auth",
      summary: "Sign in with email and password (sets httpOnly dt_token cookie and returns JWT)",
      auth: false,
      body: ref("LoginRequest"),
      responses: { 401: AUTH_ERROR, 422: VALIDATION_ERROR },
    }),
  },
  "/auth/logout": {
    post: op({ tag: "Auth", summary: "Clear auth cookie", auth: false }),
  },
  "/auth/me": {
    get: op({ tag: "Auth", summary: "Current user profile, role, branch and permissions" }),
    patch: op({ tag: "Auth", summary: "Update own basic profile", body: { type: "object", properties: { fullName: { type: "string" }, phone: { type: "string" }, avatar: { type: "string" } } } }),
  },
  "/auth/change-password": {
    post: op({ tag: "Auth", summary: "Change own password", body: { type: "object", required: ["currentPassword", "newPassword"], properties: { currentPassword: { type: "string" }, newPassword: { type: "string", minLength: 8 } } } }),
  },
  "/auth/socket-token": {
    get: op({ tag: "Auth", summary: "Short-lived Socket.IO token (15 minutes) for realtime queue/lab/notification events" }),
  },

  /* ------------------------------ Public ------------------------------ */
  "/public/organization": {
    get: op({ tag: "Public", summary: "Organization profile with active branches", auth: false }),
  },
  "/public/specializations": {
    get: op({ tag: "Public", summary: "Active medical specializations with doctor counts", auth: false }),
  },

  /* ----------------------------- Branches ----------------------------- */
  "/branches/admin": {
    get: op({ tag: "Branches", summary: "List all branches with usage counters (SUPER_ADMIN)" }),
  },
  "/branches/{id}": {
    patch: op({
      tag: "Branches",
      summary: "Update a branch (SUPER_ADMIN, or BRANCH_MANAGER for own branch contact/hours)",
      params: [idParam()],
      body: { type: "object", properties: { name: { type: "string" }, address: { type: "string" }, city: { type: "string" }, phone: { type: "string" }, email: { type: "string" }, openTime: timeStr, closeTime: timeStr, timezone: { type: "string" }, isActive: { type: "boolean" } } },
    }),
  },
  "/branches": {
    get: op({ tag: "Branches", summary: "List active branches (public)", auth: false }),
    post: op({
      tag: "Branches",
      summary: "Create a branch (SUPER_ADMIN)",
      body: { type: "object", required: ["name", "code", "address", "city"], properties: { name: { type: "string" }, code: { type: "string" }, address: { type: "string" }, city: { type: "string" }, phone: { type: "string" }, email: { type: "string" }, openTime: timeStr, closeTime: timeStr, timezone: { type: "string" } } },
      responses: { 201: created(), 422: VALIDATION_ERROR },
    }),
  },

  /* ------------------------------ Staff ------------------------------- */
  "/users": {
    get: op({
      tag: "Staff",
      summary: "List staff accounts (SUPER_ADMIN all; BRANCH_MANAGER own branch non-doctor staff)",
      query: [...commonListQuery, q("role", "Filter by staff role"), q("status", "ACTIVE or SUSPENDED"), q("branchId", "Filter by branch (SUPER_ADMIN only)", uuid)],
    }),
    post: op({
      tag: "Staff",
      summary: "Create a staff account (SUPER_ADMIN any non-patient role; BRANCH_MANAGER branch staff only)",
      body: ref("StaffCreateRequest"),
      responses: { 201: created(), 409: CONFLICT, 422: VALIDATION_ERROR },
    }),
  },
  "/users/{id}": {
    patch: op({
      tag: "Staff",
      summary: "Update staff profile (role and branch changes are SUPER_ADMIN only)",
      params: [idParam()],
      body: { type: "object", properties: { fullName: { type: "string" }, phone: { type: "string" }, avatar: { type: "string" }, role: { $ref: "#/components/schemas/StaffRole" }, branchId: { ...uuid, nullable: true } } },
    }),
  },
  "/users/{id}/status": {
    patch: op({
      tag: "Staff",
      summary: "Activate or suspend a staff account",
      params: [idParam()],
      body: { type: "object", required: ["status"], properties: { status: { type: "string", enum: ["ACTIVE", "SUSPENDED"] } } },
    }),
  },

  /* ------------------------------ Doctors ----------------------------- */
  "/doctors": {
    get: op({
      tag: "Doctors",
      summary: "Public doctor directory with optional filters",
      auth: false,
      query: [...commonListQuery, q("branchId", "Doctors practising at branch", uuid), q("specializationId", "Filter by specialization id", uuid), q("specialization", "Filter by specialization slug")],
    }),
    post: op({
      tag: "Doctors",
      summary: "Create a doctor account and branch assignment (SUPER_ADMIN, BRANCH_MANAGER own branch)",
      body: ref("DoctorCreateRequest"),
      responses: { 201: created(), 409: CONFLICT, 422: VALIDATION_ERROR },
    }),
  },
  "/doctors/{id}": {
    get: op({ tag: "Doctors", summary: "Public doctor profile, schedules and branch assignments", auth: false, params: [idParam()] }),
    patch: op({
      tag: "Doctors",
      summary: "Update doctor profile (SUPER_ADMIN, BRANCH_MANAGER, or the doctor themself)",
      params: [idParam()],
      body: { type: "object", properties: { fullName: { type: "string" }, phone: { type: "string" }, avatar: { type: "string" }, specializationId: uuid, qualifications: { type: "string" }, experienceYears: { type: "integer" }, consultationFee: { type: "number" }, bio: { type: "string" }, languages: { type: "string" } } },
    }),
    delete: op({ tag: "Doctors", summary: "Deactivate a doctor (soft delete, SUPER_ADMIN / BRANCH_MANAGER)", params: [idParam()] }),
  },
  "/doctors/{id}/availability": {
    get: op({
      tag: "Availability",
      summary: "Backend-generated slots for one doctor/branch/day (past, booked, held, unavailable marked)",
      auth: false,
      params: [idParam()],
      query: [q("date", "Local date YYYY-MM-DD", dateStr, true), q("branchId", "Branch id (defaults to first active assignment)", uuid)],
    }),
  },
  "/doctors/{id}/availability/month": {
    get: op({
      tag: "Availability",
      summary: "Per-day availability summary for a month",
      auth: false,
      params: [idParam()],
      query: [q("month", "Month YYYY-MM", { type: "string", pattern: "^\\d{4}-\\d{2}$" }, true), q("branchId", "Branch id", uuid)],
    }),
  },
  "/availability/doctors/{doctorId}/slots": {
    get: op({
      tag: "Availability",
      summary: "Alias: slots for one doctor/branch/day",
      auth: false,
      params: [idParam("doctorId", "Doctor id")],
      query: [q("date", "Local date YYYY-MM-DD", dateStr, true), q("branchId", "Branch id", uuid)],
    }),
  },
  "/availability/doctors/{doctorId}/month": {
    get: op({
      tag: "Availability",
      summary: "Alias: monthly availability summary",
      auth: false,
      params: [idParam("doctorId", "Doctor id")],
      query: [q("month", "Month YYYY-MM", { type: "string" }, true), q("branchId", "Branch id", uuid)],
    }),
  },
  "/doctors/{id}/follow": {
    post: op({ tag: "Doctors", summary: "Follow a doctor (PATIENT)", params: [idParam()] }),
    delete: op({ tag: "Doctors", summary: "Unfollow a doctor (PATIENT)", params: [idParam()] }),
  },
  "/doctors/{id}/follow-status": {
    get: op({ tag: "Doctors", summary: "Whether the signed-in patient follows this doctor", params: [idParam()] }),
  },
  "/doctors/{id}/branches": {
    post: op({
      tag: "Doctors",
      summary: "Assign doctor to a branch with optional branch-specific fee",
      params: [idParam()],
      body: { type: "object", required: ["branchId"], properties: { branchId: uuid, consultationFee: { type: "number" } } },
      responses: { 201: created(), 422: VALIDATION_ERROR },
    }),
  },
  "/doctors/{id}/branches/{branchId}": {
    delete: op({ tag: "Doctors", summary: "Remove doctor from a branch (blocked while upcoming appointments exist)", params: [idParam(), idParam("branchId", "Branch id")], responses: { 409: CONFLICT } }),
  },
  "/doctors/{id}/schedules": {
    get: op({ tag: "Schedules", summary: "List doctor schedules", params: [idParam()], query: [q("branchId", "Filter by branch", uuid)] }),
    post: op({
      tag: "Schedules",
      summary: "Create a recurring weekly schedule window (validated against branch hours and overlaps)",
      params: [idParam()],
      body: ref("ScheduleRequest"),
      responses: { 201: created(), 409: CONFLICT, 422: VALIDATION_ERROR },
    }),
  },
  "/doctors/{id}/schedules/{scheduleId}": {
    patch: op({
      tag: "Schedules",
      summary: "Update a schedule window",
      params: [idParam(), idParam("scheduleId", "Schedule id")],
      body: ref("ScheduleRequest"),
    }),
    delete: op({ tag: "Schedules", summary: "Delete a schedule window", params: [idParam(), idParam("scheduleId", "Schedule id")] }),
  },
  "/doctors/{id}/exceptions": {
    get: op({ tag: "Schedules", summary: "List doctor schedule exceptions", params: [idParam()], query: [q("branchId", "Filter by branch", uuid)] }),
    post: op({
      tag: "Schedules",
      summary: "Create a date-specific schedule exception (closed day or custom hours)",
      params: [idParam()],
      body: { type: "object", required: ["branchId", "date"], properties: { branchId: uuid, date: dateStr, isClosed: { type: "boolean", default: true }, startTime: timeStr, endTime: timeStr, note: { type: "string" } } },
      responses: { 201: created(), 409: CONFLICT },
    }),
  },
  "/doctors/{id}/exceptions/{exceptionId}": {
    delete: op({ tag: "Schedules", summary: "Delete a schedule exception", params: [idParam(), idParam("exceptionId", "Exception id")] }),
  },
  "/doctors/{id}/leaves": {
    get: op({ tag: "Leaves", summary: "List doctor leave requests", params: [idParam()] }),
    post: op({
      tag: "Leaves",
      summary: "Submit a leave request (pending until approved)",
      params: [idParam()],
      body: { type: "object", required: ["startDate", "endDate", "reason"], properties: { startDate: dateStr, endDate: dateStr, reason: { type: "string" }, branchId: { ...uuid, nullable: true } } },
      responses: { 201: created(), 422: VALIDATION_ERROR },
    }),
  },
  "/leaves": {
    get: op({ tag: "Leaves", summary: "List leave requests scoped to role", query: [...commonListQuery, q("status", "PENDING, APPROVED or REJECTED")] }),
  },
  "/leaves/{id}": {
    patch: op({
      tag: "Leaves",
      summary: "Approve or reject a leave request (notifies affected patients when approved)",
      params: [idParam()],
      body: { type: "object", required: ["status"], properties: { status: { type: "string", enum: ["APPROVED", "REJECTED"] }, note: { type: "string" } } },
      responses: { 409: CONFLICT },
    }),
  },

  /* ----------------------------- Patients ----------------------------- */
  "/patients/me": {
    get: op({ tag: "Patients", summary: "Signed-in patient profile with counts and recent appointments" }),
    patch: op({
      tag: "Patients",
      summary: "Update own patient profile",
      body: { type: "object", properties: { dateOfBirth: dateStr, gender: { type: "string", enum: ["", "male", "female", "other"] }, bloodGroup: { type: "string" }, address: { type: "string" }, emergencyContactName: { type: "string" }, emergencyContactPhone: { type: "string" }, phone: { type: "string" }, avatar: { type: "string" } } },
    }),
  },
  "/patients/me/following": {
    get: op({ tag: "Patients", summary: "Doctors followed by the signed-in patient" }),
  },
  "/patients": {
    get: op({ tag: "Patients", summary: "List patients in caller scope", query: [...commonListQuery, q("branchId", "Branch filter (SUPER_ADMIN)", uuid)] }),
    post: op({ tag: "Patients", summary: "Register a patient on their behalf (staff)", body: ref("PatientCreateRequest"), responses: { 201: created(), 409: CONFLICT } }),
  },
  "/patients/{id}": {
    get: op({ tag: "Patients", summary: "Patient detail with recent appointments and invoices", params: [idParam()] }),
    patch: op({ tag: "Patients", summary: "Update patient profile", params: [idParam()] }),
    delete: op({ tag: "Patients", summary: "Deactivate patient account (blocked when upcoming appointments exist)", params: [idParam()], responses: { 409: CONFLICT } }),
  },

  /* --------------------------- Appointments --------------------------- */
  "/appointments/holds": {
    post: op({
      tag: "Appointments",
      summary: "Create a temporary slot hold (default TTL 5 minutes). Send Idempotency-Key to make retries safe.",
      params: [{ name: "Idempotency-Key", in: "header", required: false, schema: { type: "string", maxLength: 120 }, description: "Client-generated key to replay the same hold" }],
      body: { type: "object", required: ["doctorId", "branchId", "date", "startTime"], properties: { doctorId: uuid, branchId: uuid, date: dateStr, startTime: timeStr, patientId: { ...uuid, nullable: true } } },
      responses: { 201: created("Slot held", { type: "object", properties: { id: uuid, expiresAt: { type: "string", format: "date-time" }, expiresInSeconds: { type: "integer" } } }), 409: CONFLICT, 422: VALIDATION_ERROR },
    }),
  },
  "/appointments/holds/{id}": {
    delete: op({ tag: "Appointments", summary: "Release an active slot hold", params: [idParam()] }),
  },
  "/appointments": {
    post: op({
      tag: "Appointments",
      summary: "Book an appointment. Backend revalidates availability, consumes hold (if any) and prevents double booking via advisory lock + DB exclusion constraint. Supports Idempotency-Key header or body key.",
      params: [{ name: "Idempotency-Key", in: "header", required: false, schema: { type: "string", maxLength: 120 } }],
      body: ref("BookingRequest"),
      responses: { 201: created("Appointment confirmed"), 409: CONFLICT, 422: VALIDATION_ERROR },
    }),
    get: op({
      tag: "Appointments",
      summary: "List appointments scoped to the caller (patient/doctor/branch/organization)",
      query: [...commonListQuery, q("status", "Comma-separated statuses"), q("date", "Local date YYYY-MM-DD", dateStr), q("branchId", "Branch filter", uuid), q("doctorId", "Doctor filter", uuid), q("patientId", "Patient filter", uuid)],
    }),
  },
  "/appointments/{id}": {
    get: op({ tag: "Appointments", summary: "Appointment detail", params: [idParam()] }),
  },
  "/appointments/{id}/history": {
    get: op({ tag: "Appointments", summary: "Appointment status audit trail", params: [idParam()] }),
  },
  "/appointments/{id}/check-in": {
    post: op({ tag: "Appointments", summary: "Check in a confirmed appointment and issue a queue number", params: [idParam()], responses: { 409: CONFLICT } }),
  },
  "/appointments/{id}/start": {
    post: op({ tag: "Appointments", summary: "Start consultation (moves queue entry to IN_CONSULTATION)", params: [idParam()], responses: { 409: CONFLICT } }),
  },
  "/appointments/{id}/cancel": {
    post: op({ tag: "Appointments", summary: "Cancel an appointment (patient owner or branch staff)", params: [idParam()], body: { type: "object", properties: { reason: { type: "string" } } }, responses: { 409: CONFLICT } }),
  },
  "/appointments/{id}/no-show": {
    post: op({ tag: "Appointments", summary: "Mark appointment as no-show", params: [idParam()], body: { type: "object", properties: { note: { type: "string" } } }, responses: { 409: CONFLICT } }),
  },
  "/appointments/{id}/reschedule": {
    post: op({
      tag: "Appointments",
      summary: "Reschedule into a new available slot (old appointment becomes RESCHEDULED, new booking is created)",
      params: [idParam()],
      body: { type: "object", required: ["date", "startTime"], properties: { date: dateStr, startTime: timeStr, branchId: uuid, reason: { type: "string" } } },
      responses: { 201: created(), 409: CONFLICT },
    }),
  },
  "/appointments/{id}/consultation": {
    post: op({
      tag: "Consultations",
      summary: "Doctor records consultation: completes appointment, generates consultation invoice and optional diagnostic order with invoice",
      params: [idParam()],
      body: ref("ConsultationRequest"),
      responses: { 201: created("Consultation recorded"), 409: CONFLICT, 422: VALIDATION_ERROR },
    }),
  },

  /* ------------------------------- Queue ------------------------------ */
  "/queue/public": {
    get: op({ tag: "Queue", summary: "Privacy-masked waiting room display for a branch (today)", auth: false, query: [q("branchId", "Branch id", uuid, true), q("doctorId", "Optional doctor filter", uuid)] }),
  },
  "/queue/my": {
    get: op({ tag: "Queue", summary: "Signed-in patient's recent queue entries" }),
  },
  "/queue": {
    get: op({ tag: "Queue", summary: "Queue board for today or a chosen date", query: [q("branchId", "Branch filter", uuid), q("doctorId", "Doctor filter", uuid), q("date", "Local date YYYY-MM-DD", dateStr), q("status", "Comma-separated statuses"), q("page", "Page", { type: "integer" }), q("limit", "Limit", { type: "integer" })] }),
  },
  "/queue/{id}/call": {
    post: op({ tag: "Queue", summary: "Call the next waiting patient (realtime + notification)", params: [idParam()], responses: { 409: CONFLICT } }),
  },
  "/queue/{id}/start": {
    post: op({ tag: "Queue", summary: "Start consultation from the queue", params: [idParam()], responses: { 409: CONFLICT } }),
  },
  "/queue/{id}/complete": {
    post: op({ tag: "Queue", summary: "Complete a queue entry", params: [idParam()], responses: { 409: CONFLICT } }),
  },
  "/queue/{id}/skip": {
    post: op({ tag: "Queue", summary: "Skip a queue entry (marks checked-in appointment NO_SHOW)", params: [idParam()], responses: { 409: CONFLICT } }),
  },

  /* --------------------------- Consultations -------------------------- */
  "/consultations": {
    get: op({ tag: "Consultations", summary: "List consultation records visible to caller", query: [...commonListQuery, q("patientId", "Filter by patient", uuid), q("doctorId", "Filter by doctor", uuid), q("branchId", "Branch filter (SUPER_ADMIN)", uuid)] }),
  },
  "/consultations/{id}": {
    get: op({ tag: "Consultations", summary: "Consultation detail", params: [idParam()] }),
    patch: op({ tag: "Consultations", summary: "Edit consultation record (treating doctor only)", params: [idParam()], body: { type: "object", properties: { symptoms: { type: "string" }, diagnosis: { type: "string" }, notes: { type: "string" }, followUpInstructions: { type: "string" }, followUpDate: dateStr } } }),
  },

  /* ---------------------- Diagnostics & Laboratory -------------------- */
  "/diagnostics/catalog": {
    get: op({ tag: "Diagnostics", summary: "Diagnostic test catalog grouped by category", auth: false, query: [q("all", "Include inactive tests (admins only)", { type: "string", enum: ["true"] })] }),
  },
  "/diagnostics/categories": {
    post: op({ tag: "Diagnostics", summary: "Create diagnostic category", body: { type: "object", required: ["name"], properties: { name: { type: "string" }, description: { type: "string" } } }, responses: { 201: created() } }),
  },
  "/diagnostics/tests": {
    post: op({ tag: "Diagnostics", summary: "Create diagnostic test", body: ref("DiagnosticTestRequest"), responses: { 201: created(), 409: CONFLICT } }),
  },
  "/diagnostics/tests/{id}": {
    patch: op({ tag: "Diagnostics", summary: "Update diagnostic test or price", params: [idParam()], body: ref("DiagnosticTestRequest") }),
  },
  "/diagnostic-orders": {
    post: op({
      tag: "Diagnostics",
      summary: "Create a diagnostic order with an UNPAID invoice (lab ordering; receptionist, manager, admin)",
      body: { type: "object", required: ["patientId", "branchId", "testIds"], properties: { patientId: uuid, branchId: uuid, testIds: { type: "array", items: uuid, minItems: 1 }, notes: { type: "string" }, appointmentId: uuid, consultationId: uuid } },
      responses: { 201: created(), 422: VALIDATION_ERROR },
    }),
    get: op({ tag: "Diagnostics", summary: "List diagnostic orders visible to caller", query: [...commonListQuery, q("status", "Comma-separated order statuses"), q("branchId", "Branch filter", uuid), q("patientId", "Patient filter", uuid)] }),
  },
  "/diagnostic-orders/{id}": {
    get: op({ tag: "Diagnostics", summary: "Diagnostic order detail", params: [idParam()] }),
  },
  "/diagnostic-orders/{id}/authorize": {
    post: op({ tag: "Diagnostics", summary: "Authorize a requested order (doctor, manager, admin)", params: [idParam()], responses: { 409: CONFLICT } }),
  },
  "/diagnostic-orders/{id}/collect-sample": {
    post: op({ tag: "Diagnostics", summary: "Lab technician collects sample and advances order", params: [idParam()], body: { type: "object", properties: { sampleType: { type: "string", default: "Blood" } } }, responses: { 409: CONFLICT } }),
  },
  "/diagnostic-orders/{id}/items/{itemId}/result": {
    post: op({
      tag: "Diagnostics",
      summary: "Enter or update a laboratory result for an order item",
      params: [idParam(), idParam("itemId", "Order item id")],
      body: ref("LabResultRequest"),
      responses: { 409: CONFLICT, 422: VALIDATION_ERROR },
    }),
  },
  "/diagnostic-orders/{id}/report": {
    post: op({
      tag: "Diagnostics",
      summary: "Lab technician drafts/submits a medical report for review (requires all results)",
      params: [idParam()],
      body: { type: "object", required: ["summary"], properties: { summary: { type: "string" }, findings: { type: "string" } } },
      responses: { 201: created(), 409: CONFLICT, 422: VALIDATION_ERROR },
    }),
  },
  "/reports": {
    get: op({ tag: "Diagnostics", summary: "List medical reports (patients see PUBLISHED only)", query: [...commonListQuery, q("status", "Report status"), q("branchId", "Branch filter", uuid)] }),
  },
  "/reports/{id}": {
    get: op({ tag: "Diagnostics", summary: "Report detail with results and revision history", params: [idParam()] }),
  },
  "/reports/{id}/approve": {
    post: op({ tag: "Diagnostics", summary: "Approve a report under review (lab reviewer, branch manager, admin)", params: [idParam()], body: { type: "object", properties: { note: { type: "string" } } }, responses: { 409: CONFLICT } }),
  },
  "/reports/{id}/reject": {
    post: op({ tag: "Diagnostics", summary: "Reject a report under review and return it to the lab", params: [idParam()], body: { type: "object", required: ["note"], properties: { note: { type: "string" } } }, responses: { 409: CONFLICT } }),
  },
  "/reports/{id}/publish": {
    post: op({ tag: "Diagnostics", summary: "Publish an approved report to the patient portal", params: [idParam()], responses: { 409: CONFLICT } }),
  },

  /* ------------------------------ Billing ----------------------------- */
  "/invoices": {
    get: op({ tag: "Billing", summary: "List invoices scoped to caller", query: [...commonListQuery, q("status", "Invoice status"), q("branchId", "Branch filter", uuid), q("patientId", "Patient filter", uuid), q("startDate", "Created on/after (ISO date)"), q("endDate", "Created on/before (ISO date)")] }),
    post: op({
      tag: "Billing",
      summary: "Create an invoice with items and discount",
      body: { type: "object", required: ["patientId", "items"], properties: { patientId: uuid, branchId: uuid, appointmentId: uuid, discount: { type: "number", default: 0 }, items: { type: "array", minItems: 1, items: { $ref: "#/components/schemas/InvoiceItemInput" } } } },
      responses: { 201: created(), 422: VALIDATION_ERROR },
    }),
  },
  "/invoices/{id}": {
    get: op({ tag: "Billing", summary: "Invoice detail with payments and refunds", params: [idParam()] }),
    patch: op({ tag: "Billing", summary: "Update invoice items/discount before payments (or discount after)", params: [idParam()], body: { type: "object", properties: { discount: { type: "number" }, items: { type: "array", items: { $ref: "#/components/schemas/InvoiceItemInput" } } } }, responses: { 409: CONFLICT } }),
  },
  "/invoices/{id}/payments": {
    post: op({
      tag: "Billing",
      summary: "Record a payment (row-locked, idempotent with Idempotency-Key; rejects overpayment)",
      params: [idParam(), { name: "Idempotency-Key", in: "header", required: false, schema: { type: "string", maxLength: 120 } }],
      body: ref("PaymentRequest"),
      responses: { 201: created("Payment recorded"), 409: CONFLICT, 422: VALIDATION_ERROR },
    }),
  },
  "/invoices/{id}/refunds": {
    post: op({
      tag: "Billing",
      summary: "Request a refund against a paid invoice (approved later by an accountant/manager)",
      params: [idParam()],
      body: { type: "object", required: ["amount", "reason"], properties: { amount: { type: "number" }, reason: { type: "string" }, paymentId: uuid } },
      responses: { 201: created(), 422: VALIDATION_ERROR },
    }),
  },
  "/refunds": {
    get: op({ tag: "Billing", summary: "List refund requests in scope", query: [...commonListQuery, q("status", "Refund status"), q("branchId", "Branch filter (SUPER_ADMIN)", uuid)] }),
  },
  "/refunds/{id}/approve": {
    post: op({ tag: "Billing", summary: "Approve and complete a pending refund", params: [idParam()], body: { type: "object", properties: { note: { type: "string" } } }, responses: { 409: CONFLICT } }),
  },
  "/refunds/{id}/reject": {
    post: op({ tag: "Billing", summary: "Reject a pending refund", params: [idParam()], body: { type: "object", properties: { note: { type: "string" } } }, responses: { 409: CONFLICT } }),
  },

  /* --------------------------- Notifications -------------------------- */
  "/notifications": {
    get: op({ tag: "Notifications", summary: "List own notifications with unread count", query: [q("unread", "Only unread when true", { type: "string", enum: ["true"] }), q("page", "Page", { type: "integer" }), q("limit", "Limit", { type: "integer" })] }),
  },
  "/notifications/{id}/read": {
    patch: op({ tag: "Notifications", summary: "Mark one notification as read", params: [idParam()] }),
  },
  "/notifications/read-all": {
    post: op({ tag: "Notifications", summary: "Mark all own notifications as read" }),
  },

  /* ----------------------------- Analytics ---------------------------- */
  "/analytics/summary": {
    get: op({
      tag: "Analytics",
      summary: "Role-aware dashboard analytics (KPIs, revenue, trends, top doctors/tests, branch comparison)",
      query: [q("branchId", "Branch filter for SUPER_ADMIN", uuid), q("days", "Trend window 7-90 days", { type: "integer", minimum: 7, maximum: 90, default: 14 })],
    }),
  },

  /* ------------------------------- Audit ------------------------------ */
  "/audit-logs": {
    get: op({
      tag: "Audit",
      summary: "Search audit trail (SUPER_ADMIN org-wide; BRANCH_MANAGER own branch)",
      query: [...commonListQuery, q("branchId", "Branch filter", uuid), q("actorId", "Actor user id", uuid), q("action", "Action contains"), q("resourceType", "Resource type"), q("requestId", "Request id"), q("startDate", "From date"), q("endDate", "To date")],
    }),
  },

  /* ------------------------------ Content ----------------------------- */
  "/categories": {
    get: op({ tag: "Content", summary: "Article categories with published counts", auth: false, query: [q("all", "Include inactive (content staff)", { type: "string", enum: ["true"] })] }),
    post: op({ tag: "Content", summary: "Create article category (admin, branch manager)", body: { type: "object", required: ["name"], properties: { name: { type: "string" }, description: { type: "string" } } }, responses: { 201: created() } }),
  },
  "/categories/{id}": {
    patch: op({ tag: "Content", summary: "Update category", params: [idParam()], body: { type: "object", properties: { name: { type: "string" }, description: { type: "string" }, isActive: { type: "boolean" } } } }),
  },
  "/articles": {
    get: op({ tag: "Content", summary: "Published health articles", auth: false, query: [...commonListQuery, q("categoryId", "Category id", uuid), q("category", "Category slug")] }),
    post: op({ tag: "Content", summary: "Create article draft (doctor author, manager, admin)", body: ref("ArticleRequest"), responses: { 201: created() } }),
  },
  "/articles/manage/all": {
    get: op({ tag: "Content", summary: "Article management list (doctors see own; admins/managers see all)", query: [...commonListQuery, q("status", "Article status"), q("categoryId", "Category id", uuid)] }),
  },
  "/articles/{idOrSlug}": {
    get: op({ tag: "Content", summary: "Article by id or slug (non-published only visible to author/moderators)", auth: false, params: [{ name: "idOrSlug", in: "path", required: true, schema: { type: "string" } }] }),
  },
  "/articles/{id}": {
    patch: op({ tag: "Content", summary: "Edit article (author while DRAFT/REJECTED, or admin)", params: [idParam()], body: ref("ArticleRequest") }),
    delete: op({ tag: "Content", summary: "Delete article (author while DRAFT/REJECTED, or admin)", params: [idParam()] }),
  },
  "/articles/{id}/submit": {
    post: op({ tag: "Content", summary: "Submit draft for moderation (author)", params: [idParam()], responses: { 409: CONFLICT } }),
  },
  "/articles/{id}/approve": {
    post: op({ tag: "Content", summary: "Approve submitted article and publish it", params: [idParam()], responses: { 409: CONFLICT } }),
  },
  "/articles/{id}/reject": {
    post: op({ tag: "Content", summary: "Reject submitted article with reason", params: [idParam()], body: { type: "object", required: ["reason"], properties: { reason: { type: "string" } } }, responses: { 409: CONFLICT } }),
  },
  "/articles/{id}/unpublish": {
    post: op({ tag: "Content", summary: "Unpublish a published article back to draft", params: [idParam()], responses: { 409: CONFLICT } }),
  },
};

// Merge duplicate path keys (e.g. "/branches" defined twice by accident is avoided by explicit single blocks above).
export const openApiSpec = {
  openapi: "3.0.3",
  info: {
    title: "CareGuid Healthcare & Diagnostic Center API",
    version: "2.0.0",
    description:
      "Multi-branch healthcare and diagnostic center management platform. Covers public discovery, patient registration, doctor scheduling and availability, transactional appointment booking with slot holds, OPD queue, consultations, laboratory workflow, billing with idempotent payments and refunds, notifications, realtime Socket.IO events, analytics and audit logging.\n\n**Authentication:** JWT via httpOnly `dt_token` cookie (browser) or `Authorization: Bearer <token>` (API/Swagger).\n\n**Envelope:** successful responses are `{ success, message, data, meta }`; errors are `{ success: false, message, code?, errors? }`.",
  },
  servers: [
    { url: "/api/v1", description: "Same-origin (via frontend rewrite or deployment)" },
    { url: "http://localhost:5000/api/v1", description: "Local backend" },
  ],
  tags: [
    { name: "Auth" }, { name: "Public" }, { name: "Branches" }, { name: "Staff" }, { name: "Doctors" },
    { name: "Availability" }, { name: "Schedules" }, { name: "Leaves" }, { name: "Patients" },
    { name: "Appointments" }, { name: "Queue" }, { name: "Consultations" }, { name: "Diagnostics" },
    { name: "Billing" }, { name: "Notifications" }, { name: "Analytics" }, { name: "Audit" }, { name: "Content" }, { name: "System" },
  ],
  paths,
  components: {
    securitySchemes: {
      bearerAuth: { type: "http", scheme: "bearer", bearerFormat: "JWT" },
      cookieAuth: { type: "apiKey", in: "cookie", name: "dt_token" },
    },
    parameters: {
      page: { name: "page", in: "query", schema: { type: "integer", minimum: 1, default: 1 } },
      limit: { name: "limit", in: "query", schema: { type: "integer", minimum: 1, maximum: 100, default: 10 } },
    },
    responses: {
      ValidationError: { description: "Validation failed", content: json({ $ref: "#/components/schemas/ErrorResponse" }) },
      Unauthorized: { description: "Authentication required or invalid credentials", content: json({ $ref: "#/components/schemas/ErrorResponse" }) },
      Forbidden: { description: "Role, permission or branch scope denied", content: json({ $ref: "#/components/schemas/ErrorResponse" }) },
      NotFound: { description: "Resource not found", content: json({ $ref: "#/components/schemas/ErrorResponse" }) },
      Conflict: { description: "State conflict (slot taken/held, invalid transition, duplicate, expired hold)", content: json({ $ref: "#/components/schemas/ErrorResponse" }) },
    },
    schemas: {
      Role: { type: "string", enum: ["SUPER_ADMIN", "BRANCH_MANAGER", "DOCTOR", "RECEPTIONIST", "LAB_TECHNICIAN", "LAB_REVIEWER", "ACCOUNTANT", "PATIENT"] },
      StaffRole: { type: "string", enum: ["BRANCH_MANAGER", "RECEPTIONIST", "LAB_TECHNICIAN", "LAB_REVIEWER", "ACCOUNTANT"] },
      ErrorResponse: {
        type: "object",
        properties: {
          success: { type: "boolean", example: false },
          message: { type: "string", example: "Validation failed" },
          code: { type: "string", nullable: true, example: "SLOT_TAKEN" },
          errors: { type: "array", nullable: true, items: { type: "object", properties: { field: { type: "string" }, message: { type: "string" } } } },
        },
      },
      RegisterRequest: {
        type: "object",
        required: ["fullName", "email", "password"],
        properties: { fullName: { type: "string", minLength: 2 }, email: { type: "string", format: "email" }, password: { type: "string", minLength: 8 }, phone: { type: "string" } },
      },
      LoginRequest: {
        type: "object",
        required: ["email", "password"],
        properties: { email: { type: "string", format: "email" }, password: { type: "string" } },
      },
      StaffCreateRequest: {
        type: "object",
        required: ["fullName", "email", "password", "role"],
        properties: { fullName: { type: "string" }, email: { type: "string", format: "email" }, password: { type: "string", minLength: 8 }, phone: { type: "string" }, role: { $ref: "#/components/schemas/StaffRole" }, branchId: { ...uuid, nullable: true, description: "Required for non-SUPER_ADMIN roles; ignored for BRANCH_MANAGER callers" } },
      },
      DoctorCreateRequest: {
        type: "object",
        required: ["fullName", "email", "password", "specializationId", "branchId"],
        properties: {
          fullName: { type: "string" }, email: { type: "string", format: "email" }, password: { type: "string", minLength: 8 }, phone: { type: "string" }, avatar: { type: "string" },
          specializationId: uuid, qualifications: { type: "string" }, experienceYears: { type: "integer" }, consultationFee: { type: "number" }, bio: { type: "string" }, languages: { type: "string" }, branchId: uuid, branchConsultationFee: { type: "number" },
        },
      },
      PatientCreateRequest: {
        type: "object",
        required: ["fullName", "email", "password"],
        properties: { fullName: { type: "string" }, email: { type: "string", format: "email" }, password: { type: "string", minLength: 8 }, phone: { type: "string" }, dateOfBirth: dateStr, gender: { type: "string" }, bloodGroup: { type: "string" }, address: { type: "string" }, branchId: uuid },
      },
      ScheduleRequest: {
        type: "object",
        required: ["branchId", "dayOfWeek", "startTime", "endTime"],
        properties: { branchId: uuid, dayOfWeek: { type: "integer", minimum: 0, maximum: 6, description: "0 = Sunday" }, startTime: timeStr, endTime: timeStr, slotDuration: { type: "integer", minimum: 5, maximum: 240, default: 30 }, breakStart: { ...timeStr, nullable: true }, breakEnd: { ...timeStr, nullable: true }, isActive: { type: "boolean", default: true } },
      },
      BookingRequest: {
        type: "object",
        required: ["doctorId", "branchId", "date", "startTime"],
        properties: { doctorId: uuid, branchId: uuid, date: dateStr, startTime: timeStr, patientId: { ...uuid, nullable: true, description: "Required for staff; patients always book for themselves" }, reservationId: { ...uuid, nullable: true }, notes: { type: "string" }, idempotencyKey: { type: "string" } },
      },
      ConsultationRequest: {
        type: "object",
        required: ["diagnosis"],
        properties: { symptoms: { type: "string" }, diagnosis: { type: "string", minLength: 2 }, notes: { type: "string" }, followUpInstructions: { type: "string" }, followUpDate: dateStr, diagnosticTestIds: { type: "array", items: uuid }, orderNotes: { type: "string" } },
      },
      DiagnosticTestRequest: {
        type: "object",
        required: ["categoryId", "code", "name", "price"],
        properties: { categoryId: uuid, code: { type: "string" }, name: { type: "string" }, description: { type: "string" }, price: { type: "number" }, turnaroundHours: { type: "integer" }, isActive: { type: "boolean" } },
      },
      LabResultRequest: {
        type: "object",
        required: ["value"],
        properties: { value: { type: "string" }, unit: { type: "string" }, referenceRange: { type: "string" }, flag: { type: "string", enum: ["NORMAL", "HIGH", "LOW", "CRITICAL", "ABNORMAL"] } },
      },
      InvoiceItemInput: {
        type: "object",
        required: ["description", "unitPrice"],
        properties: { description: { type: "string" }, quantity: { type: "integer", minimum: 1, default: 1 }, unitPrice: { type: "number", minimum: 0 } },
      },
      PaymentRequest: {
        type: "object",
        required: ["amount", "method"],
        properties: { amount: { type: "number", exclusiveMinimum: true }, method: { type: "string", enum: ["CASH", "CARD", "BKASH", "NAGAD", "BANK"] }, note: { type: "string" }, idempotencyKey: { type: "string" } },
      },
      ArticleRequest: {
        type: "object",
        required: ["title", "content", "categoryId"],
        properties: { title: { type: "string", minLength: 4 }, excerpt: { type: "string" }, content: { type: "string", minLength: 20 }, coverImage: { type: "string" }, categoryId: uuid },
      },
    },
  },
};

export default openApiSpec;
