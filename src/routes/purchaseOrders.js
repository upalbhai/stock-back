import { Router } from "express";
import {
  listPurchaseOrders,
  getReorderSuggestions,
  createPurchaseOrder,
  getPurchaseOrder,
  updatePurchaseOrder,
  markPurchaseOrderSent,
  sendPurchaseOrderByEmail,
  receivePurchaseOrder,
  recordPurchaseOrderPayment,
  cancelPurchaseOrder
} from "../controllers/purchaseOrderController.js";
import { requireAuth } from "../middlewares/auth.js";
import { requirePermission } from "../middlewares/permission.js";
import { requireFeature } from "../middlewares/feature.js";
import { validate } from "../middlewares/validate.js";
import { rateLimit } from "../middlewares/rateLimiter/index.js";
import { invalidateCache } from "../middlewares/cache.js";
import {
  idParamSchema,
  purchaseOrderCreateSchema,
  purchaseOrderUpdateSchema,
  purchaseOrderReceiveSchema,
  purchaseOrderSendEmailSchema,
  purchaseOrderMarkSentSchema,
  purchaseOrderCancelSchema,
  dealerPaymentSchema
} from "../validators/schemas.js";

const purchaseOrderRouter = Router();

purchaseOrderRouter.get(
  "/reorder-suggestions",
  requireAuth,
  requireFeature("purchase_orders"),
  requirePermission("purchase_orders", "read"),
  rateLimit("purchaseOrderCrud"),
  getReorderSuggestions
);

purchaseOrderRouter.get(
  "/",
  requireAuth,
  requireFeature("purchase_orders"),
  requirePermission("purchase_orders", "read"),
  rateLimit("purchaseOrderCrud"),
  listPurchaseOrders
);

purchaseOrderRouter.post(
  "/",
  requireAuth,
  requireFeature("purchase_orders"),
  requirePermission("purchase_orders", "create"),
  rateLimit("purchaseOrderCrud"),
  validate(purchaseOrderCreateSchema),
  createPurchaseOrder
);

purchaseOrderRouter.get(
  "/:id",
  requireAuth,
  requireFeature("purchase_orders"),
  requirePermission("purchase_orders", "read"),
  rateLimit("purchaseOrderCrud"),
  validate(idParamSchema, "params"),
  getPurchaseOrder
);

purchaseOrderRouter.patch(
  "/:id",
  requireAuth,
  requireFeature("purchase_orders"),
  requirePermission("purchase_orders", "update"),
  rateLimit("purchaseOrderCrud"),
  validate(idParamSchema, "params"),
  validate(purchaseOrderUpdateSchema),
  updatePurchaseOrder
);

purchaseOrderRouter.post(
  "/:id/mark-sent",
  requireAuth,
  requireFeature("purchase_orders"),
  requirePermission("purchase_orders", "update"),
  rateLimit("purchaseOrderCrud"),
  validate(idParamSchema, "params"),
  validate(purchaseOrderMarkSentSchema),
  markPurchaseOrderSent
);

purchaseOrderRouter.post(
  "/:id/send-email",
  requireAuth,
  requireFeature("purchase_orders"),
  requirePermission("purchase_orders", "update"),
  rateLimit("purchaseOrderCrud"),
  validate(idParamSchema, "params"),
  validate(purchaseOrderSendEmailSchema),
  sendPurchaseOrderByEmail
);

purchaseOrderRouter.post(
  "/:id/receive",
  requireAuth,
  requireFeature("purchase_orders"),
  requirePermission("purchase_orders", "receive"),
  rateLimit("purchaseOrderCrud"),
  invalidateCache("/api/products"),
  validate(idParamSchema, "params"),
  validate(purchaseOrderReceiveSchema),
  receivePurchaseOrder
);

purchaseOrderRouter.post(
  "/:id/payments",
  requireAuth,
  requireFeature("purchase_orders"),
  requirePermission("dealers", "collect"),
  rateLimit("purchaseOrderCrud"),
  validate(idParamSchema, "params"),
  validate(dealerPaymentSchema),
  recordPurchaseOrderPayment
);

purchaseOrderRouter.post(
  "/:id/cancel",
  requireAuth,
  requireFeature("purchase_orders"),
  requirePermission("purchase_orders", "void"),
  rateLimit("purchaseOrderCrud"),
  validate(idParamSchema, "params"),
  validate(purchaseOrderCancelSchema),
  cancelPurchaseOrder
);

export { purchaseOrderRouter };
