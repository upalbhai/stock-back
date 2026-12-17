import mongoose, { Schema } from "mongoose";

const dealerTransactionSchema = new Schema(
  {
    businessId: { type: Schema.Types.ObjectId, ref: "Business", required: true },
    outletId: { type: Schema.Types.ObjectId, ref: "Outlet" },
    dealerId: { type: Schema.Types.ObjectId, ref: "Dealer", required: true },
    purchaseOrderId: { type: Schema.Types.ObjectId, ref: "PurchaseOrder" },
    type: {
      type: String,
      enum: ["purchase", "payment", "debit_note", "opening_balance", "reversal"],
      required: true
    },
    credit: { type: Number, default: 0, min: 0 }, // Increases outstandingPayable
    debit: { type: Number, default: 0, min: 0 },  // Decreases outstandingPayable
    balanceAfter: { type: Number, required: true, min: 0 },
    paymentMethod: {
      type: String,
      enum: ["cash", "upi", "bank_transfer", "cheque", "card", "other"]
    },
    referenceNumber: { type: String, trim: true },
    note: { type: String, trim: true },
    status: {
      type: String,
      enum: ["active", "voided"],
      default: "active"
    },
    voidedAt: { type: Date },
    voidedBy: { type: Schema.Types.ObjectId, ref: "User" },
    voidReason: { type: String },
    createdBy: { type: Schema.Types.ObjectId, ref: "User" }
  },
  { timestamps: true }
);

dealerTransactionSchema.index({ businessId: 1, dealerId: 1, createdAt: -1 });
dealerTransactionSchema.index({ businessId: 1, purchaseOrderId: 1 });

const DealerTransaction =
  mongoose.models.DealerTransaction ||
  mongoose.model("DealerTransaction", dealerTransactionSchema);
export { DealerTransaction };
