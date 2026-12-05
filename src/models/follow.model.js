import mongoose from "mongoose";

const followSchema = new mongoose.Schema(
  {
    patientId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    doctorId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

followSchema.index({ patientId: 1, doctorId: 1 }, { unique: true });
followSchema.index({ doctorId: 1, createdAt: -1 });

export const Follow = mongoose.model("Follow", followSchema);
