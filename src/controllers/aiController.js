import mongoose from "mongoose";
import { successResponse } from "../utils/successResponse.js";
import { errorResponse } from "../utils/errorResponse.js";
import { runAiAssistantChat, AI_LIMITS } from "../services/ai/index.js";
import { AiChatThread } from "../models/AiChatThread.js";

async function trimOldThreads(businessId, userId) {
  const excess = await AiChatThread.find({ businessId, userId })
    .sort({ updatedAt: -1 })
    .skip(AI_LIMITS.MAX_THREADS_PER_USER)
    .select("_id")
    .lean();

  if (excess.length > 0) {
    await AiChatThread.deleteMany({
      _id: { $in: excess.map((t) => t._id) }
    });
  }
}

/**
 * Lists up to 15 thread summaries plus full messages for only the most recent thread
 * to keep initial payload size minimal.
 */
export async function listAiThreads(req, res, next) {
  try {
    const businessId = req.user?.businessId;
    const userId = req.user?.userId;
    if (!businessId || !userId) {
      return errorResponse({ res, statusCode: 403, message: "Business context required" });
    }

    const threadSummaries = await AiChatThread.find({ businessId, userId })
      .sort({ updatedAt: -1 })
      .limit(AI_LIMITS.MAX_THREADS_PER_USER)
      .select("_id title updatedAt")
      .lean();

    let activeThread = null;
    if (threadSummaries.length > 0) {
      activeThread = await AiChatThread.findOne({
        _id: threadSummaries[0]._id,
        businessId,
        userId
      })
        .select("_id title updatedAt messages")
        .lean();
    }

    return successResponse({
      res,
      data: { threads: threadSummaries, activeThread }
    });
  } catch (error) {
    return next(error);
  }
}

export async function getAiThreadById(req, res, next) {
  try {
    const businessId = req.user?.businessId;
    const userId = req.user?.userId;
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return errorResponse({ res, statusCode: 400, message: "Invalid thread ID" });
    }

    const thread = await AiChatThread.findOne({ _id: id, businessId, userId })
      .select("_id title updatedAt messages")
      .lean();

    if (!thread) {
      return errorResponse({ res, statusCode: 404, message: "Chat thread not found" });
    }

    return successResponse({ res, data: { thread } });
  } catch (error) {
    return next(error);
  }
}

export async function deleteAiThread(req, res, next) {
  try {
    const businessId = req.user?.businessId;
    const userId = req.user?.userId;
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return errorResponse({ res, statusCode: 400, message: "Invalid thread ID" });
    }

    await AiChatThread.deleteOne({ _id: id, businessId, userId });
    return successResponse({ res, message: "Chat thread deleted" });
  } catch (error) {
    return next(error);
  }
}

export async function chatWithAssistant(req, res, next) {
  try {
    const { message, history, threadId } = req.body;
    const businessId = req.user?.businessId;
    const userId = req.user?.userId;
    if (!businessId || !userId) {
      return errorResponse({ res, statusCode: 403, message: "Business context required" });
    }

    let thread = null;
    if (threadId && mongoose.Types.ObjectId.isValid(threadId)) {
      thread = await AiChatThread.findOne({ _id: threadId, businessId, userId }).lean();
    }

    const contextHistory = thread
      ? (thread.messages || []).slice(-AI_LIMITS.MAX_CONTEXT_HISTORY)
      : Array.isArray(history)
        ? history.slice(-AI_LIMITS.MAX_CONTEXT_HISTORY)
        : [];

    const result = await runAiAssistantChat({
      message,
      history: contextHistory,
      userContext: {
        userId,
        businessId,
        outletIds: req.user.outletIds || [],
        role: req.user.role,
        permissions: req.user.permissions || [],
        businessName: req.business?.name || "",
        currency: req.business?.currency || "INR"
      }
    });

    const newMessages = [
      { role: "user", content: message, createdAt: new Date() },
      { role: "assistant", content: result.reply, createdAt: new Date() }
    ];

    if (thread) {
      await AiChatThread.updateOne(
        { _id: thread._id, businessId, userId },
        {
          $push: {
            messages: {
              $each: newMessages,
              $slice: -AI_LIMITS.MAX_MESSAGES_PER_THREAD
            }
          }
        }
      );
    } else {
      const title = message.slice(0, 40) + (message.length > 40 ? "…" : "");
      thread = await AiChatThread.create({
        businessId,
        userId,
        title,
        messages: newMessages
      });
      trimOldThreads(businessId, userId).catch(() => {});
    }

    return successResponse({
      res,
      data: {
        reply: result.reply,
        model: result.model,
        threadId: thread._id.toString(),
        title: thread.title
      }
    });
  } catch (error) {
    if (error.statusCode) {
      return errorResponse({ res, statusCode: error.statusCode, message: error.message });
    }
    return next(error);
  }
}
