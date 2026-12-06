import { z } from "zod";
import { ACCOUNT_STATUSES, CARE_STATUSES, GENDERS } from "../../utils/constants.js";

const profileSchema = z.object({
  specialization: z.string().trim().max(120).optional().default(""),
  hospital: z.string().trim().max(160).optional().default(""),
  qualification: z.string().trim().max(160).optional().default(""),
  experienceYears: z.coerce.number().min(0).max(70).optional().default(0),
  bio: z.string().trim().max(2000).optional().default(""),
});

export const createDoctorSchema = z.object({
  fullName: z.string().trim().min(2, "Full name is required").max(120),
  email: z.string().trim().toLowerCase().email("Enter a valid email address"),
  password: z.string().min(8).max(72),
  phone: z.string().trim().max(30).optional().default(""),
  avatar: z.string().trim().max(500).optional().default(""),
  specialization: z.string().trim().min(2, "Specialization is required").max(120),
  hospital: z.string().trim().max(160).optional().default(""),
  qualification: z.string().trim().max(160).optional().default(""),
  experienceYears: z.coerce.number().min(0).max(70).optional().default(0),
  bio: z.string().trim().max(2000).optional().default(""),
  status: z.enum(ACCOUNT_STATUSES).optional().default("active"),
});

export const updateDoctorSchema = z.object({
  fullName: z.string().trim().min(2).max(120).optional(),
  email: z.string().trim().toLowerCase().email().optional(),
  phone: z.string().trim().max(30).optional(),
  avatar: z.string().trim().max(500).optional(),
  status: z.enum(ACCOUNT_STATUSES).optional(),
  doctorProfile: profileSchema.partial().optional(),
});

export const doctorQuerySchema = z.object({
  page: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  search: z.string().trim().max(120).optional(),
  specialization: z.string().trim().max(120).optional(),
  status: z.enum(ACCOUNT_STATUSES).optional(),
  sortBy: z.string().trim().max(40).optional(),
  sortOrder: z.enum(["asc", "desc"]).optional(),
});

export const patientQuerySchema = z.object({
  page: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  search: z.string().trim().max(120).optional(),
  careStatus: z.enum(["active", "follow_up_required", "completed", "archived"]).optional(),
  status: z.enum(ACCOUNT_STATUSES).optional(),
  doctorId: z.string().trim().optional(),
  sortBy: z.string().trim().max(40).optional(),
  sortOrder: z.enum(["asc", "desc"]).optional(),
});

export const genderSchema = z.enum([...GENDERS, ""]).optional();

const optionalDate = z
  .string()
  .trim()
  .optional()
  .refine((value) => !value || !Number.isNaN(new Date(value).getTime()), "Invalid date");

export const addDoctorPatientSchema = z.union([
  z.object({
    patientId: z.string().trim().min(1, "Patient ID is required"),
  }),
  z.object({
    fullName: z.string().trim().min(2, "Full name is required").max(120),
    email: z.string().trim().toLowerCase().email("Enter a valid email address"),
    password: z.string().min(8).max(72),
    phone: z.string().trim().max(30).optional().default(""),
    avatar: z.string().trim().max(500).optional().default(""),
    dateOfBirth: optionalDate,
    gender: z.enum([...GENDERS, ""]).optional().default(""),
    condition: z.string().trim().max(120).optional().default(""),
    careStatus: z.enum(CARE_STATUSES).optional().default("active"),
    status: z.enum(ACCOUNT_STATUSES).optional().default("active"),
  }),
]);
