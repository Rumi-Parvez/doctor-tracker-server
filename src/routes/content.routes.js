import { Router } from "express";
import { z } from "zod";
import { prisma } from "../config/prisma.js";
import { authenticate, optionalAuth, requirePermission, requireRoles } from "../middlewares/auth.js";
import { validate, parsePagination, buildMeta } from "../middlewares/validate.js";
import { ApiError, asyncHandler, sendSuccess } from "../utils/api-response.js";
import { writeAudit } from "../services/audit.service.js";
import { notify } from "../services/notification.service.js";

const router = Router();

function slugify(value) {
  return String(value)
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "")
    .slice(0, 90) || "article";
}

async function uniqueArticleSlug(title, excludeId = null) {
  const base = slugify(title);
  let slug = base;
  let counter = 2;
  // eslint-disable-next-line no-constant-condition
  while (true) {
    const existing = await prisma.article.findFirst({ where: { slug, ...(excludeId ? { id: { not: excludeId } } : {}) }, select: { id: true } });
    if (!existing) return slug;
    slug = `${base}-${counter++}`;
  }
}

async function uniqueCategorySlug(name, excludeId = null) {
  const base = slugify(name);
  let slug = base;
  let counter = 2;
  // eslint-disable-next-line no-constant-condition
  while (true) {
    const existing = await prisma.category.findFirst({ where: { slug, ...(excludeId ? { id: { not: excludeId } } : {}) }, select: { id: true } });
    if (!existing) return slug;
    slug = `${base}-${counter++}`;
  }
}

const ARTICLE_INCLUDE = {
  author: {
    select: {
      id: true,
      fullName: true,
      avatar: true,
      role: true,
      doctor: { select: { id: true, specialization: { select: { name: true } } } },
    },
  },
  category: { select: { id: true, name: true, slug: true } },
};

/* -------------------------------- Categories ------------------------------- */

router.get("/categories", optionalAuth, asyncHandler(async (req, res) => {
  const canSeeAll = req.query.all === "true" && req.auth && ["SUPER_ADMIN", "BRANCH_MANAGER", "DOCTOR"].includes(req.auth.role);
  const categories = await prisma.category.findMany({
    where: canSeeAll ? undefined : { isActive: true },
    include: { _count: { select: { articles: { where: { status: "PUBLISHED" } } } } },
    orderBy: { name: "asc" },
  });
  sendSuccess(res, { data: categories.map((c) => ({ ...c, articleCount: c._count.articles, _count: undefined })) });
}));

const categorySchema = z.object({
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().max(500).optional().default(""),
});

router.post("/categories", authenticate, requireRoles("SUPER_ADMIN", "BRANCH_MANAGER"), validate({ body: categorySchema }), asyncHandler(async (req, res) => {
  const slug = await uniqueCategorySlug(req.body.name);
  const created = await prisma.category.create({ data: { name: req.body.name, slug, description: req.body.description } });
  await writeAudit({ req, action: "CATEGORY_CREATED", resourceType: "Category", resourceId: created.id, description: `Created category ${created.name}` });
  sendSuccess(res, { status: 201, message: "Category created", data: created });
}));

router.patch("/categories/:id", authenticate, requireRoles("SUPER_ADMIN", "BRANCH_MANAGER"), validate({
  body: z.object({
    name: z.string().trim().min(2).max(120).optional(),
    description: z.string().trim().max(500).optional(),
    isActive: z.boolean().optional(),
  }),
}), asyncHandler(async (req, res) => {
  const category = await prisma.category.findUnique({ where: { id: req.params.id } });
  if (!category) throw new ApiError(404, "Category not found");
  const data = { ...req.body };
  if (req.body.name && req.body.name !== category.name) data.slug = await uniqueCategorySlug(req.body.name, category.id);
  const updated = await prisma.category.update({ where: { id: category.id }, data });
  await writeAudit({ req, action: "CATEGORY_UPDATED", resourceType: "Category", resourceId: category.id, description: `Updated category ${updated.name}` });
  sendSuccess(res, { message: "Category updated", data: updated });
}));

/* --------------------------------- Articles -------------------------------- */

router.get("/articles", asyncHandler(async (req, res) => {
  const { page, limit, skip } = parsePagination(req.query);
  const where = { status: "PUBLISHED" };
  if (req.query.categoryId) where.categoryId = String(req.query.categoryId);
  if (req.query.category) where.category = { slug: String(req.query.category) };
  if (req.query.search) {
    const q = String(req.query.search).trim();
    where.OR = [{ title: { contains: q, mode: "insensitive" } }, { excerpt: { contains: q, mode: "insensitive" } }, { content: { contains: q, mode: "insensitive" } }];
  }
  const [items, total] = await Promise.all([
    prisma.article.findMany({ where, include: ARTICLE_INCLUDE, orderBy: { publishedAt: "desc" }, skip, take: limit }),
    prisma.article.count({ where }),
  ]);
  sendSuccess(res, { data: items, meta: buildMeta({ page, limit, total }) });
}));

router.get("/articles/manage/all", authenticate, requireRoles("SUPER_ADMIN", "BRANCH_MANAGER", "DOCTOR"), asyncHandler(async (req, res) => {
  const auth = req.auth;
  const { page, limit, skip } = parsePagination(req.query);
  const where = {};
  if (auth.role === "DOCTOR") where.authorId = auth.id;
  if (req.query.status) where.status = String(req.query.status).toUpperCase();
  if (req.query.categoryId) where.categoryId = String(req.query.categoryId);
  if (req.query.search) {
    const q = String(req.query.search).trim();
    where.OR = [{ title: { contains: q, mode: "insensitive" } }, { excerpt: { contains: q, mode: "insensitive" } }];
  }
  const [items, total] = await Promise.all([
    prisma.article.findMany({ where, include: ARTICLE_INCLUDE, orderBy: { updatedAt: "desc" }, skip, take: limit }),
    prisma.article.count({ where }),
  ]);
  sendSuccess(res, { data: items, meta: buildMeta({ page, limit, total }) });
}));

router.get("/articles/:idOrSlug", optionalAuth, asyncHandler(async (req, res) => {
  const key = req.params.idOrSlug;
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(key);
  const article = await prisma.article.findFirst({ where: isUuid ? { OR: [{ id: key }, { slug: key }] } : { slug: key }, include: ARTICLE_INCLUDE });
  if (!article) throw new ApiError(404, "Article not found");
  if (article.status !== "PUBLISHED") {
    const auth = req.auth;
    const canPreview = auth && (auth.id === article.authorId || ["SUPER_ADMIN", "BRANCH_MANAGER"].includes(auth.role));
    if (!canPreview) throw new ApiError(404, "Article not found");
  }
  sendSuccess(res, { data: article });
}));

const articleSchema = z.object({
  title: z.string().trim().min(4, "Title must be at least 4 characters").max(200),
  excerpt: z.string().trim().max(500).optional().default(""),
  content: z.string().trim().min(20, "Content must be at least 20 characters").max(50000),
  coverImage: z.string().trim().max(500).optional().default(""),
  categoryId: z.string().uuid("Category is required"),
});

router.post("/articles", authenticate, requirePermission("articles.author"), validate({ body: articleSchema }), asyncHandler(async (req, res) => {
  const category = await prisma.category.findUnique({ where: { id: req.body.categoryId } });
  if (!category || !category.isActive) throw new ApiError(422, "Category not found or inactive");
  const slug = await uniqueArticleSlug(req.body.title);
  const article = await prisma.article.create({
    data: {
      title: req.body.title,
      slug,
      excerpt: req.body.excerpt || req.body.content.slice(0, 160),
      content: req.body.content,
      coverImage: req.body.coverImage,
      categoryId: req.body.categoryId,
      authorId: req.auth.id,
      status: "DRAFT",
    },
    include: ARTICLE_INCLUDE,
  });
  await writeAudit({ req, action: "ARTICLE_CREATED", resourceType: "Article", resourceId: article.id, description: `Article "${article.title}" created` });
  sendSuccess(res, { status: 201, message: "Article draft created", data: article });
}));

const articleUpdateSchema = z.object({
  title: z.string().trim().min(4).max(200).optional(),
  excerpt: z.string().trim().max(500).optional(),
  content: z.string().trim().min(20).max(50000).optional(),
  coverImage: z.string().trim().max(500).optional(),
  categoryId: z.string().uuid().optional(),
});

router.patch("/articles/:id", authenticate, validate({ body: articleUpdateSchema }), asyncHandler(async (req, res) => {
  const article = await prisma.article.findUnique({ where: { id: req.params.id } });
  if (!article) throw new ApiError(404, "Article not found");
  const auth = req.auth;
  const isOwnerDoctor = auth.role === "DOCTOR" && article.authorId === auth.id;
  const isSuperAdmin = auth.role === "SUPER_ADMIN";
  if (!isSuperAdmin && !(isOwnerDoctor && ["DRAFT", "REJECTED"].includes(article.status))) {
    throw new ApiError(403, isOwnerDoctor ? "Published or submitted articles must be unpublished by a moderator before editing" : "You cannot edit this article");
  }
  if (req.body.categoryId) {
    const category = await prisma.category.findUnique({ where: { id: req.body.categoryId } });
    if (!category || !category.isActive) throw new ApiError(422, "Category not found or inactive");
  }
  const data = { ...req.body };
  if (req.body.title && req.body.title !== article.title) data.slug = await uniqueArticleSlug(req.body.title, article.id);
  const updated = await prisma.article.update({ where: { id: article.id }, data, include: ARTICLE_INCLUDE });
  await writeAudit({ req, action: "ARTICLE_UPDATED", resourceType: "Article", resourceId: article.id, description: `Article "${updated.title}" updated` });
  sendSuccess(res, { message: "Article updated", data: updated });
}));

router.delete("/articles/:id", authenticate, asyncHandler(async (req, res) => {
  const article = await prisma.article.findUnique({ where: { id: req.params.id } });
  if (!article) throw new ApiError(404, "Article not found");
  const auth = req.auth;
  const canDelete = auth.role === "SUPER_ADMIN" || (article.authorId === auth.id && ["DRAFT", "REJECTED"].includes(article.status));
  if (!canDelete) throw new ApiError(403, "You cannot delete this article");
  await prisma.article.delete({ where: { id: article.id } });
  await writeAudit({ req, action: "ARTICLE_DELETED", resourceType: "Article", resourceId: article.id, description: `Article "${article.title}" deleted` });
  sendSuccess(res, { message: "Article deleted" });
}));

router.post("/articles/:id/submit", authenticate, asyncHandler(async (req, res) => {
  const article = await prisma.article.findUnique({ where: { id: req.params.id } });
  if (!article) throw new ApiError(404, "Article not found");
  if (article.authorId !== req.auth.id) throw new ApiError(403, "Only the author can submit this article");
  if (!["DRAFT", "REJECTED"].includes(article.status)) throw new ApiError(409, `Article with status ${article.status} cannot be submitted`);
  const updated = await prisma.article.update({
    where: { id: article.id },
    data: { status: "SUBMITTED", submittedAt: new Date(), rejectionReason: "" },
    include: ARTICLE_INCLUDE,
  });
  await writeAudit({ req, action: "ARTICLE_SUBMITTED", resourceType: "Article", resourceId: article.id, description: `Article "${article.title}" submitted for moderation` });
  sendSuccess(res, { message: "Article submitted for moderation", data: updated });
}));

router.post("/articles/:id/approve", authenticate, requirePermission("articles.moderate"), asyncHandler(async (req, res) => {
  const article = await prisma.article.findUnique({ where: { id: req.params.id } });
  if (!article) throw new ApiError(404, "Article not found");
  if (article.status !== "SUBMITTED") throw new ApiError(409, `Only submitted articles can be approved (current status: ${article.status})`);
  const updated = await prisma.article.update({
    where: { id: article.id },
    data: { status: "PUBLISHED", publishedAt: new Date(), rejectionReason: "" },
    include: ARTICLE_INCLUDE,
  });
  await notify({ userId: article.authorId, title: "Article approved", message: `Your article "${article.title}" has been approved and published.`, type: "CONTENT", resourceType: "article", resourceId: article.id });
  await writeAudit({ req, action: "ARTICLE_APPROVED", resourceType: "Article", resourceId: article.id, description: `Article "${article.title}" approved and published` });
  sendSuccess(res, { message: "Article approved and published", data: updated });
}));

router.post("/articles/:id/reject", authenticate, requirePermission("articles.moderate"), validate({
  body: z.object({ reason: z.string().trim().min(2, "Rejection reason is required").max(500) }),
}), asyncHandler(async (req, res) => {
  const article = await prisma.article.findUnique({ where: { id: req.params.id } });
  if (!article) throw new ApiError(404, "Article not found");
  if (article.status !== "SUBMITTED") throw new ApiError(409, `Only submitted articles can be rejected (current status: ${article.status})`);
  const updated = await prisma.article.update({
    where: { id: article.id },
    data: { status: "REJECTED", rejectionReason: req.body.reason },
    include: ARTICLE_INCLUDE,
  });
  await notify({ userId: article.authorId, title: "Article needs changes", message: `Your article "${article.title}" was rejected: ${req.body.reason}`, type: "CONTENT", resourceType: "article", resourceId: article.id });
  await writeAudit({ req, action: "ARTICLE_REJECTED", resourceType: "Article", resourceId: article.id, description: `Article "${article.title}" rejected: ${req.body.reason}` });
  sendSuccess(res, { message: "Article rejected", data: updated });
}));

router.post("/articles/:id/unpublish", authenticate, requirePermission("articles.moderate"), asyncHandler(async (req, res) => {
  const article = await prisma.article.findUnique({ where: { id: req.params.id } });
  if (!article) throw new ApiError(404, "Article not found");
  if (article.status !== "PUBLISHED") throw new ApiError(409, "Only published articles can be unpublished");
  const updated = await prisma.article.update({ where: { id: article.id }, data: { status: "DRAFT", publishedAt: null }, include: ARTICLE_INCLUDE });
  await writeAudit({ req, action: "ARTICLE_UNPUBLISHED", resourceType: "Article", resourceId: article.id, description: `Article "${article.title}" unpublished` });
  sendSuccess(res, { message: "Article unpublished", data: updated });
}));

export default router;
