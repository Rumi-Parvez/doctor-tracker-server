import mongoose from "mongoose";
import { ROLES } from "../utils/constants.js";

const activitySchema = new mongoose.Schema(
  {
    actorId: { type: mongoose.Schema.Types.ObjectId, ref: "User", index: true },
    actorRole: { type: String, enum: ROLES },
    action: { type: String, required: true, trim: true, index: true },
    targetType: { type: String, trim: true, index: true },
    targetId: { type: mongoose.Schema.Types.ObjectId, index: true },
    description: { type: String, trim: true, maxlength: 500, default: "" },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

activitySchema.index({ createdAt: -1 });
activitySchema.index({ targetType: 1, targetId: 1 });

export const Activity = mongoose.model("Activity", activitySchema);
