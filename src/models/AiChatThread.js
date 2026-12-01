import mongoose, { Schema } from "mongoose";

const aiMessageSchema = new Schema(
  {
    role: { type: String, enum: ["user", "assistant"], required: true },
    content: { type: String, required: true },
    createdAt: { type: Date, default: () => new Date() }
  },
  { _id: false }
);

const aiChatThreadSchema = new Schema(
  {
    businessId: { type: Schema.Types.ObjectId, ref: "Business", required: true },
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    title: { type: String, default: "New Chat", trim: true, maxlength: 80 },
    messages: { type: [aiMessageSchema], default: [] }
  },
  { timestamps: true }
);

aiChatThreadSchema.index({ businessId: 1, userId: 1, updatedAt: -1 });
// Automatically expire inactive threads after 30 days
aiChatThreadSchema.index({ updatedAt: 1 }, { expireAfterSeconds: 30 * 24 * 60 * 60 });

export const AiChatThread =
  mongoose.models.AiChatThread || mongoose.model("AiChatThread", aiChatThreadSchema);
