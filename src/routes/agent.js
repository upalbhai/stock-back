import { Router } from "express";
import { requireAuth } from "../middlewares/auth.js";
import {
  registerAgent,
  getAgentStats,
  getAgentClients,
  createClient,
  updateCustomPlan,
  requestPayout,
  getPlanRequestHistory,
  getAgentWalletHistory
} from "../controllers/agentController.js";

const router = Router();

// Public route for agent registration
router.post("/register", registerAgent);

// Protected routes (require auth)
router.use(requireAuth);

// Ensure the user is an active, approved agent
router.use(async (req, res, next) => {
  try {
    if (req.user.role !== "agent") {
      return res.status(403).json({ message: "Agent access required" });
    }
    const { User } = await import("../models/User.js");
    const agent = await User.findById(req.user.userId).select("isActive status").lean();
    if (!agent || !agent.isActive || agent.status !== "active") {
      return res.status(403).json({ message: "Agent account is not active or pending approval" });
    }
    return next();
  } catch (err) {
    return next(err);
  }
});

router.get("/stats", getAgentStats);
router.get("/wallet/history", getAgentWalletHistory);
router.get("/clients", getAgentClients);
router.post("/clients", createClient);
router.put("/clients/:businessId/custom-plan", updateCustomPlan);
router.get("/clients/:businessId/plan-history", getPlanRequestHistory);
router.post("/payout-requests", requestPayout);

export default router;
