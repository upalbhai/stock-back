import { Dealer } from "../models/Dealer.js";
import { DealerTransaction } from "../models/DealerTransaction.js";

function round2(n) {
  return Math.round(n * 100) / 100;
}

/**
 * Increases a dealer's outstandingPayable when goods are received or opening balance is set.
 */
export async function applyDealerPayable({
  dealerId,
  businessId,
  outletId,
  amount,
  purchaseOrderId,
  userId,
  note,
  type = "purchase",
  session
}) {
  const creditAmount = round2(amount);
  if (creditAmount <= 0) return null;

  const dealer = await Dealer.findOne({ _id: dealerId, businessId, isActive: true }).session(session);
  if (!dealer) {
    const err = new Error("Dealer not found");
    err.statusCode = 404;
    throw err;
  }

  const balanceAfter = round2((dealer.outstandingPayable || 0) + creditAmount);
  await Dealer.findByIdAndUpdate(dealerId, { outstandingPayable: balanceAfter }, { session });

  return new DealerTransaction({
    businessId,
    outletId: outletId || dealer.outletId || null,
    dealerId,
    purchaseOrderId: purchaseOrderId || undefined,
    type,
    credit: creditAmount,
    debit: 0,
    balanceAfter,
    note,
    createdBy: userId
  }).save({ session });
}

/**
 * Decreases a dealer's outstandingPayable when a payment or debit note is recorded.
 */
export async function applyDealerPayment({
  dealerId,
  businessId,
  outletId,
  amount,
  purchaseOrderId,
  paymentMethod = "cash",
  referenceNumber,
  userId,
  note,
  type = "payment",
  session
}) {
  const debitAmount = round2(amount);
  if (debitAmount <= 0) return null;

  const dealer = await Dealer.findOne({ _id: dealerId, businessId }).session(session);
  if (!dealer) {
    const err = new Error("Dealer not found");
    err.statusCode = 404;
    throw err;
  }

  const balanceAfter = round2(Math.max(0, (dealer.outstandingPayable || 0) - debitAmount));
  await Dealer.findByIdAndUpdate(dealerId, { outstandingPayable: balanceAfter }, { session });

  return new DealerTransaction({
    businessId,
    outletId: outletId || dealer.outletId || null,
    dealerId,
    purchaseOrderId: purchaseOrderId || undefined,
    type,
    credit: 0,
    debit: debitAmount,
    balanceAfter,
    paymentMethod,
    referenceNumber,
    note,
    createdBy: userId
  }).save({ session });
}
