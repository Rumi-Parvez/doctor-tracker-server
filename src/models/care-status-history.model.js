import mongoose from "mongoose";
import { CARE_STATUSES } from "../utils/constants.js";

const careStatusHistorySchema = new mongoose.Schema(
  {
    patientId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    changedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    oldStatus: { type: String, enum: CARE_STATUSES, required: true },
    newStatus: { type: String, enum: CARE_STATUSES, required: true },
    note: { type: String, trim: true, maxlength: 500, default: "" },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

careStatusHistorySchema.index({ patientId: 1, createdAt: -1 });

export const CareStatusHistory = mongoose.model("CareStatusHistory", careStatusHistorySchema);
