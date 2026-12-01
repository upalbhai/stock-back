import os from "os";
import fs from "fs/promises";
import path from "path";
import { fileURLToPath } from "url";
import mongoose from "mongoose";
import { redisClient, isRedisReady } from "../../config/redis.js";
import { AuditLog } from "../../models/AuditLog.js";
import { Session } from "../../models/Session.js";
import { EmailOtp } from "../../models/EmailOtp.js";
import { Notification } from "../../models/Notification.js";
import { ManualPayment } from "../../models/ManualPayment.js";
import { BlogPost } from "../../models/BlogPost.js";
import { invalidateConfigCache } from "../configService.js";
import { clearMaintenanceCache } from "../../middlewares/auth.js";
import { invalidateAiCaches } from "../ai/index.js";
import { getScopedDockerInfo, cleanupScopedDockerResources } from "./dockerClient.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const UPLOADS_ROOT = path.join(__dirname, "../../../uploads");

const UPLOAD_SUBDIRS = [
  { key: "blog", label: "Blog Images", dir: path.join(UPLOADS_ROOT, "blog") },
  { key: "payments", label: "Payment Proofs", dir: path.join(UPLOADS_ROOT, "payments") },
  { key: "manualPayments", label: "Manual Transfers", dir: path.join(UPLOADS_ROOT, "manual-payments") }
];

function measureEventLoopLagMs() {
  return new Promise((resolve) => {
    const start = process.hrtime.bigint();
    setImmediate(() => {
      const diffNs = Number(process.hrtime.bigint() - start);
      resolve(Math.round((diffNs / 1e6) * 100) / 100);
    });
  });
}

async function getDiskStats(targetPath) {
  try {
    const stat = await fs.statfs(targetPath);
    const totalBytes = Number(stat.bsize) * Number(stat.blocks);
    const freeBytes = Number(stat.bsize) * Number(stat.bavail);
    const usedBytes = Math.max(0, totalBytes - freeBytes);
    const usedPercent = totalBytes > 0 ? Math.round((usedBytes / totalBytes) * 1000) / 10 : 0;
    return { totalBytes, freeBytes, usedBytes, usedPercent };
  } catch {
    return { totalBytes: 0, freeBytes: 0, usedBytes: 0, usedPercent: 0 };
  }
}

async function listDirFiles(dirPath) {
  try {
    const entries = await fs.readdir(dirPath, { withFileTypes: true });
    const files = [];
    for (const entry of entries) {
      if (!entry.isFile() || entry.name.startsWith(".")) continue;
      const fullPath = path.join(dirPath, entry.name);
      const st = await fs.stat(fullPath).catch(() => null);
      if (st) {
        files.push({ name: entry.name, fullPath, size: st.size, mtimeMs: st.mtimeMs });
      }
    }
    return files;
  } catch {
    return [];
  }
}

async function inspectUploadsStorage() {
  const [blogs, payments, blogFiles, paymentFiles, manualPaymentFiles] = await Promise.all([
    BlogPost.find().select("coverImage ogImage content").lean(),
    ManualPayment.find({ screenshotPath: { $exists: true, $ne: "" } }).select("screenshotPath").lean(),
    listDirFiles(UPLOAD_SUBDIRS[0].dir),
    listDirFiles(UPLOAD_SUBDIRS[1].dir),
    listDirFiles(UPLOAD_SUBDIRS[2].dir)
  ]);

  const referencedPayments = new Set(
    payments.map((p) => path.basename(String(p.screenshotPath || ""))).filter(Boolean)
  );

  const blogCorpus = blogs
    .map((b) => `${b.coverImage || ""} ${b.ogImage || ""} ${b.content || ""}`)
    .join(" ");

  // Grace window of 10 minutes prevents deleting in-progress uploads not yet saved to a document
  const graceCutoff = Date.now() - 10 * 60 * 1000;

  const orphanPaths = [];
  const annotate = (files, isOrphanFn) => {
    let totalBytes = 0;
    let orphanCount = 0;
    let orphanBytes = 0;
    for (const f of files) {
      totalBytes += f.size;
      if (f.mtimeMs < graceCutoff && isOrphanFn(f)) {
        orphanCount += 1;
        orphanBytes += f.size;
        orphanPaths.push(f.fullPath);
      }
    }
    return { fileCount: files.length, totalBytes, orphanCount, orphanBytes };
  };

  const folders = [
    {
      key: "blog",
      label: "Blog Media",
      ...annotate(blogFiles, (f) => !blogCorpus.includes(f.name))
    },
    {
      key: "payments",
      label: "Payment Proofs",
      ...annotate(paymentFiles, (f) => !referencedPayments.has(f.name))
    },
    {
      key: "manualPayments",
      label: "Manual Transfers",
      ...annotate(manualPaymentFiles, (f) => !referencedPayments.has(f.name))
    }
  ];

  const totalBytes = folders.reduce((s, d) => s + d.totalBytes, 0);
  const totalFiles = folders.reduce((s, d) => s + d.fileCount, 0);
  const orphanCount = folders.reduce((s, d) => s + d.orphanCount, 0);
  const orphanBytes = folders.reduce((s, d) => s + d.orphanBytes, 0);

  return { folders, totalBytes, totalFiles, orphanCount, orphanBytes, orphanPaths };
}

function parseRedisInfo(raw) {
  const map = {};
  for (const line of String(raw || "").split(/\r?\n/)) {
    if (!line || line.startsWith("#") || !line.includes(":")) continue;
    const idx = line.indexOf(":");
    map[line.slice(0, idx)] = line.slice(idx + 1).trim();
  }
  return map;
}

async function countRedisKeysByPrefix(prefix, maxScan = 5000) {
  if (!isRedisReady()) return 0;
  let count = 0;
  for await (const key of redisClient.scanIterator({ MATCH: `${prefix}*`, COUNT: 200 })) {
    count += Array.isArray(key) ? key.length : 1;
    if (count >= maxScan) break;
  }
  return count;
}

async function inspectRedisHealth() {
  if (!isRedisReady()) {
    return {
      connected: false,
      usedMemoryBytes: 0,
      usedMemoryHuman: "0 B",
      maxMemoryBytes: 0,
      connectedClients: 0,
      routeCacheKeys: 0,
      rateLimitKeys: 0
    };
  }

  try {
    const [infoRaw, routeCacheKeys, rateLimitKeys] = await Promise.all([
      redisClient.info("memory"),
      countRedisKeysByPrefix("cache:"),
      countRedisKeysByPrefix("rate:")
    ]);
    const statsRaw = await redisClient.info("clients");
    const mem = parseRedisInfo(infoRaw);
    const cli = parseRedisInfo(statsRaw);

    return {
      connected: true,
      usedMemoryBytes: Number(mem.used_memory || 0),
      usedMemoryHuman: mem.used_memory_human || "0B",
      maxMemoryBytes: Number(mem.maxmemory || 0),
      connectedClients: Number(cli.connected_clients || 0),
      routeCacheKeys,
      rateLimitKeys
    };
  } catch {
    return {
      connected: false,
      usedMemoryBytes: 0,
      usedMemoryHuman: "0 B",
      maxMemoryBytes: 0,
      connectedClients: 0,
      routeCacheKeys: 0,
      rateLimitKeys: 0
    };
  }
}

async function inspectDatabaseHealth() {
  const db = mongoose.connection?.db;
  if (!db) {
    return {
      connected: false,
      dataSize: 0,
      storageSize: 0,
      indexSize: 0,
      objects: 0,
      collections: 0,
      topCollections: [],
      reclaimable: {
        expiredSessions: 0,
        staleOtps: 0,
        oldReadNotifications: 0,
        oldAuditLogs: 0
      }
    };
  }

  const now = new Date();
  const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
  const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
  const ninetyDaysAgo = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000);

  const [
    dbStats,
    collectionInfos,
    expiredSessions,
    staleOtps,
    oldReadNotifications,
    oldAuditLogs
  ] = await Promise.all([
    db.stats(),
    db.listCollections({}, { nameOnly: true }).toArray(),
    Session.countDocuments({
      $or: [
        { expiresAt: { $lt: now } },
        { isRevoked: true, updatedAt: { $lt: sevenDaysAgo } }
      ]
    }),
    EmailOtp.countDocuments({
      $or: [{ used: true }, { expiresAt: { $lt: now } }]
    }),
    Notification.countDocuments({
      isRead: true,
      createdAt: { $lt: thirtyDaysAgo }
    }),
    AuditLog.countDocuments({ createdAt: { $lt: ninetyDaysAgo } })
  ]);

  const collStats = await Promise.all(
    collectionInfos.map(async (c) => {
      try {
        const count = await db.collection(c.name).estimatedDocumentCount();
        return { name: c.name, count };
      } catch {
        return { name: c.name, count: 0 };
      }
    })
  );

  const topCollections = collStats
    .sort((a, b) => b.count - a.count)
    .slice(0, 8);

  return {
    connected: true,
    dataSize: Number(dbStats.dataSize || 0),
    storageSize: Number(dbStats.storageSize || 0),
    indexSize: Number(dbStats.indexSize || 0),
    objects: Number(dbStats.objects || 0),
    collections: Number(dbStats.collections || collectionInfos.length),
    topCollections,
    reclaimable: {
      expiredSessions,
      staleOtps,
      oldReadNotifications,
      oldAuditLogs
    }
  };
}

export async function getServerDiagnostics() {
  const [eventLoopLagMs, disk, uploads, redis, database, docker] = await Promise.all([
    measureEventLoopLagMs(),
    getDiskStats("/"),
    inspectUploadsStorage(),
    inspectRedisHealth(),
    inspectDatabaseHealth(),
    getScopedDockerInfo()
  ]);

  const cpus = os.cpus() || [];
  const totalMem = os.totalmem();
  const freeMem = os.freemem();
  const usedMem = Math.max(0, totalMem - freeMem);
  const loadAvg = os.loadavg();
  const procMem = process.memoryUsage();

  return {
    project: {
      name: "Mini Hisab (stock-inventory)",
      isolationGuarantee: "All actions strictly target stock-inventory / stock-* resources only. Sibling projects (denshe, account management) are never modified."
    },
    system: {
      hostname: os.hostname(),
      platform: `${os.platform()} (${os.arch()})`,
      nodeVersion: process.version,
      cpuCount: cpus.length,
      cpuModel: cpus[0]?.model || "Unknown",
      loadAvg: {
        oneMin: Math.round((loadAvg[0] || 0) * 100) / 100,
        fiveMin: Math.round((loadAvg[1] || 0) * 100) / 100,
        fifteenMin: Math.round((loadAvg[2] || 0) * 100) / 100
      },
      memory: {
        totalBytes: totalMem,
        freeBytes: freeMem,
        usedBytes: usedMem,
        usedPercent: totalMem > 0 ? Math.round((usedMem / totalMem) * 1000) / 10 : 0
      },
      process: {
        pid: process.pid,
        uptimeSeconds: Math.floor(process.uptime()),
        osUptimeSeconds: Math.floor(os.uptime()),
        rssBytes: procMem.rss,
        heapUsedBytes: procMem.heapUsed,
        heapTotalBytes: procMem.heapTotal,
        externalBytes: procMem.external,
        eventLoopLagMs
      }
    },
    disk,
    uploads: {
      folders: uploads.folders,
      totalBytes: uploads.totalBytes,
      totalFiles: uploads.totalFiles,
      orphanCount: uploads.orphanCount,
      orphanBytes: uploads.orphanBytes
    },
    redis,
    database,
    docker,
    timestamp: new Date().toISOString()
  };
}

async function clearRedisRouteCache() {
  if (!isRedisReady()) {
    return { deletedKeys: 0, note: "Redis is not connected" };
  }
  let deletedKeys = 0;
  let batch = [];
  for await (const entry of redisClient.scanIterator({ MATCH: "cache:*", COUNT: 200 })) {
    const keys = Array.isArray(entry) ? entry : [entry];
    for (const k of keys) {
      batch.push(k);
      if (batch.length >= 200) {
        await redisClient.del(batch);
        deletedKeys += batch.length;
        batch = [];
      }
    }
  }
  if (batch.length > 0) {
    await redisClient.del(batch);
    deletedKeys += batch.length;
  }
  return { deletedKeys };
}

export async function runServerCleanup(action, { actorId, ip } = {}) {
  let result = {};
  let summary = "";

  switch (action) {
    case "clear_redis_cache": {
      result = await clearRedisRouteCache();
      summary = `Cleared ${result.deletedKeys} Mini Hisab route cache keys from Redis`;
      break;
    }

    case "clear_app_caches": {
      invalidateConfigCache();
      clearMaintenanceCache();
      invalidateAiCaches();
      if (typeof global.gc === "function") {
        global.gc();
      }
      result = { cleared: ["configCache", "maintenanceCache", "hisabAiAndRagCaches"], gcTriggered: typeof global.gc === "function" };
      summary = "Cleared Node.js application and Hisab AI caches";
      break;
    }

    case "purge_expired_auth": {
      const now = new Date();
      const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
      const [sessRes, otpRes] = await Promise.all([
        Session.deleteMany({
          $or: [
            { expiresAt: { $lt: now } },
            { isRevoked: true, updatedAt: { $lt: sevenDaysAgo } }
          ]
        }),
        EmailOtp.deleteMany({
          $or: [{ used: true }, { expiresAt: { $lt: now } }]
        })
      ]);
      result = {
        deletedSessions: sessRes.deletedCount || 0,
        deletedOtps: otpRes.deletedCount || 0
      };
      summary = `Purged ${result.deletedSessions} expired sessions and ${result.deletedOtps} stale OTPs`;
      break;
    }

    case "purge_old_notifications": {
      const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
      const delRes = await Notification.deleteMany({
        isRead: true,
        createdAt: { $lt: thirtyDaysAgo }
      });
      result = { deletedNotifications: delRes.deletedCount || 0 };
      summary = `Purged ${result.deletedNotifications} read notifications older than 30 days`;
      break;
    }

    case "purge_old_audit_logs": {
      const ninetyDaysAgo = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000);
      const delRes = await AuditLog.deleteMany({ createdAt: { $lt: ninetyDaysAgo } });
      result = { deletedAuditLogs: delRes.deletedCount || 0 };
      summary = `Purged ${result.deletedAuditLogs} audit logs older than 90 days`;
      break;
    }

    case "cleanup_orphan_uploads": {
      const uploads = await inspectUploadsStorage();
      let deletedFiles = 0;
      let freedBytes = 0;
      for (const filePath of uploads.orphanPaths) {
        try {
          const st = await fs.stat(filePath);
          await fs.unlink(filePath);
          deletedFiles += 1;
          freedBytes += st.size;
        } catch {
          // ignore already-removed files
        }
      }
      result = { deletedFiles, freedBytes };
      summary = `Removed ${deletedFiles} orphaned upload files`;
      break;
    }

    case "cleanup_docker_unused": {
      result = await cleanupScopedDockerResources();
      summary = `Removed ${result.removedContainers} stopped stock-inventory containers and ${result.removedImagesCount} dangling images`;
      break;
    }

    case "optimize_all_safe": {
      const [redisRes, authRes, notifRes, orphanRes] = await Promise.all([
        clearRedisRouteCache(),
        (async () => {
          const now = new Date();
          const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
          const [s, o] = await Promise.all([
            Session.deleteMany({
              $or: [
                { expiresAt: { $lt: now } },
                { isRevoked: true, updatedAt: { $lt: sevenDaysAgo } }
              ]
            }),
            EmailOtp.deleteMany({
              $or: [{ used: true }, { expiresAt: { $lt: now } }]
            })
          ]);
          return { deletedSessions: s.deletedCount || 0, deletedOtps: o.deletedCount || 0 };
        })(),
        (async () => {
          const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
          const n = await Notification.deleteMany({ isRead: true, createdAt: { $lt: thirtyDaysAgo } });
          return { deletedNotifications: n.deletedCount || 0 };
        })(),
        (async () => {
          const uploads = await inspectUploadsStorage();
          let deletedFiles = 0;
          let freedBytes = 0;
          for (const filePath of uploads.orphanPaths) {
            try {
              const st = await fs.stat(filePath);
              await fs.unlink(filePath);
              deletedFiles += 1;
              freedBytes += st.size;
            } catch {
              // ignore
            }
          }
          return { deletedFiles, freedBytes };
        })()
      ]);

      invalidateConfigCache();
      clearMaintenanceCache();
      invalidateAiCaches();

      result = {
        redis: redisRes,
        auth: authRes,
        notifications: notifRes,
        uploads: orphanRes,
        appCachesCleared: true
      };
      summary = `Safe optimization completed: ${redisRes.deletedKeys} cache keys, ${authRes.deletedSessions + authRes.deletedOtps} stale auth docs, ${notifRes.deletedNotifications} old notifications, ${orphanRes.deletedFiles} orphan files`;
      break;
    }

    default: {
      const err = new Error("Unsupported cleanup action");
      err.statusCode = 400;
      throw err;
    }
  }

  await AuditLog.create({
    actorId,
    module: "admin",
    action: `server_cleanup:${action}`,
    message: summary,
    ip
  }).catch(() => {});

  return { action, summary, result };
}
