import { consumeToken } from "./redisBucket.js";
import { consumeMemoryToken } from "./memoryBucket.js";
import { generateKey } from "./keyGenerator.js";
import {
  ENDPOINT_CONFIGS,
  TIER_MULTIPLIERS,
  resolveTier,
  isWhitelisted,
} from "./endpointConfigs.js";
import { setRateLimitHeaders } from "../../utils/rateLimitHeaders.js";
import { logger } from "../../utils/logger.js";

/**
 * @fileoverview Express middleware factory for rate limiting.
 *
 * Usage in routes:
 *   import { rateLimit } from "../middlewares/rateLimiter/index.js";
 *   router.post("/login", rateLimit("login"), loginController);
 *
 * The factory:
 *  1. Checks the whitelist — bypasses if matched
 *  2. Looks up the endpoint config
 *  3. Generates a Redis key
 *  4. Resolves the subscription tier and scales capacity
 *  5. Calls the atomic Lua script via redisBucket
 *  6. Sets response headers
 *  7. Returns 429 or calls next()
 *  8. Non-auth routes fail open if Redis is down.
 *     Auth routes fall back to an in-memory bucket and are never whitelisted.
 */

const AUTH_ENDPOINTS = new Set(["login", "register", "sendOtp", "forgotPassword", "checkEmail"]);

/** @type {import("redis").RedisClientType|null} */
let _redisClient = null;

function isAuthEndpoint(endpointName) {
  return AUTH_ENDPOINTS.has(endpointName);
}

function accountRateKey(endpointName, body) {
  if (endpointName !== "login" || typeof body?.email !== "string") return null;
  const email = body.email.trim().toLowerCase();
  if (!email || email.length > 320) return null;
  return `rate:login:account:${email}`;
}

/**
 * Inject the Redis client. Must be called once at startup
 * (before any requests are handled).
 *
 * @param {import("redis").RedisClientType} client
 */
export function setRedisClient(client) {
  _redisClient = client;
}

/**
 * Create an Express rate-limiting middleware for a named endpoint.
 *
 * @param {string} endpointName - Key into ENDPOINT_CONFIGS (e.g. "login", "productSearch")
 * @param {object} [overrides]  - Optional overrides for the base config
 * @param {number} [overrides.capacity]
 * @param {number} [overrides.refillRate]
 * @param {number} [overrides.refillIntervalMs]
 * @returns {import("express").RequestHandler}
 */
export function rateLimit(endpointName, overrides) {
  const baseConfig = ENDPOINT_CONFIGS[endpointName] || ENDPOINT_CONFIGS.default;

  return async function rateLimitMiddleware(req, res, next) {
    const authEndpoint = isAuthEndpoint(endpointName);

    // Localhost and health checks stay exempt. Login and the other auth
    // routes do not, so a local or loopback client cannot brute force.
    if (!authEndpoint && isWhitelisted(req)) {
      return next();
    }

    const redisReady = Boolean(_redisClient?.isReady);
    if (!redisReady && !authEndpoint) {
      logger.warn("Rate limiter: Redis unavailable — allowing request");
      return next();
    }

    try {
      const config = {
        capacity: overrides?.capacity ?? baseConfig.capacity,
        refillRate: overrides?.refillRate ?? baseConfig.refillRate,
        refillIntervalMs: overrides?.refillIntervalMs ?? baseConfig.refillIntervalMs,
        keyStrategy: baseConfig.keyStrategy,
      };

      const planSlug = req.user?.planSlug ?? null;
      const tier = resolveTier(planSlug);
      const multiplier = TIER_MULTIPLIERS[tier]?.capacityMultiplier ?? 1;
      const scaledCapacity = Math.floor(config.capacity * multiplier);
      const bucketConfig = {
        capacity: scaledCapacity,
        refillRate: config.refillRate,
        refillIntervalMs: config.refillIntervalMs,
      };

      const keys = [generateKey(req, endpointName, config.keyStrategy)];
      const accountKey = accountRateKey(endpointName, req.body);
      if (accountKey) keys.push(accountKey);

      let result = { allowed: true, remaining: scaledCapacity, retryAfterMs: 0, limit: scaledCapacity };
      for (const key of keys) {
        const current = await consumeBucket(key, bucketConfig, redisReady, authEndpoint);
        if (!current.allowed) {
          if (result.allowed || current.retryAfterMs > result.retryAfterMs) {
            result = current;
          }
        } else if (result.allowed && current.remaining < result.remaining) {
          result = current;
        }
      }

      setRateLimitHeaders(res, {
        limit: scaledCapacity,
        remaining: result.remaining,
        retryAfterMs: result.retryAfterMs,
        refillRate: config.refillRate,
        refillIntervalMs: config.refillIntervalMs,
      });

      if (!result.allowed) {
        const retryAfterSeconds = Math.max(1, Math.ceil(result.retryAfterMs / 1000));
        res.set("Retry-After", String(retryAfterSeconds));
        return res.status(429).json({
          success: false,
          message: "Too many requests.",
          retryAfter: retryAfterSeconds,
        });
      }

      return next();
    } catch (err) {
      if (!authEndpoint) {
        logger.error("Rate limiter error — allowing request", err);
        return next();
      }
      logger.error("Rate limiter error — denying auth request", err);
      return res.status(429).json({
        success: false,
        message: "Too many requests.",
        retryAfter: 60,
      });
    }
  };
}

async function consumeBucket(key, bucketConfig, redisReady, authEndpoint) {
  if (!redisReady) {
    return consumeMemoryToken(key, bucketConfig);
  }
  try {
    return await consumeToken(_redisClient, key, bucketConfig);
  } catch (err) {
    if (!authEndpoint) throw err;
    logger.error("Rate limiter redis error — using memory for auth", err);
    return consumeMemoryToken(key, bucketConfig);
  }
}
