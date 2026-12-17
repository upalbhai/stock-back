import mongoose, { Schema } from "mongoose";

const purchaseOrderItemSchema = new Schema(
  {
    productId: { type: Schema.Types.ObjectId, ref: "Product", required: true },
    name: { type: String, required: true, trim: true },
    sku: { type: String, trim: true },
    hsnCode: { type: String, trim: true },
    orderedQty: { type: Number, required: true, min: 1 },
    receivedQty: { type: Number, default: 0, min: 0 },
    unit: { type: String, default: "pcs" },
    packagingUnitId: { type: Schema.Types.ObjectId, ref: "Unit", default: null },
    conversionFactor: { type: Number, default: 1, min: 1 },
    baseUnit: { type: String, default: "pcs" },
    unitCost: { type: Number, required: true, min: 0 },
    taxRate: { type: Number, default: 0, min: 0 },
    taxAmount: { type: Number, default: 0, min: 0 },
    lineTotal: { type: Number, required: true, min: 0 },
    notes: { type: String, trim: true }
  },
  { _id: false }
);

const receiptItemSchema = new Schema(
  {
    productId: { type: Schema.Types.ObjectId, ref: "Product", required: true },
    name: { type: String, required: true },
    qtyReceived: { type: Number, required: true, min: 1 },
    baseQtyReceived: { type: Number, required: true, min: 1 },
    unit: { type: String, default: "pcs" },
    unitCost: { type: Number, required: true, min: 0 },
    lineAmount: { type: Number, required: true, min: 0 }
  },
  { _id: false }
);

const purchaseOrderReceiptSchema = new Schema(
  {
    receivedAt: { type: Date, default: Date.now },
    receivedBy: { type: Schema.Types.ObjectId, ref: "User" },
    dealerInvoiceNumber: { type: String, trim: true },
    note: { type: String, trim: true },
    totalAmount: { type: Number, default: 0, min: 0 },
    items: { type: [receiptItemSchema], default: [] }
  },
  { _id: false }
);

const purchaseOrderSchema = new Schema(
  {
    businessId: { type: Schema.Types.ObjectId, ref: "Business", required: true },
    outletId: { type: Schema.Types.ObjectId, ref: "Outlet", required: true },
    dealerId: { type: Schema.Types.ObjectId, ref: "Dealer", required: true },
    poNumber: { type: String, required: true },
    status: {
      type: String,
      enum: ["draft", "sent", "partially_received", "received", "cancelled"],
      default: "draft"
    },
    paymentStatus: {
      type: String,
      enum: ["unpaid", "partial", "paid"],
      default: "unpaid"
    },
    orderDate: { type: Date, default: Date.now },
    expectedDeliveryDate: { type: Date },
    sentAt: { type: Date },
    sentVia: {
      type: String,
      enum: ["email", "whatsapp", "print", "manual"]
    },
    items: { type: [purchaseOrderItemSchema], default: [] },
    subtotal: { type: Number, required: true, min: 0 },
    taxTotal: { type: Number, default: 0, min: 0 },
    discount: { type: Number, default: 0, min: 0 },
    shippingCharge: { type: Number, default: 0, min: 0 },
    total: { type: Number, required: true, min: 0 },
    receivedTotal: { type: Number, default: 0, min: 0 },
    amountPaid: { type: Number, default: 0, min: 0 },
    amountDue: { type: Number, default: 0, min: 0 },
    dealerInvoiceNumber: { type: String, trim: true },
    notes: { type: String, trim: true },
    receipts: { type: [purchaseOrderReceiptSchema], default: [] },
    createdBy: { type: Schema.Types.ObjectId, ref: "User" },
    cancelledBy: { type: Schema.Types.ObjectId, ref: "User" },
    cancelledAt: { type: Date },
    cancelReason: { type: String, trim: true }
  },
  { timestamps: true }
);

purchaseOrderSchema.index({ businessId: 1, poNumber: 1 }, { unique: true });
purchaseOrderSchema.index({ businessId: 1, outletId: 1, status: 1, createdAt: -1 });
purchaseOrderSchema.index({ businessId: 1, dealerId: 1, createdAt: -1 });

const PurchaseOrder =
  mongoose.models.PurchaseOrder || mongoose.model("PurchaseOrder", purchaseOrderSchema);
export { PurchaseOrder };
