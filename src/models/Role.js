import mongoose, { Schema } from "mongoose";
const MODULES = [
  "billing",
  "inventory",
  "reports",
  "expenses",
  "users",
  "outlets",
  "roles",
  "dashboard",
  "settings",
  "transactions",
  "analytics",
  "stock_transfers",
  "audit_logs",
  "categories",
  "products",
  "units",
  "customers",
  "invoices",
  "notifications",
  "blogs",
  "businesses",
  "subscriptions",
  "plans",
  "payments",
  "agents",
  "dealers",
  "purchase_orders"
];
const ACTIONS = [
  "create",
  "read",
  "read_all",
  "update",
  "delete",
  "refund",
  "print",
  "export",
  "approve",
  "void",
  "collect",
  "publish",
  "unpublish",
  "receive"
];
const ADMIN_MODULES = [
  "dashboard",
  "businesses",
  "outlets",
  "subscriptions",
  "plans",
  "payments",
  "agents",
  "blogs",
  "audit_logs",
  "settings",
  "users"
];

const permissionSchema = new Schema(
  {
    module: { type: String, required: true, enum: MODULES },
    actions: { type: [String], enum: ACTIONS, default: [] }
  },
  { _id: false }
);
const roleSchema = new Schema(
  {
    businessId: { type: Schema.Types.ObjectId, ref: "Business", required: false },
    roleType: {
      type: String,
      enum: ["tenant", "platform"],
      default: "tenant"
    },
    name: { type: String, required: true, trim: true },
    description: { type: String },
    permissions: { type: [permissionSchema], default: [] },
    outletScope: {
      type: String,
      enum: ["all", "restricted"],
      default: "all"
    },
    outletIds: {
      type: [Schema.Types.ObjectId],
      ref: "Outlet",
      default: []
    },
    isSystem: { type: Boolean, default: false }
    // system roles cannot be deleted
  },
  { timestamps: true }
);
roleSchema.index({ businessId: 1, roleType: 1 });
const Role = mongoose.models.Role || mongoose.model("Role", roleSchema);
export {
  ACTIONS,
  MODULES,
  ADMIN_MODULES,
  Role,
  permissionSchema
};
