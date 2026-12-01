import mongoose from "mongoose";

export function escapeRegex(value) {
  return String(value || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function roundNum(value) {
  const num = Number(value || 0);
  return Math.round(num * 100) / 100;
}

export function getDateRange(period) {
  const now = new Date();
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);

  if (period === "yesterday") {
    start.setDate(start.getDate() - 1);
    const end = new Date(start);
    end.setHours(23, 59, 59, 999);
    return { $gte: start, $lte: end };
  }
  if (period === "7d") {
    start.setDate(start.getDate() - 6);
    return { $gte: start, $lte: now };
  }
  if (period === "30d") {
    start.setDate(start.getDate() - 29);
    return { $gte: start, $lte: now };
  }
  if (period === "this_month") {
    start.setDate(1);
    return { $gte: start, $lte: now };
  }
  return { $gte: start, $lte: now };
}

/**
 * Builds immutable tenant + RBAC scope primitives from req.user.
 */
export function createToolScope({ businessId, outletIds = [], role, permissions = [] }) {
  const bizObjectId = new mongoose.Types.ObjectId(businessId);
  const allowedOutletObjectIds =
    Array.isArray(outletIds) && outletIds.length > 0
      ? outletIds.map((id) => new mongoose.Types.ObjectId(id))
      : null;

  const outletScope = allowedOutletObjectIds ? { outletId: { $in: allowedOutletObjectIds } } : {};

  const can = (modules, action = "read") => {
    if (role === "owner" || role === "superadmin") return true;
    const list = Array.isArray(modules) ? modules : [modules];
    return permissions.some(
      (p) => list.includes(p.module) && Array.isArray(p.actions) && p.actions.includes(action)
    );
  };

  return { bizObjectId, allowedOutletObjectIds, outletScope, can };
}
