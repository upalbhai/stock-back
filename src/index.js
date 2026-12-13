import { createApp } from "./app.js";
import { connectDatabase } from "./config/db.js";
import { connectRedis, redisClient } from "./config/redis.js";
import { initRateLimiter } from "./middlewares/rateLimiter/index.js";
import { env } from "./config/env.js";
import { logger } from "./utils/logger.js";
import { ensureInitialSettings } from "./services/configService.js";

import http from "http";
import { initSocket } from "./config/socket.js";

async function start() {
  await connectDatabase();
  await ensureInitialSettings();
  await connectRedis();
  
  if (redisClient.isOpen) {
    await initRateLimiter(redisClient);
  } else {
    logger.info("Redis offline — login and other auth routes stay rate limited in memory");
  }

  const app = createApp();
  const httpServer = http.createServer(app);
  
  initSocket(httpServer);
  
  // Initialize scheduled jobs
  import("./cron/subscriptionReminders.js").then(({ initSubscriptionCron }) => {
    initSubscriptionCron();
  }).catch(err => logger.error("Failed to load subscription cron module", err));

  import("./cron/blogImageCleanup.js").then(({ initBlogCleanupCron }) => {
    initBlogCleanupCron();
  }).catch(err => logger.error("Failed to load blog cleanup cron module", err));

  httpServer.listen(env.PORT, () => {
    logger.info(`API running on port ${env.PORT}`);
  });
}

start().catch((error) => {
  logger.error("Failed to start server", error);
  process.exit(1);
});
