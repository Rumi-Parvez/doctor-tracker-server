import { z } from "zod";

export const createArticleSchema = z.object({
  title: z.string().trim().min(5, "Title must be at least 5 characters").max(180),
  description: z.string().trim().min(10, "Description must be at least 10 characters").max(500),
  coverImage: z.string().trim().max(500).optional().default(""),
  content: z.string().trim().min(20, "Content must be at least 20 characters").max(50000),
  categoryId: z.string().trim().min(1, "Category is required"),
  status: z.enum(["draft", "pending"]).optional().default("draft"),
});

export const updateArticleSchema = z.object({
  title: z.string().trim().min(5).max(180).optional(),
  description: z.string().trim().min(10).max(500).optional(),
  coverImage: z.string().trim().max(500).optional(),
  content: z.string().trim().min(20).max(50000).optional(),
  categoryId: z.string().trim().min(1).optional(),
});

export const rejectArticleSchema = z.object({
  reviewNote: z.string().trim().min(3, "Provide a rejection reason").max(1000),
});

export const approveArticleSchema = z.object({
  reviewNote: z.string().trim().max(1000).optional().default(""),
});
