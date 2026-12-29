import { Router } from "express";
import { z } from "zod";
import { prisma } from "../config/prisma.js";
import { authenticate, optionalAuth, requirePermission, requireRoles, assertBranchAccess, canAccessBranch } from "../middlewares/auth.js";
import { validate, parsePagination, buildMeta } from "../middlewares/validate.js";
import { ApiError, asyncHandler, sendSuccess } from "../utils/api-response.js";
import { makeReference } from "../utils/auth.js";
import { fromCents, toCents } from "../utils/money.js";
import { serializeOrder } from "../utils/serializers.js";
import { createDiagnosticOrderInTx, ORDER_INCLUDE } from "../services/diagnostics.service.js";
import { writeAudit } from "../services/audit.service.js";
import { notify } from "../services/notification.service.js";
import { emitToRoom } from "../realtime/socket.js";

const router = Router();

const REPORT_INCLUDE = {
  patient: { include: { user: { select: { id: true, fullName: true, email: true, phone: true, avatar: true } } } },
  doctor: { include: { user: { select: { id: true, fullName: true } }, specialization: true } },
  branch: { select: { id: true, name: true, code: true } },
  reviewedBy: { select: { id: true, fullName: true } },
  revisions: { orderBy: { revisionNo: "desc" }, include: { changedBy: { select: { id: true, fullName: true } } } },
  order: { include: { items: { include: { test: { include: { category: true } }, result: true } }, samples: { include: { collectedBy: { select: { id: true, fullName: true } } } } } },
};

function serializeReport(report) {
  if (!report) return null;
  return { ...report, order: report.order ? serializeOrder(report.order) : report.order };
}

/* --------------------------- Diagnostic catalog --------------------------- */

router.get("/diagnostics/catalog", optionalAuth, asyncHandler(async (req, res) => {
  const includeInactive = req.query.all === "true" && req.auth && ["SUPER_ADMIN", "BRANCH_MANAGER"].includes(req.auth.role);
  const categories = await prisma.diagnosticCategory.findMany({
    orderBy: { name: "asc" },
    include: {
      tests: {
        where: includeInactive ? undefined : { isActive: true },
        orderBy: { name: "asc" },
      },
    },
  });
  sendSuccess(res, {
    data: categories.map((c) => ({
      ...c,
      tests: c.tests.map((t) => ({ ...t, price: Number(t.price) })),
    })),
  });
}));

const slugify = (value) => String(value).toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");

router.post("/diagnostics/categories", authenticate, requireRoles("SUPER_ADMIN", "BRANCH_MANAGER"), validate({
  body: z.object({
    name: z.string().trim().min(2).max(120),
    description: z.string().trim().max(500).optional().default(""),
  }),
}), asyncHandler(async (req, res) => {
  const slug = slugify(req.body.name) || `category-${Date.now()}`;
  const created = await prisma.diagnosticCategory.create({ data: { name: req.body.name, slug, description: req.body.description } });
  await writeAudit({ req, action: "DIAGNOSTIC_CATEGORY_CREATED", resourceType: "DiagnosticCategory", resourceId: created.id, description: `Created diagnostic category ${created.name}` });
  sendSuccess(res, { status: 201, message: "Diagnostic category created", data: created });
}));

const testCreateSchema = z.object({
  categoryId: z.string().uuid(),
  code: z.string().trim().min(2).max(40).transform((v) => v.toUpperCase()),
  name: z.string().trim().min(2).max(160),
  description: z.string().trim().max(1000).optional().default(""),
  price: z.coerce.number().min(0).max(1000000),
  turnaroundHours: z.coerce.number().int().min(1).max(720).optional().default(24),
});

router.post("/diagnostics/tests", authenticate, requireRoles("SUPER_ADMIN", "BRANCH_MANAGER"), validate({ body: testCreateSchema }), asyncHandler(async (req, res) => {
  const body = req.body;
  const category = await prisma.diagnosticCategory.findUnique({ where: { id: body.categoryId } });
  if (!category) throw new ApiError(422, "Diagnostic category not found");
  const existing = await prisma.diagnosticTest.findUnique({ where: { code: body.code } });
  if (existing) throw new ApiError(409, `A test with code ${body.code} already exists`);
  const created = await prisma.diagnosticTest.create({
    data: {
      categoryId: body.categoryId,
      code: body.code,
      name: body.name,
      description: body.description,
      price: fromCents(toCents(body.price)),
      turnaroundHours: body.turnaroundHours,
    },
    include: { category: true },
  });
  await writeAudit({ req, action: "DIAGNOSTIC_TEST_CREATED", resourceType: "DiagnosticTest", resourceId: created.id, description: `Created diagnostic test ${created.code} - ${created.name}` });
  sendSuccess(res, { status: 201, message: "Diagnostic test created", data: { ...created, price: Number(created.price) } });
}));

router.patch("/diagnostics/tests/:id", authenticate, requireRoles("SUPER_ADMIN", "BRANCH_MANAGER"), validate({
  body: z.object({
    categoryId: z.string().uuid().optional(),
    name: z.string().trim().min(2).max(160).optional(),
    description: z.string().trim().max(1000).optional(),
    price: z.coerce.number().min(0).max(1000000).optional(),
    turnaroundHours: z.coerce.number().int().min(1).max(720).optional(),
    isActive: z.boolean().optional(),
  }),
}), asyncHandler(async (req, res) => {
  const existing = await prisma.diagnosticTest.findUnique({ where: { id: req.params.id } });
  if (!existing) throw new ApiError(404, "Diagnostic test not found");
  const data = {};
  for (const key of ["name", "description", "turnaroundHours", "isActive"]) {
    if (req.body[key] !== undefined) data[key] = req.body[key];
  }
  if (req.body.price !== undefined) data.price = fromCents(toCents(req.body.price));
  if (req.body.categoryId !== undefined) {
    const category = await prisma.diagnosticCategory.findUnique({ where: { id: req.body.categoryId } });
    if (!category) throw new ApiError(422, "Diagnostic category not found");
    data.categoryId = req.body.categoryId;
  }
  const updated = await prisma.diagnosticTest.update({ where: { id: existing.id }, data, include: { category: true } });
  await writeAudit({ req, action: "DIAGNOSTIC_TEST_UPDATED", resourceType: "DiagnosticTest", resourceId: existing.id, description: `Updated diagnostic test ${existing.code}` });
  sendSuccess(res, { message: "Diagnostic test updated", data: { ...updated, price: Number(updated.price) } });
}));

/* ---------------------------- Diagnostic orders --------------------------- */

const ORDER_SCOPE_ROLES = ["SUPER_ADMIN", "BRANCH_MANAGER", "RECEPTIONIST", "LAB_TECHNICIAN", "LAB_REVIEWER", "DOCTOR", "PATIENT"];

function canRoleViewOrder(auth, order) {
  if (auth.role === "SUPER_ADMIN") return true;
  if (auth.role === "PATIENT") return order.patientId === auth.patientId;
  if (auth.role === "DOCTOR") return order.doctorId === auth.doctorId;
  return auth.branchId === order.branchId;
}

router.post("/diagnostic-orders", authenticate, requirePermission("lab.order"), validate({
  body: z.object({
    patientId: z.string().uuid(),
    branchId: z.string().uuid(),
    testIds: z.array(z.string().uuid()).min(1, "Select at least one diagnostic test"),
    notes: z.string().trim().max(1000).optional().default(""),
    appointmentId: z.string().uuid().optional().nullable(),
    consultationId: z.string().uuid().optional().nullable(),
  }),
}), asyncHandler(async (req, res) => {
  const auth = req.auth;
  const body = req.body;
  if (["BRANCH_MANAGER", "RECEPTIONIST"].includes(auth.role) && auth.branchId !== body.branchId) {
    throw new ApiError(403, "You can only create diagnostic orders for your own branch");
  }
  if (auth.role === "DOCTOR") assertBranchAccess(auth, body.branchId);

  const [branch, patient] = await Promise.all([
    prisma.branch.findUnique({ where: { id: body.branchId } }),
    prisma.patient.findUnique({ where: { id: body.patientId }, include: { user: true } }),
  ]);
  if (!branch || !branch.isActive) throw new ApiError(422, "Branch not found or inactive");
  if (!patient || patient.user.status !== "ACTIVE") throw new ApiError(422, "Patient not found or inactive");

  let appointmentId = body.appointmentId || null;
  let consultationId = body.consultationId || null;
  if (appointmentId) {
    const appt = await prisma.appointment.findUnique({ where: { id: appointmentId } });
    if (!appt || appt.patientId !== patient.id || appt.branchId !== branch.id) throw new ApiError(422, "Appointment does not match the selected patient/branch");
    if (auth.role === "DOCTOR" && appt.doctorId !== auth.doctorId) throw new ApiError(403, "You can only create orders from your own appointments");
  }
  if (consultationId) {
    const consultation = await prisma.consultation.findUnique({ where: { id: consultationId } });
    if (!consultation || consultation.patientId !== patient.id) throw new ApiError(422, "Consultation does not match the selected patient");
    if (auth.role === "DOCTOR" && consultation.doctorId !== auth.doctorId) throw new ApiError(403, "You can only create orders from your own consultations");
  }

  const created = await prisma.$transaction(async (tx) => {
    const { order } = await createDiagnosticOrderInTx(tx, {
      patientId: patient.id,
      branchId: branch.id,
      doctorId: auth.role === "DOCTOR" ? auth.doctorId : null,
      consultationId,
      appointmentId,
      testIds: body.testIds,
      notes: body.notes,
      createdByUserId: auth.id,
    });
    return tx.diagnosticOrder.findUnique({ where: { id: order.id }, include: ORDER_INCLUDE });
  });

  await notify({
    userId: patient.userId,
    title: "Diagnostic order created",
    message: `Diagnostic order ${created.orderCode} has been created at ${branch.name}. Please proceed to the laboratory collection desk.`,
    type: "LAB",
    resourceType: "diagnostic_order",
    resourceId: created.id,
    channels: ["IN_APP", "EMAIL"],
  });
  await writeAudit({ req, action: "DIAGNOSTIC_ORDER_CREATED", resourceType: "DiagnosticOrder", resourceId: created.id, branchId: branch.id, description: `Diagnostic order ${created.orderCode} created`, metadata: { testCount: body.testIds.length } });
  emitToRoom(`branch:${branch.id}`, "lab:order:created", { orderId: created.id, branchId: branch.id });
  sendSuccess(res, { status: 201, message: "Diagnostic order created", data: serializeOrder(created) });
}));

router.get("/diagnostic-orders", authenticate, requireRoles(...ORDER_SCOPE_ROLES), asyncHandler(async (req, res) => {
  const auth = req.auth;
  const { page, limit, skip } = parsePagination(req.query);
  const where = {};
  if (auth.role === "PATIENT") where.patientId = auth.patientId;
  else if (auth.role === "DOCTOR") where.doctorId = auth.doctorId;
  else if (auth.role === "SUPER_ADMIN") {
    if (req.query.branchId) where.branchId = String(req.query.branchId);
    if (req.query.patientId) where.patientId = String(req.query.patientId);
  } else {
    if (!auth.branchId) throw new ApiError(403, "Your account is not assigned to a branch");
    if (req.query.branchId && String(req.query.branchId) !== auth.branchId) throw new ApiError(403, "You can only access orders in your branch");
    where.branchId = auth.branchId;
    if (req.query.patientId) where.patientId = String(req.query.patientId);
  }
  if (req.query.status) {
    const statuses = String(req.query.status).split(",").map((s) => s.trim().toUpperCase()).filter((s) => ["REQUESTED", "AUTHORIZED", "SAMPLE_COLLECTED", "PROCESSING", "RESULT_ENTERED", "UNDER_REVIEW", "APPROVED", "PUBLISHED", "REJECTED"].includes(s));
    if (statuses.length) where.status = { in: statuses };
  }
  if (req.query.search) {
    const q = String(req.query.search).trim();
    where.OR = [
      { orderCode: { contains: q, mode: "insensitive" } },
      { patient: { user: { fullName: { contains: q, mode: "insensitive" } } } },
      { patient: { patientCode: { contains: q, mode: "insensitive" } } },
    ];
  }
  const [items, total] = await Promise.all([
    prisma.diagnosticOrder.findMany({ where, include: ORDER_INCLUDE, orderBy: { createdAt: "desc" }, skip, take: limit }),
    prisma.diagnosticOrder.count({ where }),
  ]);
  sendSuccess(res, { data: items.map(serializeOrder), meta: buildMeta({ page, limit, total }) });
}));

router.get("/diagnostic-orders/:id", authenticate, requireRoles(...ORDER_SCOPE_ROLES), asyncHandler(async (req, res) => {
  const order = await prisma.diagnosticOrder.findUnique({ where: { id: req.params.id }, include: ORDER_INCLUDE });
  if (!order) throw new ApiError(404, "Diagnostic order not found");
  if (!canRoleViewOrder(req.auth, order)) throw new ApiError(403, "You do not have access to this diagnostic order");
  sendSuccess(res, { data: serializeOrder(order) });
}));

router.post("/diagnostic-orders/:id/authorize", authenticate, requireRoles("SUPER_ADMIN", "BRANCH_MANAGER", "DOCTOR"), asyncHandler(async (req, res) => {
  const order = await prisma.diagnosticOrder.findUnique({ where: { id: req.params.id } });
  if (!order) throw new ApiError(404, "Diagnostic order not found");
  if (req.auth.role === "DOCTOR" && order.doctorId !== req.auth.doctorId) throw new ApiError(403, "You can only authorize your own orders");
  if (req.auth.role === "BRANCH_MANAGER" && order.branchId !== req.auth.branchId) throw new ApiError(403, "You can only authorize orders in your branch");
  if (order.status !== "REQUESTED") throw new ApiError(409, `Order with status ${order.status} cannot be authorized`);
  const updated = await prisma.$transaction(async (tx) => {
    await tx.diagnosticOrderItem.updateMany({ where: { orderId: order.id, status: "REQUESTED" }, data: { status: "AUTHORIZED" } });
    return tx.diagnosticOrder.update({ where: { id: order.id }, data: { status: "AUTHORIZED" }, include: ORDER_INCLUDE });
  });
  await writeAudit({ req, action: "DIAGNOSTIC_ORDER_AUTHORIZED", resourceType: "DiagnosticOrder", resourceId: order.id, branchId: order.branchId, description: `Diagnostic order ${order.orderCode} authorized` });
  sendSuccess(res, { message: "Diagnostic order authorized", data: serializeOrder(updated) });
}));

router.post("/diagnostic-orders/:id/collect-sample", authenticate, requirePermission("lab.manage"), validate({
  body: z.object({ sampleType: z.string().trim().min(2).max(80).optional().default("Blood") }),
}), asyncHandler(async (req, res) => {
  const order = await prisma.diagnosticOrder.findUnique({ where: { id: req.params.id } });
  if (!order) throw new ApiError(404, "Diagnostic order not found");
  if (req.auth.role !== "SUPER_ADMIN" && order.branchId !== req.auth.branchId) throw new ApiError(403, "You can only collect samples for orders in your branch");
  if (!["REQUESTED", "AUTHORIZED"].includes(order.status)) throw new ApiError(409, `Cannot collect sample for an order with status ${order.status}`);
  const now = new Date();
  const updated = await prisma.$transaction(async (tx) => {
    await tx.diagnosticOrderItem.updateMany({ where: { orderId: order.id, status: { in: ["REQUESTED", "AUTHORIZED"] } }, data: { status: "SAMPLE_COLLECTED" } });
    await tx.sample.create({
      data: { orderId: order.id, sampleCode: makeReference("SMP"), sampleType: req.body.sampleType, status: "COLLECTED", collectedById: req.auth.id, collectedAt: now },
    });
    return tx.diagnosticOrder.update({ where: { id: order.id }, data: { status: "SAMPLE_COLLECTED" }, include: ORDER_INCLUDE });
  });
  await writeAudit({ req, action: "SAMPLE_COLLECTED", resourceType: "DiagnosticOrder", resourceId: order.id, branchId: order.branchId, description: `Sample collected for order ${order.orderCode}` });
  emitToRoom(`branch:${order.branchId}`, "lab:order:updated", { orderId: order.id, status: updated.status });
  sendSuccess(res, { message: "Sample collected", data: serializeOrder(updated) });
}));

router.post("/diagnostic-orders/:id/items/:itemId/result", authenticate, requirePermission("lab.manage"), validate({
  body: z.object({
    value: z.string().trim().min(1, "Result value is required").max(500),
    unit: z.string().trim().max(40).optional().default(""),
    referenceRange: z.string().trim().max(120).optional().default(""),
    flag: z.enum(["NORMAL", "HIGH", "LOW", "CRITICAL", "ABNORMAL"]).optional().default("NORMAL"),
  }),
}), asyncHandler(async (req, res) => {
  const order = await prisma.diagnosticOrder.findUnique({ where: { id: req.params.id }, include: { items: true } });
  if (!order) throw new ApiError(404, "Diagnostic order not found");
  if (req.auth.role !== "SUPER_ADMIN" && order.branchId !== req.auth.branchId) throw new ApiError(403, "You can only enter results for orders in your branch");
  if (!["AUTHORIZED", "SAMPLE_COLLECTED", "PROCESSING", "RESULT_ENTERED"].includes(order.status)) {
    throw new ApiError(409, `Cannot enter results for an order with status ${order.status}. Collect the sample first.`);
  }
  const item = order.items.find((i) => i.id === req.params.itemId);
  if (!item) throw new ApiError(404, "Order item not found on this diagnostic order");

  const updated = await prisma.$transaction(async (tx) => {
    await tx.laboratoryResult.upsert({
      where: { orderItemId: item.id },
      update: { value: req.body.value, unit: req.body.unit, referenceRange: req.body.referenceRange, flag: req.body.flag, enteredById: req.auth.id },
      create: { orderItemId: item.id, value: req.body.value, unit: req.body.unit, referenceRange: req.body.referenceRange, flag: req.body.flag, enteredById: req.auth.id },
    });
    await tx.diagnosticOrderItem.update({ where: { id: item.id }, data: { status: "RESULT_ENTERED" } });
    const totalItems = await tx.diagnosticOrderItem.count({ where: { orderId: order.id } });
    const resulted = await tx.diagnosticOrderItem.count({ where: { orderId: order.id, result: { isNot: null } } });
    const nextStatus = resulted >= totalItems ? "RESULT_ENTERED" : "PROCESSING";
    return tx.diagnosticOrder.update({ where: { id: order.id }, data: { status: nextStatus }, include: ORDER_INCLUDE });
  });
  await writeAudit({ req, action: "LAB_RESULT_ENTERED", resourceType: "DiagnosticOrder", resourceId: order.id, branchId: order.branchId, description: `Result entered for order ${order.orderCode}`, metadata: { itemId: item.id, flag: req.body.flag } });
  emitToRoom(`branch:${order.branchId}`, "lab:order:updated", { orderId: order.id, status: updated.status });
  sendSuccess(res, { message: "Result saved", data: serializeOrder(updated) });
}));

/* ------------------------- Report drafting & review ----------------------- */

router.post("/diagnostic-orders/:id/report", authenticate, requirePermission("lab.publish"), validate({
  body: z.object({
    summary: z.string().trim().min(2, "Summary is required").max(5000),
    findings: z.string().trim().max(10000).optional().default(""),
  }),
}), asyncHandler(async (req, res) => {
  const order = await prisma.diagnosticOrder.findUnique({
    where: { id: req.params.id },
    include: { items: { include: { test: true, result: true } }, report: { include: { revisions: true } } },
  });
  if (!order) throw new ApiError(404, "Diagnostic order not found");
  if (req.auth.role !== "SUPER_ADMIN" && order.branchId !== req.auth.branchId) throw new ApiError(403, "You can only prepare reports for orders in your branch");
  if (order.items.some((i) => !i.result)) throw new ApiError(422, "All test results must be entered before submitting the report");
  if (order.report && ["UNDER_REVIEW", "APPROVED", "PUBLISHED"].includes(order.report.status)) {
    throw new ApiError(409, `Report is already ${order.report.status.toLowerCase().replace("_", " ")} and cannot be overwritten`);
  }

  const snapshot = {
    summary: req.body.summary,
    findings: req.body.findings,
    results: order.items.map((i) => ({
      testCode: i.test.code,
      testName: i.test.name,
      value: i.result.value,
      unit: i.result.unit,
      referenceRange: i.result.referenceRange,
      flag: i.result.flag,
    })),
  };

  const reportId = await prisma.$transaction(async (tx) => {
    let report;
    if (!order.report) {
      report = await tx.medicalReport.create({
        data: {
          reportCode: makeReference("RPT"),
          orderId: order.id,
          patientId: order.patientId,
          branchId: order.branchId,
          doctorId: order.doctorId,
          status: "UNDER_REVIEW",
          summary: req.body.summary,
          findings: req.body.findings,
          revisions: { create: { revisionNo: 1, content: snapshot, note: "Initial report submitted for review", changedById: req.auth.id } },
        },
      });
    } else {
      const nextRev = Math.max(0, ...order.report.revisions.map((r) => r.revisionNo)) + 1;
      report = await tx.medicalReport.update({
        where: { id: order.report.id },
        data: {
          summary: req.body.summary,
          findings: req.body.findings,
          status: "UNDER_REVIEW",
          reviewNote: "",
          reviewedById: null,
          reviewedAt: null,
          revisions: { create: { revisionNo: nextRev, content: snapshot, note: "Report revised and resubmitted for review", changedById: req.auth.id } },
        },
      });
    }
    await tx.diagnosticOrder.update({ where: { id: order.id }, data: { status: "UNDER_REVIEW" } });
    return report.id;
  });

  const report = await prisma.medicalReport.findUnique({ where: { id: reportId }, include: REPORT_INCLUDE });
  await writeAudit({ req, action: "REPORT_SUBMITTED", resourceType: "MedicalReport", resourceId: reportId, branchId: order.branchId, description: `Report ${report.reportCode} submitted for review` });
  emitToRoom(`branch:${order.branchId}`, "lab:report:submitted", { reportId, orderId: order.id, branchId: order.branchId });
  sendSuccess(res, { status: 201, message: "Report submitted for review", data: serializeReport(report) });
}));

function reportScopeWhere(auth, query = {}) {
  if (auth.role === "PATIENT") return { patientId: auth.patientId, status: "PUBLISHED" };
  if (auth.role === "DOCTOR") return { doctorId: auth.doctorId };
  if (auth.role === "SUPER_ADMIN") {
    const where = {};
    if (query.branchId) where.branchId = String(query.branchId);
    if (query.patientId) where.patientId = String(query.patientId);
    return where;
  }
  if (["BRANCH_MANAGER", "LAB_TECHNICIAN", "LAB_REVIEWER"].includes(auth.role)) {
    if (!auth.branchId) throw new ApiError(403, "Your account is not assigned to a branch");
    if (query.branchId && String(query.branchId) !== auth.branchId) throw new ApiError(403, "You can only access reports in your branch");
    return { branchId: auth.branchId };
  }
  throw new ApiError(403, "You do not have permission to view reports");
}

const REPORT_ROLES = ["SUPER_ADMIN", "BRANCH_MANAGER", "LAB_TECHNICIAN", "LAB_REVIEWER", "DOCTOR", "PATIENT"];

router.get("/reports", authenticate, requireRoles(...REPORT_ROLES), asyncHandler(async (req, res) => {
  const { page, limit, skip } = parsePagination(req.query);
  const where = { ...reportScopeWhere(req.auth, req.query) };
  if (req.query.status && req.auth.role !== "PATIENT") where.status = String(req.query.status).toUpperCase();
  if (req.query.search) {
    const q = String(req.query.search).trim();
    where.OR = [
      { reportCode: { contains: q, mode: "insensitive" } },
      { patient: { user: { fullName: { contains: q, mode: "insensitive" } } } },
      { order: { orderCode: { contains: q, mode: "insensitive" } } },
    ];
  }
  const [items, total] = await Promise.all([
    prisma.medicalReport.findMany({ where, include: REPORT_INCLUDE, orderBy: { createdAt: "desc" }, skip, take: limit }),
    prisma.medicalReport.count({ where }),
  ]);
  sendSuccess(res, { data: items.map(serializeReport), meta: buildMeta({ page, limit, total }) });
}));

router.get("/reports/:id", authenticate, requireRoles(...REPORT_ROLES), asyncHandler(async (req, res) => {
  const report = await prisma.medicalReport.findUnique({ where: { id: req.params.id }, include: REPORT_INCLUDE });
  if (!report) throw new ApiError(404, "Report not found");
  const auth = req.auth;
  let allowed = false;
  if (auth.role === "PATIENT") allowed = report.patientId === auth.patientId && report.status === "PUBLISHED";
  else if (auth.role === "DOCTOR") allowed = report.doctorId === auth.doctorId;
  else if (auth.role === "SUPER_ADMIN") allowed = true;
  else allowed = report.branchId === auth.branchId;
  if (!allowed) throw new ApiError(report.status !== "PUBLISHED" && auth.role === "PATIENT" ? 404 : 403, "You do not have access to this report");
  sendSuccess(res, { data: serializeReport(report) });
}));

async function assertReportReviewAccess(auth, report) {
  if (auth.role === "SUPER_ADMIN") return;
  if (["BRANCH_MANAGER", "LAB_REVIEWER"].includes(auth.role) && auth.branchId === report.branchId) return;
  throw new ApiError(403, "You do not have access to review this report");
}

router.post("/reports/:id/approve", authenticate, requirePermission("lab.review"), validate({
  body: z.object({ note: z.string().trim().max(1000).optional().default("") }),
}), asyncHandler(async (req, res) => {
  const report = await prisma.medicalReport.findUnique({ where: { id: req.params.id }, include: { order: true } });
  if (!report) throw new ApiError(404, "Report not found");
  await assertReportReviewAccess(req.auth, report);
  if (report.status !== "UNDER_REVIEW") throw new ApiError(409, `Report with status ${report.status} cannot be approved`);

  await prisma.$transaction(async (tx) => {
    await tx.medicalReport.update({
      where: { id: report.id },
      data: { status: "APPROVED", reviewedById: req.auth.id, reviewedAt: new Date(), reviewNote: req.body.note },
    });
    await tx.diagnosticOrder.update({ where: { id: report.orderId }, data: { status: "APPROVED" } });
  });
  const updated = await prisma.medicalReport.findUnique({ where: { id: report.id }, include: REPORT_INCLUDE });
  await writeAudit({ req, action: "REPORT_APPROVED", resourceType: "MedicalReport", resourceId: report.id, branchId: report.branchId, description: `Report ${report.reportCode} approved` });
  emitToRoom(`branch:${report.branchId}`, "lab:report:updated", { reportId: report.id, status: "APPROVED" });
  sendSuccess(res, { message: "Report approved and ready for publishing", data: serializeReport(updated) });
}));

router.post("/reports/:id/reject", authenticate, requirePermission("lab.review"), validate({
  body: z.object({ note: z.string().trim().min(2, "Rejection reason is required").max(1000) }),
}), asyncHandler(async (req, res) => {
  const report = await prisma.medicalReport.findUnique({ where: { id: req.params.id } });
  if (!report) throw new ApiError(404, "Report not found");
  await assertReportReviewAccess(req.auth, report);
  if (report.status !== "UNDER_REVIEW") throw new ApiError(409, `Report with status ${report.status} cannot be rejected`);

  await prisma.$transaction(async (tx) => {
    await tx.medicalReport.update({
      where: { id: report.id },
      data: { status: "REJECTED", reviewedById: req.auth.id, reviewedAt: new Date(), reviewNote: req.body.note },
    });
    await tx.diagnosticOrder.update({ where: { id: report.orderId }, data: { status: "REJECTED" } });
  });
  const updated = await prisma.medicalReport.findUnique({ where: { id: report.id }, include: REPORT_INCLUDE });
  await writeAudit({ req, action: "REPORT_REJECTED", resourceType: "MedicalReport", resourceId: report.id, branchId: report.branchId, description: `Report ${report.reportCode} rejected: ${req.body.note}` });
  emitToRoom(`branch:${report.branchId}`, "lab:report:updated", { reportId: report.id, status: "REJECTED" });
  sendSuccess(res, { message: "Report rejected and returned to the laboratory", data: serializeReport(updated) });
}));

router.post("/reports/:id/publish", authenticate, requirePermission("lab.review"), asyncHandler(async (req, res) => {
  const report = await prisma.medicalReport.findUnique({
    where: { id: req.params.id },
    include: { order: { include: { patient: { include: { user: { select: { id: true, fullName: true } } } }, doctor: { include: { user: { select: { id: true, fullName: true } } } } } }, branch: true },
  });
  if (!report) throw new ApiError(404, "Report not found");
  await assertReportReviewAccess(req.auth, report);
  if (report.status !== "APPROVED") throw new ApiError(409, `Only approved reports can be published (current status: ${report.status})`);

  const now = new Date();
  await prisma.$transaction(async (tx) => {
    await tx.medicalReport.update({ where: { id: report.id }, data: { status: "PUBLISHED", publishedAt: now } });
    await tx.diagnosticOrder.update({ where: { id: report.orderId }, data: { status: "PUBLISHED" } });
    await tx.diagnosticOrderItem.updateMany({ where: { orderId: report.orderId }, data: { status: "PUBLISHED" } });
  });
  const updated = await prisma.medicalReport.findUnique({ where: { id: report.id }, include: REPORT_INCLUDE });

  const patientUserId = report.order.patient.user.id;
  await notify({
    userId: patientUserId,
    title: "Medical report published",
    message: `Your diagnostic report ${report.reportCode} from ${report.branch.name} is now available in your patient portal.`,
    type: "LAB",
    resourceType: "medical_report",
    resourceId: report.id,
    channels: ["IN_APP", "EMAIL"],
  });
  if (report.order.doctor?.user?.id) {
    await notify({
      userId: report.order.doctor.user.id,
      title: "Report published",
      message: `Report ${report.reportCode} for order ${report.order.orderCode} has been published.`,
      type: "LAB",
      resourceType: "medical_report",
      resourceId: report.id,
    });
  }
  await writeAudit({ req, action: "REPORT_PUBLISHED", resourceType: "MedicalReport", resourceId: report.id, branchId: report.branchId, description: `Report ${report.reportCode} published` });
  emitToRoom(`user:${patientUserId}`, "report:published", { reportId: report.id, reportCode: report.reportCode });
  emitToRoom(`branch:${report.branchId}`, "lab:report:updated", { reportId: report.id, status: "PUBLISHED" });
  sendSuccess(res, { message: "Report published", data: serializeReport(updated) });
}));

export { REPORT_INCLUDE, serializeReport };
export default router;
