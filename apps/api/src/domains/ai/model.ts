import mongoose, { Schema } from "mongoose";

const toolTraceSchema = new Schema(
  {
    callId: { type: String, required: true },
    toolName: { type: String, required: true },
    label: { type: String, required: true },
    ok: { type: Boolean, required: true },
    summary: { type: String, required: true },
    mutatesData: { type: Boolean, required: true, default: false },
  },
  { _id: false },
);

const suggestedPageSchema = new Schema(
  {
    to: { type: String, required: true },
    title: { type: String, required: true },
    description: { type: String, required: true },
    workflowId: { type: Number, required: false },
  },
  { _id: false },
);

const messageSchema = new Schema(
  {
    role: { type: String, enum: ["user", "assistant"], required: true },
    content: { type: String, required: true, maxlength: 16000 },
    toolCalls: { type: [toolTraceSchema], default: [] },
    suggestedPages: { type: [suggestedPageSchema], default: [] },
    createdAt: { type: Date, required: true, default: () => new Date() },
  },
  { _id: false },
);

const aiConversationSchema = new Schema(
  {
    userId: { type: String, required: true, immutable: true, index: true },
    title: { type: String, required: true, maxlength: 140 },
    messages: { type: [messageSchema], default: [] },
  },
  { timestamps: true },
);

aiConversationSchema.index({ userId: 1, updatedAt: -1 });

export const AiConversation = mongoose.model("AiConversation", aiConversationSchema);
