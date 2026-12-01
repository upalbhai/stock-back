import { Router } from "express";
import { requireAuth } from "../middlewares/auth.js";
import { requireFeature } from "../middlewares/feature.js";
import { rateLimit } from "../middlewares/rateLimiter/index.js";
import { validate } from "../middlewares/validate.js";
import { aiChatSchema, idParamSchema } from "../validators/schemas.js";
import {
  chatWithAssistant,
  listAiThreads,
  getAiThreadById,
  deleteAiThread
} from "../controllers/aiController.js";

const aiRouter = Router();

aiRouter.use(requireAuth, requireFeature("ai_assistant"));

aiRouter.get("/threads", rateLimit("dashboard"), listAiThreads);
aiRouter.get("/threads/:id", rateLimit("dashboard"), validate(idParamSchema, "params"), getAiThreadById);
aiRouter.delete("/threads/:id", rateLimit("dashboard"), validate(idParamSchema, "params"), deleteAiThread);
aiRouter.post("/chat", rateLimit("aiChat"), validate(aiChatSchema), chatWithAssistant);

export { aiRouter };
