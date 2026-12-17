import { Router } from "express";
import {
  listDealers,
  createDealer,
  getDealer,
  updateDealer,
  deleteDealer,
  getDealerLedger,
  recordDealerPayment
} from "../controllers/dealerController.js";
import { requireAuth } from "../middlewares/auth.js";
import { requirePermission } from "../middlewares/permission.js";
import { requireFeature } from "../middlewares/feature.js";
import { validate } from "../middlewares/validate.js";
import { rateLimit } from "../middlewares/rateLimiter/index.js";
import {
  idParamSchema,
  dealerCreateSchema,
  dealerUpdateSchema,
  dealerPaymentSchema
} from "../validators/schemas.js";

const dealerRouter = Router();

dealerRouter.get(
  "/",
  requireAuth,
  requireFeature("purchase_orders"),
  requirePermission("dealers", "read"),
  rateLimit("dealerCrud"),
  listDealers
);

dealerRouter.post(
  "/",
  requireAuth,
  requireFeature("purchase_orders"),
  requirePermission("dealers", "create"),
  rateLimit("dealerCrud"),
  validate(dealerCreateSchema),
  createDealer
);

dealerRouter.get(
  "/:id",
  requireAuth,
  requireFeature("purchase_orders"),
  requirePermission("dealers", "read"),
  rateLimit("dealerCrud"),
  validate(idParamSchema, "params"),
  getDealer
);

dealerRouter.patch(
  "/:id",
  requireAuth,
  requireFeature("purchase_orders"),
  requirePermission("dealers", "update"),
  rateLimit("dealerCrud"),
  validate(idParamSchema, "params"),
  validate(dealerUpdateSchema),
  updateDealer
);

dealerRouter.delete(
  "/:id",
  requireAuth,
  requireFeature("purchase_orders"),
  requirePermission("dealers", "delete"),
  rateLimit("dealerCrud"),
  validate(idParamSchema, "params"),
  deleteDealer
);

dealerRouter.get(
  "/:id/ledger",
  requireAuth,
  requireFeature("purchase_orders"),
  requirePermission("dealers", "read"),
  rateLimit("dealerCrud"),
  validate(idParamSchema, "params"),
  getDealerLedger
);

dealerRouter.post(
  "/:id/payments",
  requireAuth,
  requireFeature("purchase_orders"),
  requirePermission("dealers", "collect"),
  rateLimit("dealerCrud"),
  validate(idParamSchema, "params"),
  validate(dealerPaymentSchema),
  recordDealerPayment
);

export { dealerRouter };
