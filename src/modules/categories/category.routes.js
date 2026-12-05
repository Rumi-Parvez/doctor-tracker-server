import { Router } from "express";
import { optionalAuth, requireAuth } from "../../auth/authMiddleware.js";
import { requireRole } from "../../auth/roleMiddleware.js";
import { validate } from "../../middlewares/validate.middleware.js";
import { z } from "zod";
import mongoose from "mongoose";
import { Category } from "../../models/category.model.js";
import { Article } from "../../models/article.model.js";
import { ApiError, sendSuccess } from "../../utils/api-response.js";
import { asyncHandler } from "../../utils/async-handler.js";
import { buildMeta, getPagination } from "../../utils/pagination.js";
import { slugify } from "../../utils/slug.js";
import { logActivity } from "../../services/activity.service.js";

const createCategorySchema = z.object({
  name: z.string().trim().min(2).max(80),
  description: z.string().trim().max(500).optional().default(""),
  status: z.enum(["active", "inactive"]).optional().default("active"),
});

const updateCategorySchema = createCategorySchema.partial();

async function uniqueSlug(name) {
  const base = slugify(name) || "category";
  let slug = base;
  let counter = 1;
  while (await Category.exists({ slug })) {
    slug = `${base}-${counter}`;
    counter += 1;
  }
  return slug;
}

export const listCategories = asyncHandler(async (req, res) => {
  const isAdmin = req.user?.role === "admin";
  const filter = isAdmin && req.query.includeInactive === "true" ? {} : { status: "active" };
  const categories = await Category.find(filter).sort("name").lean();

  const counts = await Article.aggregate([
    { $match: { status: "published" } },
    { $group: { _id: "$categoryId", count: { $sum: 1 } } },
  ]);
  const countMap = new Map(counts.map((c) => [String(c._id), c.count]));

  return sendSuccess(res, {
    message: "Categories fetched successfully",
    data: categories.map((category) => ({
      ...category,
      articleCount: countMap.get(String(category._id)) || 0,
    })),
  });
});

export const createCategory = asyncHandler(async (req, res) => {
  const { name, description, status } = req.body;
  const slug = await uniqueSlug(name);
  const category = await Category.create({ name, slug, description, status });
  await logActivity({
    actor: req.user,
    action: "CATEGORY_CREATED",
    targetType: "category",
    targetId: category._id,
    description: `Created category "${category.name}"`,
  });
  return sendSuccess(res, { status: 201, message: "Category created successfully", data: category.toJSON() });
});

export const updateCategory = asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw new ApiError(400, "Invalid category id");
  const category = await Category.findById(req.params.id);
  if (!category) throw new ApiError(404, "Category not found");

  if (req.body.name !== undefined) category.name = req.body.name;
  if (req.body.description !== undefined) category.description = req.body.description;
  if (req.body.status !== undefined) category.status = req.body.status;
  await category.save();

  await logActivity({
    actor: req.user,
    action: "CATEGORY_UPDATED",
    targetType: "category",
    targetId: category._id,
    description: `Updated category "${category.name}"`,
  });
  return sendSuccess(res, { message: "Category updated successfully", data: category.toJSON() });
});

export const deleteCategory = asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw new ApiError(400, "Invalid category id");
  const category = await Category.findById(req.params.id);
  if (!category) throw new ApiError(404, "Category not found");
  const articles = await Article.countDocuments({ categoryId: category._id });
  if (articles > 0) {
    throw new ApiError(409, "This category has articles. Mark it inactive instead of deleting it.");
  }
  await category.deleteOne();
  await logActivity({
    actor: req.user,
    action: "CATEGORY_DELETED",
    targetType: "category",
    targetId: category._id,
    description: `Deleted category "${category.name}"`,
  });
  return sendSuccess(res, { message: "Category deleted successfully", data: null });
});

const router = Router();
router.get("/", optionalAuth, listCategories);
router.post("/", requireAuth, requireRole("admin"), validate(createCategorySchema), createCategory);
router.patch("/:id", requireAuth, requireRole("admin"), validate(updateCategorySchema), updateCategory);
router.delete("/:id", requireAuth, requireRole("admin"), deleteCategory);

export default router;
