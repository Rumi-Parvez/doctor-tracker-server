import mongoose from "mongoose";
import { Article } from "../../models/article.model.js";
import { Category } from "../../models/category.model.js";
import { ApiError, sendSuccess } from "../../utils/api-response.js";
import { asyncHandler } from "../../utils/async-handler.js";
import { buildMeta, buildSort, escapeRegex, getPagination } from "../../utils/pagination.js";
import { slugify } from "../../utils/slug.js";
import { logActivity } from "../../services/activity.service.js";

const authorSelect = "fullName email avatar doctorProfile.specialization doctorProfile.hospital";
const categorySelect = "name slug";

async function uniqueArticleSlug(title) {
  const base = slugify(title) || "article";
  let slug = base;
  let counter = 1;
  while (await Article.exists({ slug })) {
    slug = `${base}-${counter}`;
    counter += 1;
  }
  return slug;
}

async function populateArticle(article) {
  await article.populate("authorId", authorSelect);
  await article.populate("categoryId", categorySelect);
  return article;
}

async function findArticleOrThrow(id) {
  if (!mongoose.isValidObjectId(id)) throw new ApiError(400, "Invalid article id");
  const article = await Article.findById(id);
  if (!article) throw new ApiError(404, "Article not found");
  return article;
}

async function resolveCategory(categoryId) {
  if (!mongoose.isValidObjectId(categoryId)) throw new ApiError(422, "Invalid category");
  const category = await Category.findOne({ _id: categoryId, status: "active" });
  if (!category) throw new ApiError(422, "Category not found or inactive");
  return category;
}

export const listArticles = asyncHandler(async (req, res) => {
  const { page, limit, skip } = getPagination(req.query);
  const viewer = req.user;
  const filter = {};

  if (viewer?.role === "admin") {
    if (req.query.status) filter.status = req.query.status;
  } else if (viewer?.role === "doctor" && req.query.mine === "true") {
    filter.authorId = viewer._id;
    if (req.query.status) filter.status = req.query.status;
  } else {
    filter.status = "published";
  }

  if (req.query.authorId) {
    if (!mongoose.isValidObjectId(req.query.authorId)) throw new ApiError(400, "Invalid author id");
    filter.authorId = req.query.authorId;
  }
  if (req.query.category) {
    const category = mongoose.isValidObjectId(req.query.category)
      ? await Category.findById(req.query.category).select("_id").lean()
      : await Category.findOne({ slug: req.query.category }).select("_id").lean();
    if (!category) {
      return sendSuccess(res, {
        message: "Articles fetched successfully",
        data: [],
        meta: buildMeta({ page, limit, total: 0 }),
      });
    }
    filter.categoryId = category._id;
  }
  if (req.query.search) {
    const rx = new RegExp(escapeRegex(req.query.search), "i");
    filter.$or = [{ title: rx }, { description: rx }];
  }

  const sort = buildSort(req.query, ["publishedAt", "createdAt", "views", "title"], "-publishedAt");
  const [articles, total] = await Promise.all([
    Article.find(filter)
      .populate("authorId", authorSelect)
      .populate("categoryId", categorySelect)
      .sort(sort)
      .skip(skip)
      .limit(limit)
      .lean(),
    Article.countDocuments(filter),
  ]);

  return sendSuccess(res, {
    message: "Articles fetched successfully",
    data: articles,
    meta: buildMeta({ page, limit, total }),
  });
});

export const getArticleBySlug = asyncHandler(async (req, res) => {
  const article = await Article.findOne({ slug: req.params.slug })
    .populate("authorId", authorSelect)
    .populate("categoryId", categorySelect);
  if (!article) throw new ApiError(404, "Article not found");

  const isOwner = req.user && String(article.authorId?._id || article.authorId) === String(req.user._id);
  const isAdmin = req.user?.role === "admin";
  if (article.status !== "published" && !isOwner && !isAdmin) {
    throw new ApiError(404, "Article not found");
  }

  if (article.status === "published") {
    await Article.updateOne({ _id: article._id }, { $inc: { views: 1 } });
    article.views += 1;
  }

  return sendSuccess(res, { message: "Article fetched successfully", data: article.toJSON() });
});

export const createArticle = asyncHandler(async (req, res) => {
  const { title, description, coverImage, content, categoryId, status } = req.body;
  await resolveCategory(categoryId);
  const slug = await uniqueArticleSlug(title);

  const article = await Article.create({
    authorId: req.user._id,
    title,
    slug,
    description,
    coverImage,
    content,
    categoryId,
    status,
    submittedAt: status === "pending" ? new Date() : undefined,
  });

  await populateArticle(article);
  await logActivity({
    actor: req.user,
    action: status === "pending" ? "ARTICLE_SUBMITTED" : "ARTICLE_DRAFTED",
    targetType: "article",
    targetId: article._id,
    description: `${req.user.fullName} ${status === "pending" ? "submitted" : "saved a draft of"} "${article.title}"`,
  });

  return sendSuccess(res, {
    status: 201,
    message: status === "pending" ? "Article submitted for review" : "Draft saved successfully",
    data: article.toJSON(),
  });
});

export const updateArticle = asyncHandler(async (req, res) => {
  const article = await findArticleOrThrow(req.params.id);
  const isOwner = String(article.authorId) === String(req.user._id);
  const isAdmin = req.user.role === "admin";
  if (!isOwner && !isAdmin) throw new ApiError(403, "You can only edit your own articles");

  const { title, description, coverImage, content, categoryId } = req.body;
  if (title !== undefined) article.title = title;
  if (description !== undefined) article.description = description;
  if (coverImage !== undefined) article.coverImage = coverImage;
  if (content !== undefined) article.content = content;
  if (categoryId !== undefined) {
    await resolveCategory(categoryId);
    article.categoryId = categoryId;
  }

  if (isOwner && !isAdmin && article.status === "published") {
    article.status = "pending";
    article.submittedAt = new Date();
    article.reviewNote = "";
    article.reviewedBy = undefined;
    article.reviewedAt = undefined;
  }

  await article.save();
  await populateArticle(article);
  await logActivity({
    actor: req.user,
    action: "ARTICLE_UPDATED",
    targetType: "article",
    targetId: article._id,
    description: `${req.user.fullName} updated "${article.title}"`,
  });

  return sendSuccess(res, {
    message: article.status === "pending" && isOwner && !isAdmin
      ? "Article updated and sent for review"
      : "Article updated successfully",
    data: article.toJSON(),
  });
});

export const deleteArticle = asyncHandler(async (req, res) => {
  const article = await findArticleOrThrow(req.params.id);
  const isOwner = String(article.authorId) === String(req.user._id);
  if (!isOwner && req.user.role !== "admin") throw new ApiError(403, "You can only delete your own articles");
  await article.deleteOne();
  await logActivity({
    actor: req.user,
    action: "ARTICLE_DELETED",
    targetType: "article",
    targetId: article._id,
    description: `${req.user.fullName} deleted "${article.title}"`,
  });
  return sendSuccess(res, { message: "Article deleted successfully", data: null });
});

export const submitArticle = asyncHandler(async (req, res) => {
  const article = await findArticleOrThrow(req.params.id);
  if (String(article.authorId) !== String(req.user._id)) throw new ApiError(403, "You can only submit your own articles");
  if (!["draft", "rejected", "unpublished"].includes(article.status)) {
    throw new ApiError(400, `An article with status "${article.status}" cannot be submitted`);
  }
  article.status = "pending";
  article.submittedAt = new Date();
  article.reviewNote = "";
  await article.save();
  await populateArticle(article);
  await logActivity({
    actor: req.user,
    action: "ARTICLE_SUBMITTED",
    targetType: "article",
    targetId: article._id,
    description: `${req.user.fullName} submitted "${article.title}" for review`,
  });
  return sendSuccess(res, { message: "Article submitted for review", data: article.toJSON() });
});

export const approveArticle = asyncHandler(async (req, res) => {
  const article = await findArticleOrThrow(req.params.id);
  if (article.status === "published") throw new ApiError(400, "Article is already published");
  article.status = "published";
  article.publishedAt = new Date();
  article.reviewedBy = req.user._id;
  article.reviewedAt = new Date();
  article.reviewNote = req.body.reviewNote || "";
  await article.save();
  await populateArticle(article);
  await logActivity({
    actor: req.user,
    action: "ARTICLE_APPROVED",
    targetType: "article",
    targetId: article._id,
    description: `Approved and published "${article.title}"`,
  });
  return sendSuccess(res, { message: "Article published successfully", data: article.toJSON() });
});

export const rejectArticle = asyncHandler(async (req, res) => {
  const article = await findArticleOrThrow(req.params.id);
  article.status = "rejected";
  article.reviewedBy = req.user._id;
  article.reviewedAt = new Date();
  article.reviewNote = req.body.reviewNote;
  await article.save();
  await populateArticle(article);
  await logActivity({
    actor: req.user,
    action: "ARTICLE_REJECTED",
    targetType: "article",
    targetId: article._id,
    description: `Rejected "${article.title}": ${req.body.reviewNote}`,
  });
  return sendSuccess(res, { message: "Article rejected", data: article.toJSON() });
});

export const unpublishArticle = asyncHandler(async (req, res) => {
  const article = await findArticleOrThrow(req.params.id);
  if (article.status !== "published") throw new ApiError(400, "Only published articles can be unpublished");
  article.status = "unpublished";
  article.reviewedBy = req.user._id;
  article.reviewedAt = new Date();
  await article.save();
  await populateArticle(article);
  await logActivity({
    actor: req.user,
    action: "ARTICLE_UNPUBLISHED",
    targetType: "article",
    targetId: article._id,
    description: `Unpublished "${article.title}"`,
  });
  return sendSuccess(res, { message: "Article unpublished", data: article.toJSON() });
});

export const getMyArticles = asyncHandler(async (req, res) => {
  const { page, limit, skip } = getPagination(req.query);
  const filter = { authorId: req.user._id };
  if (req.query.status) filter.status = req.query.status;
  if (req.query.search) filter.title = new RegExp(escapeRegex(req.query.search), "i");

  const [articles, total] = await Promise.all([
    Article.find(filter)
      .populate("categoryId", categorySelect)
      .sort(buildSort(req.query, ["createdAt", "publishedAt", "title", "views"], "-createdAt"))
      .skip(skip)
      .limit(limit)
      .lean(),
    Article.countDocuments(filter),
  ]);

  return sendSuccess(res, {
    message: "Your articles fetched successfully",
    data: articles,
    meta: buildMeta({ page, limit, total }),
  });
});
