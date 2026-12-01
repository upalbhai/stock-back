import { Router } from "express";
import {
  adminListBusinesses,
  adminToggleBusiness,
  adminUpdatePlan,
  adminApproveBusiness,
  adminSetBusinessStatus,
  getPendingPlanRequests,
  approvePlanRequest,
  rejectPlanRequest,
  getAdminPlanRequestHistory
} from "../controllers/admin/businessController.js";
import {
  adminApproveOutlet,
  adminSetOutletStatus,
  adminListOutlets
} from "../controllers/admin/outletController.js";
import {
  adminImpersonate,
  adminStopImpersonation
} from "../controllers/admin/impersonationController.js";
import {
  adminPlatformStats
} from "../controllers/admin/statsController.js";
import {
  adminListSubscriptions,
  adminCreateManualSubscription,
  adminCancelSubscription,
  adminPreviewSubscriptionEmail,
  adminSendSubscriptionEmail
} from "../controllers/admin/subscriptionController.js";
import {
  createSystemAdmin,
  getOtpLogs,
  adminChangeUserPassword
} from "../controllers/admin/adminUserController.js";
import {
  listAdminRoles,
  createAdminRole,
  updateAdminRole,
  deleteAdminRole
} from "../controllers/admin/adminRoleController.js";
import {
  adminPurgeUserData
} from "../controllers/admin/adminPurgeController.js";
import {
  getSettings,
  updateSettings,
  testEmailDispatch
} from "../controllers/admin/settingsController.js";
import {
  getAgents,
  approveAgent,
  createAgent,
  getPayoutRequests,
  processPayoutRequest,
  getAgentPerformanceStats
} from "../controllers/admin/adminAgentController.js";
import {
  verifyManualPayment,
  getManualPayments,
  resendManualPaymentInvoice,
  rejectManualPayment,
  getManualPaymentProof
} from "../controllers/manualPaymentController.js";
import { requireAuth, requireSuperAdmin } from "../middlewares/auth.js";
import { validate } from "../middlewares/validate.js";
import { rateLimit } from "../middlewares/rateLimiter/index.js";
import { adminImpersonateSchema, adminPlanSchema, adminStatusSchema, idParamSchema, blogCreateSchema, blogUpdateSchema, changePasswordSchema, serverCleanupSchema } from "../validators/schemas.js";
import { getServerStatus, triggerServerCleanup } from "../controllers/admin/serverController.js";
import { requireBlogPermission } from "../middlewares/blogPermission.js";
import {
  getAdminBlogs,
  getAdminBlogById,
  createBlog,
  updateBlog,
  publishBlog,
  unpublishBlog,
  deleteBlog,
  uploadBlogImage
} from "../controllers/admin/blogController.js";
import { blogImageUpload } from "../middlewares/upload.js";

const adminRouter = Router();

// Allow either superadmins or active impersonators to end impersonation
adminRouter.delete(
  "/impersonate",
  requireAuth,
  (req, res, next) => {
    if (req.user?.role !== "superadmin" && !req.user?.impersonating) {
      return res.status(403).json({ message: "Super admin access or impersonation session required" });
    }
    next();
  },
  rateLimit("admin"),
  adminStopImpersonation
);

// Scoped blog management routes (must run before requireSuperAdmin so sub-admins with blogs permission can access them)
adminRouter.get("/blogs", requireAuth, rateLimit("admin"), requireBlogPermission("read"), getAdminBlogs);
adminRouter.post("/blogs", requireAuth, rateLimit("admin"), requireBlogPermission("create"), blogImageUpload.single("image"), validate(blogCreateSchema), createBlog);
// IMPORTANT: /blogs/upload must be before /blogs/:id to avoid route collision
adminRouter.post("/blogs/upload", requireAuth, rateLimit("admin"), requireBlogPermission(["create", "update"]), blogImageUpload.single("image"), uploadBlogImage);
// Gap #6: Single-post endpoint — registered before /:id sub-routes
adminRouter.get("/blogs/:id", requireAuth, rateLimit("admin"), requireBlogPermission("read"), validate(idParamSchema, "params"), getAdminBlogById);
adminRouter.patch("/blogs/:id", requireAuth, rateLimit("admin"), requireBlogPermission("update"), blogImageUpload.single("image"), validate(idParamSchema, "params"), validate(blogUpdateSchema), updateBlog);
adminRouter.post("/blogs/:id/publish", requireAuth, rateLimit("admin"), requireBlogPermission("publish"), validate(idParamSchema, "params"), publishBlog);
adminRouter.post("/blogs/:id/unpublish", requireAuth, rateLimit("admin"), requireBlogPermission("publish"), validate(idParamSchema, "params"), unpublishBlog);
adminRouter.delete("/blogs/:id", requireAuth, rateLimit("admin"), requireBlogPermission("delete"), validate(idParamSchema, "params"), deleteBlog);

adminRouter.use(requireSuperAdmin);
adminRouter.get("/stats", rateLimit("admin"), adminPlatformStats);
adminRouter.get("/businesses", rateLimit("admin"), adminListBusinesses);
adminRouter.get("/outlets", rateLimit("admin"), adminListOutlets);
adminRouter.patch("/businesses/:id/toggle", rateLimit("admin"), validate(idParamSchema, "params"), adminToggleBusiness);

adminRouter.patch("/businesses/:id/approve", rateLimit("admin"), validate(idParamSchema, "params"), adminApproveBusiness);
adminRouter.patch("/businesses/:id/status", rateLimit("admin"), validate(adminStatusSchema), adminSetBusinessStatus);
adminRouter.patch("/businesses/:id/plan", rateLimit("admin"), validate(adminPlanSchema), adminUpdatePlan);

// Plan Change Requests
adminRouter.get("/businesses/pending-plans", rateLimit("admin"), getPendingPlanRequests);
adminRouter.post("/businesses/:id/approve-plan", rateLimit("admin"), validate(idParamSchema, "params"), approvePlanRequest);
adminRouter.post("/businesses/:id/reject-plan", rateLimit("admin"), validate(idParamSchema, "params"), rejectPlanRequest);
adminRouter.get("/businesses/:id/plan-history", rateLimit("admin"), validate(idParamSchema, "params"), getAdminPlanRequestHistory);

adminRouter.patch("/outlets/:id/approve", rateLimit("admin"), validate(idParamSchema, "params"), adminApproveOutlet);
adminRouter.patch("/outlets/:id/status", rateLimit("admin"), validate(adminStatusSchema), adminSetOutletStatus);
adminRouter.post("/impersonate", rateLimit("admin"), validate(adminImpersonateSchema), adminImpersonate);

// Manual subscription routes
adminRouter.get("/subscriptions", rateLimit("admin"), adminListSubscriptions);
adminRouter.post("/subscriptions/manual", rateLimit("admin"), adminCreateManualSubscription);
adminRouter.post("/subscriptions/cancel", rateLimit("admin"), adminCancelSubscription);
adminRouter.get("/businesses/:id/preview-email", rateLimit("admin"), validate(idParamSchema, "params"), adminPreviewSubscriptionEmail);
adminRouter.post("/businesses/:id/send-email", rateLimit("admin"), validate(idParamSchema, "params"), adminSendSubscriptionEmail);

adminRouter.get("/payments/manual", rateLimit("admin"), getManualPayments);
adminRouter.get("/payments/manual/:paymentId/proof", rateLimit("admin"), getManualPaymentProof);
adminRouter.put("/payments/manual/:paymentId/verify", rateLimit("admin"), verifyManualPayment);
adminRouter.put("/payments/manual/:paymentId/reject", rateLimit("admin"), rejectManualPayment);
adminRouter.post("/payments/manual/:paymentId/resend-invoice", rateLimit("admin"), resendManualPaymentInvoice);

// System Admin User Management & Test Data Purge
adminRouter.post("/system-users", rateLimit("admin"), createSystemAdmin);
adminRouter.post("/users/:id/change-password", rateLimit("admin"), validate(idParamSchema, "params"), validate(changePasswordSchema), adminChangeUserPassword);
adminRouter.delete("/users/:userId/purge", rateLimit("admin"), adminPurgeUserData);
adminRouter.get("/otp-logs", rateLimit("admin"), getOtpLogs);

// Platform Admin Roles & RBAC
adminRouter.get("/roles", rateLimit("admin"), listAdminRoles);
adminRouter.post("/roles", rateLimit("admin"), createAdminRole);
adminRouter.patch("/roles/:id", rateLimit("admin"), validate(idParamSchema, "params"), updateAdminRole);
adminRouter.delete("/roles/:id", rateLimit("admin"), validate(idParamSchema, "params"), deleteAdminRole);

// Global Platform Settings
adminRouter.get("/settings", rateLimit("admin"), getSettings);
adminRouter.put("/settings", rateLimit("admin"), updateSettings);
adminRouter.post("/settings/test-email", rateLimit("admin"), testEmailDispatch);

// Agents Management
adminRouter.get("/agents", rateLimit("admin"), getAgents);
adminRouter.get("/agents/performance", rateLimit("admin"), getAgentPerformanceStats);
adminRouter.post("/agents", rateLimit("admin"), createAgent);
adminRouter.put("/agents/:agentId/approve", rateLimit("admin"), approveAgent);

// Agent Payout Requests
adminRouter.get("/payout-requests", rateLimit("admin"), getPayoutRequests);
adminRouter.post("/payout-requests/:id/process", rateLimit("admin"), processPayoutRequest);

// Server Diagnostics & Project-Scoped Cleanup (Full Superadmin only)
adminRouter.get("/server/status", rateLimit("admin"), getServerStatus);
adminRouter.post("/server/cleanup", rateLimit("admin"), validate(serverCleanupSchema), triggerServerCleanup);

export { adminRouter };
