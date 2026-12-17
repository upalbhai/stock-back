import mongoose, { Schema } from "mongoose";

const GSTIN_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

const suppliedProductSchema = new Schema(
  {
    productId: { type: Schema.Types.ObjectId, ref: "Product", required: true },
    dealerSku: { type: String, trim: true },
    lastUnitCost: { type: Number, min: 0, default: 0 },
    lastOrderedAt: { type: Date }
  },
  { _id: false }
);

const dealerSchema = new Schema(
  {
    businessId: {
      type: Schema.Types.ObjectId,
      ref: "Business",
      required: true
    },
    outletId: { type: Schema.Types.ObjectId, ref: "Outlet", default: null },
    name: { type: String, required: true, trim: true },
    contactPerson: { type: String, trim: true },
    phone: { type: String, trim: true },
    whatsapp: { type: String, trim: true },
    email: { type: String, trim: true, lowercase: true },
    gstin: {
      type: String,
      trim: true,
      uppercase: true,
      validate: {
        validator: (value) => !value || GSTIN_REGEX.test(value),
        message: "Invalid GSTIN format. Enter a valid 15-character GSTIN"
      }
    },
    address: { type: String, trim: true },
    paymentTermsDays: { type: Number, default: 0, min: 0 },
    outstandingPayable: { type: Number, default: 0, min: 0 },
    notes: { type: String, trim: true },
    suppliedProducts: { type: [suppliedProductSchema], default: [] },
    isActive: { type: Boolean, default: true },
    createdBy: { type: Schema.Types.ObjectId, ref: "User" }
  },
  { timestamps: true }
);

dealerSchema.index({ businessId: 1, isActive: 1 });
dealerSchema.index({ businessId: 1, name: 1 });
dealerSchema.index({ businessId: 1, phone: 1 });

const Dealer = mongoose.models.Dealer || mongoose.model("Dealer", dealerSchema);
export { Dealer };
