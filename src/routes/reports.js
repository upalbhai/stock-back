import { Router } from "express";
import { getDailyReport, getOutletComparison, getRevenueTrend, getWholesaleSummary, getProfitLedger } from "../controllers/reportController.js";
import { getDashboardAnalytics } from "../controllers/dashboardAnalyticsController.js";
import { requireAuth } from "../middlewares/auth.js";
import { requirePermission } from "../middlewares/permission.js";
import { rateLimit } from "../middlewares/rateLimiter/index.js";

const reportRouter = Router();

reportRouter.get("/daily", requireAuth, requirePermission("reports", "read"), rateLimit("reports"), getDailyReport);
reportRouter.get("/summary", requireAuth, requirePermission("reports", "read"), rateLimit("reports"), getWholesaleSummary);
reportRouter.get("/profit-ledger", requireAuth, requirePermission("reports", "read"), rateLimit("reports"), getProfitLedger);
reportRouter.get("/compare", requireAuth, requirePermission("reports", "read"), rateLimit("reports"), getOutletComparison);
reportRouter.get("/trend", requireAuth, requirePermission("reports", "read"), rateLimit("reports"), getRevenueTrend);
reportRouter.get("/dashboard-analytics", requireAuth, requirePermission("analytics", "read"), rateLimit("dashboard"), getDashboardAnalytics);

export { reportRouter };
