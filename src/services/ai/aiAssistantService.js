import { ChatGoogleGenerativeAI } from "@langchain/google-genai";
import { AIMessage, HumanMessage, SystemMessage, ToolMessage } from "@langchain/core/messages";
import { getAiConfig } from "../configService.js";
import { AI_LIMITS } from "./constants.js";
import { buildScopedTools } from "./tools/index.js";
import { invalidateRagCache } from "./knowledge/ragService.js";

let cachedLlm = null;
let cachedLlmSignature = "";

function getChatModel({ apiKey, model }) {
  const signature = `${model}:${apiKey}`;
  if (cachedLlm && cachedLlmSignature === signature) {
    return cachedLlm;
  }
  cachedLlm = new ChatGoogleGenerativeAI({
    apiKey,
    model,
    temperature: 0.2
  });
  cachedLlmSignature = signature;
  return cachedLlm;
}

export function invalidateAiCaches() {
  cachedLlm = null;
  cachedLlmSignature = "";
  invalidateRagCache();
}

function extractText(content) {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => (typeof part === "string" ? part : part?.text || ""))
      .join("")
      .trim();
  }
  return "";
}

function buildSystemPrompt(userContext) {
  return [
    `You are Hisab AI, the smart assistant for "${userContext.businessName || "this store"}" on Mini Hisab (currency: ${userContext.currency || "INR"}, role: ${userContext.role}).`,
    "Rules:",
    "1. Use the provided store tools for live numbers and call search_software_knowledge (or get_software_guide) for how-to, feature, route, or troubleshooting questions.",
    "2. Never invent numbers. If a tool is unavailable for this user's role or they ask about another business, explain that access is restricted.",
    "3. For casual greetings (hi/hello), reply briefly and offer help without repeating earlier answers.",
    "4. Reply in concise, friendly plain text using simple • bullets (avoid raw ** markdown asterisks)."
  ].join("\n");
}

/**
 * Runs a single turn of Hisab AI with cached Gemini client & parallel tool execution.
 */
export async function runAiAssistantChat({ message, history = [], userContext }) {
  const aiConfig = await getAiConfig();
  if (!aiConfig.enabled) {
    const err = new Error("Hisab AI is currently disabled by administrator");
    err.statusCode = 503;
    throw err;
  }
  if (!aiConfig.isConfigured) {
    const err = new Error("Hisab AI is not configured yet. Please add a Gemini API key in Admin Settings.");
    err.statusCode = 503;
    throw err;
  }

  const tools = buildScopedTools(userContext);
  const toolsByName = Object.fromEntries(tools.map((t) => [t.name, t]));
  const llm = getChatModel({ apiKey: aiConfig.apiKey, model: aiConfig.model });
  const modelWithTools = tools.length > 0 ? llm.bindTools(tools) : llm;

  const messages = [new SystemMessage(buildSystemPrompt(userContext))];

  for (const item of history.slice(-AI_LIMITS.MAX_CONTEXT_HISTORY)) {
    if (!item?.content) continue;
    const text = String(item.content).trim();
    const compact =
      text.length > AI_LIMITS.MAX_HISTORY_CHAR_LEN
        ? `${text.slice(0, AI_LIMITS.MAX_HISTORY_CHAR_LEN)}…`
        : text;
    if (item.role === "assistant") {
      messages.push(new AIMessage(compact));
    } else if (item.role === "user") {
      messages.push(new HumanMessage(compact));
    }
  }

  messages.push(new HumanMessage(message));

  let response;
  try {
    response = await modelWithTools.invoke(messages);

    for (let step = 0; step < AI_LIMITS.MAX_TOOL_STEPS; step += 1) {
      const toolCalls = response.tool_calls || [];
      if (!toolCalls.length) break;

      messages.push(response);

      // Execute requested tools in parallel for minimum latency
      const toolMessages = await Promise.all(
        toolCalls.map(async (call) => {
          const targetTool = toolsByName[call.name];
          let output = "Tool unavailable for your role.";
          if (targetTool) {
            try {
              output = await targetTool.invoke(call.args || {});
            } catch (toolErr) {
              output = `Error executing tool: ${toolErr.message}`;
            }
          }
          return new ToolMessage({
            tool_call_id: call.id,
            name: call.name,
            content: typeof output === "string" ? output : JSON.stringify(output)
          });
        })
      );

      messages.push(...toolMessages);
      response = await modelWithTools.invoke(messages);
    }
  } catch (llmErr) {
    const msg = String(llmErr?.message || "");
    if (llmErr?.status === 429 || msg.includes("429") || msg.toLowerCase().includes("quota")) {
      const err = new Error("Hisab AI has reached today's AI quota limit. Please try again later or check your Gemini API plan.");
      err.statusCode = 429;
      throw err;
    }
    throw llmErr;
  }

  return {
    reply: extractText(response.content) || "I couldn't generate a response. Please try rephrasing your question.",
    model: aiConfig.model
  };
}
