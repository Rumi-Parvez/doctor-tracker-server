import { z } from "zod";
import { ACCOUNT_STATUSES, CARE_STATUSES, GENDERS } from "../../utils/constants.js";

const optionalDate = z
  .string()
  .trim()
  .optional()
  .refine((value) => !value || !Number.isNaN(new Date(value).getTime()), "Invalid date");

export const createPatientSchema = z.object({
  fullName: z.string().trim().min(2, "Full name is required").max(120),
  email: z.string().trim().toLowerCase().email("Enter a valid email address"),
  password: z.string().min(8).max(72),
  phone: z.string().trim().max(30).optional().default(""),
  avatar: z.string().trim().max(500).optional().default(""),
  dateOfBirth: optionalDate,
  gender: z.enum([...GENDERS, ""]).optional().default(""),
  condition: z.string().trim().max(120).optional().default(""),
  assignedDoctorIds: z.array(z.string().trim()).optional().default([]),
  careStatus: z.enum(CARE_STATUSES).optional().default("active"),
  status: z.enum(ACCOUNT_STATUSES).optional().default("active"),
});

export const updatePatientSchema = z.object({
  fullName: z.string().trim().min(2).max(120).optional(),
  email: z.string().trim().toLowerCase().email().optional(),
  phone: z.string().trim().max(30).optional(),
  avatar: z.string().trim().max(500).optional(),
  dateOfBirth: optionalDate,
  gender: z.enum([...GENDERS, ""]).optional(),
  condition: z.string().trim().max(120).optional(),
  assignedDoctorIds: z.array(z.string().trim()).optional(),
  careStatus: z.enum(CARE_STATUSES).optional(),
  note: z.string().trim().max(500).optional(),
  status: z.enum(ACCOUNT_STATUSES).optional(),
});

export const updateCareStatusSchema = z.object({
  careStatus: z.enum(CARE_STATUSES, { message: "Invalid care status" }),
  condition: z.string().trim().max(120).optional(),
  note: z.string().trim().max(500).optional().default(""),
});

export const updateMyPatientSchema = z.object({
  fullName: z.string().trim().min(2).max(120).optional(),
  phone: z.string().trim().max(30).optional(),
  avatar: z.string().trim().max(500).optional(),
  dateOfBirth: optionalDate,
  gender: z.enum([...GENDERS, ""]).optional(),
});
