import mongoose from "mongoose";
import { ARTICLE_STATUSES } from "../utils/constants.js";

const articleSchema = new mongoose.Schema(
  {
    authorId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    title: { type: String, required: [true, "Title is required"], trim: true, maxlength: 180 },
    slug: { type: String, required: true, unique: true, lowercase: true, trim: true },
    description: { type: String, required: [true, "Description is required"], trim: true, maxlength: 500 },
    coverImage: { type: String, trim: true, default: "" },
    content: { type: String, required: [true, "Content is required"], trim: true, maxlength: 50000 },
    categoryId: { type: mongoose.Schema.Types.ObjectId, ref: "Category", required: true, index: true },
    status: { type: String, enum: ARTICLE_STATUSES, default: "draft", index: true },
    reviewNote: { type: String, trim: true, maxlength: 1000, default: "" },
    reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    reviewedAt: { type: Date },
    submittedAt: { type: Date },
    publishedAt: { type: Date, index: true },
    views: { type: Number, default: 0, min: 0 },
  },
  { timestamps: true }
);

articleSchema.index({ status: 1, publishedAt: -1 });
articleSchema.index({ authorId: 1, status: 1 });
articleSchema.index({ categoryId: 1, status: 1 });
articleSchema.index({ title: 1 });

export const Article = mongoose.model("Article", articleSchema);
