import mongoose, { Schema } from "mongoose";

const aiKnowledgeChunkSchema = new Schema(
  {
    sourceKey: { type: String, required: true, unique: true, trim: true },
    topic: { type: String, required: true, trim: true },
    title: { type: String, required: true, trim: true },
    content: { type: String, required: true },
    contentHash: { type: String, required: true },
    embedding: { type: [Number], required: true },
    isActive: { type: Boolean, default: true }
  },
  { timestamps: true }
);

aiKnowledgeChunkSchema.index({ isActive: 1, topic: 1 });

export const AiKnowledgeChunk =
  mongoose.models.AiKnowledgeChunk ||
  mongoose.model("AiKnowledgeChunk", aiKnowledgeChunkSchema);
