import mongoose from "mongoose";
import { ROLES, ACCOUNT_STATUSES, CARE_STATUSES, GENDERS } from "../utils/constants.js";

const doctorProfileSchema = new mongoose.Schema(
  {
    specialization: { type: String, trim: true, default: "" },
    hospital: { type: String, trim: true, default: "" },
    qualification: { type: String, trim: true, default: "" },
    experienceYears: { type: Number, min: 0, max: 70, default: 0 },
    bio: { type: String, trim: true, maxlength: 2000, default: "" },
  },
  { _id: false }
);

const patientProfileSchema = new mongoose.Schema(
  {
    dateOfBirth: { type: Date },
    gender: { type: String, enum: [...GENDERS, ""], default: "" },
    condition: { type: String, trim: true, maxlength: 120, default: "" },
    assignedDoctorIds: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
    careStatus: { type: String, enum: CARE_STATUSES, default: "active" },
  },
  { _id: false }
);

const userSchema = new mongoose.Schema(
  {
    fullName: { type: String, required: [true, "Full name is required"], trim: true, maxlength: 120 },
    email: {
      type: String,
      required: [true, "Email is required"],
      unique: true,
      lowercase: true,
      trim: true,
      match: [/^[^\s@]+@[^\s@]+\.[^\s@]+$/, "Invalid email address"],
    },
    authId: { type: String, unique: true, sparse: true, index: true },
    passwordHash: { type: String, select: false },
    role: { type: String, enum: ROLES, default: "patient", index: true },
    status: { type: String, enum: ACCOUNT_STATUSES, default: "active", index: true },
    phone: { type: String, trim: true, default: "" },
    avatar: { type: String, trim: true, default: "" },
    doctorProfile: { type: doctorProfileSchema, default: undefined },
    patientProfile: { type: patientProfileSchema, default: undefined },
    lastLoginAt: { type: Date },
    isDeleted: { type: Boolean, default: false, index: true },
  },
  {
    timestamps: true,
    toJSON: {
      transform(_doc, ret) {
        delete ret.passwordHash;
        delete ret.authId;
        delete ret.__v;
        delete ret.isDeleted;
        return ret;
      },
    },
  }
);

userSchema.index({ role: 1, status: 1 });
userSchema.index({ role: 1, isDeleted: 1, createdAt: -1 });
userSchema.index({ role: 1, isDeleted: 1, status: 1, createdAt: -1 });
userSchema.index({ "doctorProfile.specialization": 1 });
userSchema.index({ "patientProfile.assignedDoctorIds": 1 });
userSchema.index({ "patientProfile.careStatus": 1 });
userSchema.index({ role: 1, isDeleted: 1, "patientProfile.careStatus": 1, createdAt: -1 });
userSchema.index({ "patientProfile.condition": 1 });
userSchema.index({ fullName: 1 });
userSchema.index({ createdAt: -1 });

userSchema.statics.findByEmail = function findByEmail(email) {
  return this.findOne({ email: String(email).toLowerCase().trim(), isDeleted: false });
};

export const User = mongoose.model("User", userSchema);
