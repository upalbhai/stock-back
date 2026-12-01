import crypto from "crypto";
import { GoogleGenerativeAIEmbeddings } from "@langchain/google-genai";
import { AiKnowledgeChunk } from "../../../models/AiKnowledgeChunk.js";
import { getAiConfig } from "../../configService.js";
import { AI_LIMITS } from "../constants.js";
import { SOFTWARE_TOPICS } from "./softwareKnowledge.js";

let cachedChunks = null;
let chunkCacheExpiry = 0;
let cachedEmbedder = null;
let cachedEmbedderKey = "";
const queryEmbeddingCache = new Map();

function hashText(text) {
  return crypto.createHash("sha256").update(text).digest("hex");
}

function normalizeVector(vec) {
  if (!Array.isArray(vec) || vec.length === 0) return [];
  let sumSq = 0;
  for (let i = 0; i < vec.length; i += 1) {
    sumSq += vec[i] * vec[i];
  }
  const norm = Math.sqrt(sumSq);
  if (norm === 0) return vec;
  return vec.map((v) => v / norm);
}

function dotProduct(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return 0;
  let sum = 0;
  for (let i = 0; i < a.length; i += 1) {
    sum += a[i] * b[i];
  }
  return sum;
}

function getEmbedder(apiKey) {
  if (cachedEmbedder && cachedEmbedderKey === apiKey) {
    return cachedEmbedder;
  }
  cachedEmbedder = new GoogleGenerativeAIEmbeddings({
    apiKey,
    model: AI_LIMITS.EMBEDDING_MODEL
  });
  cachedEmbedderKey = apiKey;
  return cachedEmbedder;
}

export function invalidateRagCache() {
  cachedChunks = null;
  chunkCacheExpiry = 0;
  cachedEmbedder = null;
  cachedEmbedderKey = "";
  queryEmbeddingCache.clear();
}

function buildSoftwareChunks() {
  return Object.entries(SOFTWARE_TOPICS).map(([topic, entry]) => {
    const lines = [];
    if (entry.summary) lines.push(entry.summary);
    if (Array.isArray(entry.modules)) lines.push(...entry.modules);
    if (Array.isArray(entry.details)) lines.push(...entry.details);
    const content = `${entry.title}\n${lines.join("\n")}`;
    return {
      sourceKey: `software:${topic}`,
      topic,
      title: entry.title,
      content,
      contentHash: hashText(content)
    };
  });
}

/**
 * Incrementally syncs SOFTWARE_TOPICS embeddings into MongoDB (only re-embeds changed/new topics).
 */
export async function syncSoftwareKnowledgeEmbeddings() {
  const aiConfig = await getAiConfig();
  if (!aiConfig.isConfigured) {
    return { synced: 0, skipped: 0, reason: "AI key not configured" };
  }

  const desired = buildSoftwareChunks();
  const existing = await AiKnowledgeChunk.find({
    sourceKey: { $in: desired.map((d) => d.sourceKey) }
  })
    .select("sourceKey contentHash")
    .lean();

  const existingByHash = new Map(existing.map((e) => [e.sourceKey, e.contentHash]));
  const toEmbed = desired.filter((d) => existingByHash.get(d.sourceKey) !== d.contentHash);

  if (toEmbed.length === 0) {
    return { synced: 0, skipped: desired.length };
  }

  const embedder = getEmbedder(aiConfig.apiKey);
  const vectors = await embedder.embedDocuments(toEmbed.map((d) => d.content));

  await Promise.all(
    toEmbed.map((chunk, idx) =>
      AiKnowledgeChunk.findOneAndUpdate(
        { sourceKey: chunk.sourceKey },
        {
          topic: chunk.topic,
          title: chunk.title,
          content: chunk.content,
          contentHash: chunk.contentHash,
          embedding: vectors[idx],
          isActive: true
        },
        { upsert: true, new: true }
      )
    )
  );

  invalidateRagCache();
  return { synced: toEmbed.length, skipped: desired.length - toEmbed.length };
}

async function loadNormalizedChunks() {
  const now = Date.now();
  if (cachedChunks && now < chunkCacheExpiry) {
    return cachedChunks;
  }

  let rows = await AiKnowledgeChunk.find({ isActive: true })
    .select("sourceKey topic title content embedding")
    .lean();

  if (rows.length === 0) {
    await syncSoftwareKnowledgeEmbeddings();
    rows = await AiKnowledgeChunk.find({ isActive: true })
      .select("sourceKey topic title content embedding")
      .lean();
  }

  // Pre-normalize stored vectors so runtime similarity is a pure dot product
  cachedChunks = rows.map((r) => ({
    topic: r.topic,
    title: r.title,
    content: r.content,
    unitVec: normalizeVector(r.embedding)
  }));
  chunkCacheExpiry = now + AI_LIMITS.RAG_CACHE_TTL_MS;
  return cachedChunks;
}

async function getQueryVector(query, apiKey) {
  const normalizedQuery = String(query || "").trim().toLowerCase();
  if (queryEmbeddingCache.has(normalizedQuery)) {
    const val = queryEmbeddingCache.get(normalizedQuery);
    queryEmbeddingCache.delete(normalizedQuery);
    queryEmbeddingCache.set(normalizedQuery, val);
    return val;
  }

  const rawVec = await getEmbedder(apiKey).embedQuery(query);
  const unitVec = normalizeVector(rawVec);

  if (queryEmbeddingCache.size >= AI_LIMITS.QUERY_EMBED_CACHE_MAX) {
    const oldestKey = queryEmbeddingCache.keys().next().value;
    queryEmbeddingCache.delete(oldestKey);
  }
  queryEmbeddingCache.set(normalizedQuery, unitVec);
  return unitVec;
}

/**
 * Semantic RAG search across indexed Mini Hisab knowledge chunks with query embedding LRU cache.
 */
export async function searchKnowledgeRag(query, topK = 3) {
  const chunks = await loadNormalizedChunks();
  if (!chunks.length) return [];

  try {
    const aiConfig = await getAiConfig();
    if (!aiConfig.isConfigured) {
      throw new Error("AI key not configured");
    }

    const queryVec = await getQueryVector(query, aiConfig.apiKey);

    return chunks
      .map((c) => ({
        topic: c.topic,
        title: c.title,
        content: c.content,
        score: dotProduct(queryVec, c.unitVec)
      }))
      .sort((a, b) => b.score - a.score)
      .slice(0, topK);
  } catch {
    const words = String(query || "")
      .toLowerCase()
      .split(/\s+/)
      .filter((w) => w.length > 2);

    return chunks
      .map((c) => {
        const hay = `${c.title} ${c.content}`.toLowerCase();
        const hits = words.reduce((acc, w) => acc + (hay.includes(w) ? 1 : 0), 0);
        return {
          topic: c.topic,
          title: c.title,
          content: c.content,
          score: hits
        };
      })
      .sort((a, b) => b.score - a.score)
      .slice(0, topK);
  }
}
