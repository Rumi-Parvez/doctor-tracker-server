import { z } from "zod";

export const updateProfileSchema = z.object({
  fullName: z.string().trim().min(2).max(120).optional(),
  phone: z.string().trim().max(30).optional(),
  avatar: z.string().trim().max(500).optional(),
  doctorProfile: z
    .object({
      specialization: z.string().trim().max(120).optional(),
      hospital: z.string().trim().max(160).optional(),
      qualification: z.string().trim().max(160).optional(),
      experienceYears: z.coerce.number().min(0).max(70).optional(),
      bio: z.string().trim().max(2000).optional(),
    })
    .optional(),
  patientProfile: z
    .object({
      dateOfBirth: z.string().trim().optional(),
      gender: z.enum(["male", "female", "other", ""]).optional(),
    })
    .optional(),
});
