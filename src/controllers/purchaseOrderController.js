import mongoose from "mongoose";
import { successResponse } from "../utils/successResponse.js";
import { errorResponse } from "../utils/errorResponse.js";
import { PurchaseOrder } from "../models/PurchaseOrder.js";
import { Dealer } from "../models/Dealer.js";
import { Product } from "../models/Product.js";
import { Inventory } from "../models/Inventory.js";
import { StockEntry } from "../models/StockEntry.js";
import { Business } from "../models/Business.js";
import { Outlet } from "../models/Outlet.js";
import { AuditLog } from "../models/AuditLog.js";
import { getNextPoNumber } from "../utils/poNumber.js";
import { applyDealerPayable, applyDealerPayment } from "../utils/dealerLedger.js";
import { resolveUnitCost, resolveUnitSellPrice } from "../utils/stockCostUtils.js";
import { withTransaction } from "../utils/transaction.js";
import { clearProfitLedgerCache } from "./reportController.js";
import { sendPurchaseOrderEmail } from "../utils/mailer.js";
import { notifyBusiness } from "../utils/notificationService.js";

function round2(n) {
  return Math.round(n * 100) / 100;
}

async function buildPoItemsAndTotals({ businessId, rawItems, discount = 0, shippingCharge = 0, session = null }) {
  const productIds = rawItems.map((i) => i.productId);
  const products = await Product.find({ _id: { $in: productIds }, businessId }).session(session).lean();
  const productMap = new Map(products.map((p) => [p._id.toString(), p]));

  let subtotal = 0;
  let taxTotal = 0;
  const items = [];

  for (const raw of rawItems) {
    const product = productMap.get(String(raw.productId));
    if (!product) {
      const err = new Error(`Product not found: ${raw.productId}`);
      err.statusCode = 404;
      throw err;
    }

    let conversionFactor = Number(raw.conversionFactor || 1);
    let unit = raw.unit || product.unit || "pcs";
    const baseUnit = raw.baseUnit || product.unit || "pcs";
    const packagingUnitId = raw.packagingUnitId || null;

    if (packagingUnitId && product.packagingUnits?.length) {
      const pkg = product.packagingUnits.find(
        (p) => (p.unitId?.toString?.() || String(p.unitId)) === String(packagingUnitId)
      );
      if (pkg) {
        conversionFactor = pkg.qtyPerUnit || conversionFactor;
      }
    }

    const orderedQty = Number(raw.orderedQty);
    const unitCost = round2(Number(raw.unitCost));
    const taxRate = Number(raw.taxRate || 0);
    const baseAmount = round2(orderedQty * unitCost);
    const taxAmount = round2((baseAmount * taxRate) / 100);
    const lineTotal = round2(baseAmount + taxAmount);

    subtotal = round2(subtotal + baseAmount);
    taxTotal = round2(taxTotal + taxAmount);

    items.push({
      productId: product._id,
      name: product.name,
      sku: product.sku || undefined,
      hsnCode: product.hsnCode || undefined,
      orderedQty,
      receivedQty: 0,
      unit,
      packagingUnitId,
      conversionFactor,
      baseUnit,
      unitCost,
      taxRate,
      taxAmount,
      lineTotal,
      notes: raw.notes
    });
  }

  const total = round2(Math.max(0, subtotal + taxTotal + Number(shippingCharge || 0) - Number(discount || 0)));
  return { items, subtotal, taxTotal, total };
}

async function listPurchaseOrders(req, res, next) {
  try {
    const { businessId } = req.user;
    const { outletId, dealerId, status, paymentStatus, search, from, to, page = 1, limit = 25 } = req.query;

    const query = { businessId: new mongoose.Types.ObjectId(businessId) };
    if (outletId) query.outletId = new mongoose.Types.ObjectId(outletId);
    if (dealerId) query.dealerId = new mongoose.Types.ObjectId(dealerId);
    if (status && status !== "all") query.status = status;
    if (paymentStatus && paymentStatus !== "all") query.paymentStatus = paymentStatus;

    if (from || to) {
      query.createdAt = {};
      if (from) {
        const s = new Date(from);
        s.setHours(0, 0, 0, 0);
        query.createdAt.$gte = s;
      }
      if (to) {
        const e = new Date(to);
        e.setHours(23, 59, 59, 999);
        query.createdAt.$lte = e;
      }
    }

    if (search) {
      const term = String(search).trim();
      const matchingDealers = await Dealer.find({
        businessId,
        name: { $regex: term, $options: "i" }
      }).select("_id").lean();
      const dealerIds = matchingDealers.map((d) => d._id);
      query.$or = [
        { poNumber: { $regex: term, $options: "i" } },
        { dealerInvoiceNumber: { $regex: term, $options: "i" } },
        ...(dealerIds.length ? [{ dealerId: { $in: dealerIds } }] : [])
      ];
    }

    const skip = (Number(page) - 1) * Number(limit);
    const [purchaseOrders, total, summaryAgg] = await Promise.all([
      PurchaseOrder.find(query)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(Number(limit))
        .populate("dealerId", "name phone email whatsapp")
        .populate("outletId", "name")
        .populate("createdBy", "name")
        .lean(),
      PurchaseOrder.countDocuments(query),
      PurchaseOrder.aggregate([
        { $match: { businessId: new mongoose.Types.ObjectId(businessId), ...(outletId ? { outletId: new mongoose.Types.ObjectId(outletId) } : {}) } },
        {
          $group: {
            _id: null,
            totalOrders: { $sum: 1 },
            openOrders: { $sum: { $cond: [{ $in: ["$status", ["draft", "sent", "partially_received"]] }, 1, 0] } },
            receivedOrders: { $sum: { $cond: [{ $eq: ["$status", "received"] }, 1, 0] } },
            totalDue: { $sum: { $ifNull: ["$amountDue", 0] } }
          }
        }
      ])
    ]);

    return successResponse({
      res,
      data: {
        purchaseOrders,
        total,
        page: Number(page),
        pages: Math.ceil(total / Number(limit)) || 1,
        summary: summaryAgg[0] || { totalOrders: 0, openOrders: 0, receivedOrders: 0, totalDue: 0 }
      }
    });
  } catch (error) {
    return next(error);
  }
}

async function getReorderSuggestions(req, res, next) {
  try {
    const { businessId } = req.user;
    const { outletId } = req.query;

    const query = {
      businessId,
      isActive: true,
      $expr: { $lte: [{ $ifNull: ["$onHandQty", 0] }, { $ifNull: ["$lowStockThreshold", 10] }] }
    };
    if (outletId) query.outletId = outletId;

    const lowInventories = await Inventory.find(query)
      .populate("productId", "name sku unit costPrice taxRate hsnCode isActive")
      .lean();

    const suggestions = lowInventories
      .filter((inv) => inv.productId && inv.productId.isActive !== false)
      .map((inv) => {
        const threshold = inv.lowStockThreshold ?? 10;
        const onHand = inv.onHandQty ?? 0;
        const suggestedQty = Math.max(1, threshold * 2 - onHand);
        return {
          productId: inv.productId._id,
          name: inv.productId.name,
          sku: inv.productId.sku,
          unit: inv.productId.unit || "pcs",
          onHandQty: onHand,
          lowStockThreshold: threshold,
          suggestedQty,
          unitCost: inv.productId.costPrice ?? 0,
          taxRate: inv.productId.taxRate ?? 0
        };
      });

    return successResponse({ res, data: { suggestions } });
  } catch (error) {
    return next(error);
  }
}

async function createPurchaseOrder(req, res, next) {
  try {
    const { businessId, userId } = req.user;
    const {
      outletId,
      dealerId,
      status = "draft",
      orderDate,
      expectedDeliveryDate,
      discount = 0,
      shippingCharge = 0,
      notes,
      items: rawItems
    } = req.body;

    const [dealer, outlet] = await Promise.all([
      Dealer.findOne({ _id: dealerId, businessId, isActive: true }).lean(),
      Outlet.findOne({ _id: outletId, businessId }).lean()
    ]);

    if (!dealer) return errorResponse({ res, statusCode: 404, message: "Dealer not found" });
    if (!outlet) return errorResponse({ res, statusCode: 404, message: "Outlet not found" });

    const { items, subtotal, taxTotal, total } = await buildPoItemsAndTotals({
      businessId,
      rawItems,
      discount,
      shippingCharge
    });

    const poNumber = await getNextPoNumber(businessId);
    const po = await PurchaseOrder.create({
      businessId,
      outletId,
      dealerId,
      poNumber,
      status,
      ...(status === "sent" ? { sentAt: new Date(), sentVia: "manual" } : {}),
      orderDate: orderDate ? new Date(orderDate) : new Date(),
      expectedDeliveryDate: expectedDeliveryDate ? new Date(expectedDeliveryDate) : undefined,
      items,
      subtotal,
      taxTotal,
      discount,
      shippingCharge,
      total,
      receivedTotal: 0,
      amountPaid: 0,
      amountDue: 0,
      notes,
      createdBy: userId
    });

    await AuditLog.create({
      businessId,
      outletId,
      actorId: userId,
      module: "purchase_orders",
      action: "create",
      targetType: "PurchaseOrder",
      targetId: po._id,
      targetName: po.poNumber,
      message: `Purchase order ${po.poNumber} created for ${dealer.name} (${total})`,
      ip: req.ip
    });

    notifyBusiness({
      businessId,
      type: "po_created",
      title: `Purchase Order ${po.poNumber}`,
      body: `Created PO ${po.poNumber} for ${dealer.name}`,
      metadata: { purchaseOrderId: po._id, poNumber: po.poNumber },
      link: `/dashboard/purchase-orders/${po._id}`,
      excludeUserId: userId
    });

    return successResponse({ res, statusCode: 201, data: { purchaseOrder: po } });
  } catch (error) {
    return next(error);
  }
}

async function getPurchaseOrder(req, res, next) {
  try {
    const { businessId } = req.user;
    const po = await PurchaseOrder.findOne({ _id: req.params.id, businessId })
      .populate("dealerId", "name contactPerson phone whatsapp email gstin address outstandingPayable")
      .populate("outletId", "name address phone email")
      .populate("createdBy", "name")
      .populate("receipts.receivedBy", "name")
      .lean();

    if (!po) return errorResponse({ res, statusCode: 404, message: "Purchase order not found" });

    return successResponse({ res, data: { purchaseOrder: po } });
  } catch (error) {
    return next(error);
  }
}

async function updatePurchaseOrder(req, res, next) {
  try {
    const { businessId, userId } = req.user;
    const po = await PurchaseOrder.findOne({ _id: req.params.id, businessId });
    if (!po) return errorResponse({ res, statusCode: 404, message: "Purchase order not found" });

    if (!["draft", "sent"].includes(po.status)) {
      return errorResponse({
        res,
        statusCode: 400,
        message: "Cannot edit a purchase order after stock has been received or cancelled"
      });
    }

    const {
      dealerId,
      outletId,
      expectedDeliveryDate,
      discount,
      shippingCharge,
      notes,
      items: rawItems
    } = req.body;

    if (dealerId) po.dealerId = dealerId;
    if (outletId) po.outletId = outletId;
    if (expectedDeliveryDate !== undefined) {
      po.expectedDeliveryDate = expectedDeliveryDate ? new Date(expectedDeliveryDate) : undefined;
    }
    if (discount !== undefined) po.discount = discount;
    if (shippingCharge !== undefined) po.shippingCharge = shippingCharge;
    if (notes !== undefined) po.notes = notes;

    if (rawItems && rawItems.length > 0) {
      const { items, subtotal, taxTotal, total } = await buildPoItemsAndTotals({
        businessId,
        rawItems,
        discount: po.discount,
        shippingCharge: po.shippingCharge
      });
      po.items = items;
      po.subtotal = subtotal;
      po.taxTotal = taxTotal;
      po.total = total;
    }

    await po.save();

    await AuditLog.create({
      businessId,
      outletId: po.outletId,
      actorId: userId,
      module: "purchase_orders",
      action: "update",
      targetType: "PurchaseOrder",
      targetId: po._id,
      targetName: po.poNumber,
      message: `Purchase order ${po.poNumber} updated`,
      ip: req.ip
    });

    return successResponse({ res, data: { purchaseOrder: po } });
  } catch (error) {
    return next(error);
  }
}

async function markPurchaseOrderSent(req, res, next) {
  try {
    const { businessId, userId } = req.user;
    const { via = "manual" } = req.body;
    const po = await PurchaseOrder.findOne({ _id: req.params.id, businessId });
    if (!po) return errorResponse({ res, statusCode: 404, message: "Purchase order not found" });
    if (po.status === "cancelled" || po.status === "received") {
      return errorResponse({ res, statusCode: 400, message: `Cannot mark ${po.status} PO as sent` });
    }

    if (po.status === "draft") po.status = "sent";
    po.sentAt = new Date();
    po.sentVia = via;
    await po.save();

    await AuditLog.create({
      businessId,
      outletId: po.outletId,
      actorId: userId,
      module: "purchase_orders",
      action: "update",
      targetType: "PurchaseOrder",
      targetId: po._id,
      targetName: po.poNumber,
      message: `Purchase order ${po.poNumber} marked sent via ${via}`,
      ip: req.ip
    });

    return successResponse({ res, data: { purchaseOrder: po } });
  } catch (error) {
    return next(error);
  }
}

async function sendPurchaseOrderByEmail(req, res, next) {
  try {
    const { businessId, userId } = req.user;
    const po = await PurchaseOrder.findOne({ _id: req.params.id, businessId })
      .populate("dealerId")
      .populate("outletId")
      .lean();
    if (!po) return errorResponse({ res, statusCode: 404, message: "Purchase order not found" });
    if (po.status === "cancelled") {
      return errorResponse({ res, statusCode: 400, message: "Cannot send a cancelled purchase order" });
    }

    const targetEmail = req.body.email || po.dealerId?.email;
    if (!targetEmail) {
      return errorResponse({ res, statusCode: 400, message: "Dealer email address is required" });
    }

    const business = await Business.findById(businessId).select("name currency address phone email gstNumber").lean();
    await sendPurchaseOrderEmail(targetEmail, {
      po,
      business,
      outlet: po.outletId,
      dealer: po.dealerId
    });

    const updated = await PurchaseOrder.findByIdAndUpdate(
      po._id,
      {
        $set: {
          ...(po.status === "draft" ? { status: "sent" } : {}),
          sentAt: new Date(),
          sentVia: "email"
        }
      },
      { new: true }
    ).lean();

    await AuditLog.create({
      businessId,
      outletId: po.outletId?._id,
      actorId: userId,
      module: "purchase_orders",
      action: "update",
      targetType: "PurchaseOrder",
      targetId: po._id,
      targetName: po.poNumber,
      message: `Purchase order ${po.poNumber} emailed to ${targetEmail}`,
      ip: req.ip
    });

    return successResponse({ res, data: { purchaseOrder: updated }, message: `Purchase order emailed to ${targetEmail}` });
  } catch (error) {
    return next(error);
  }
}

async function receivePurchaseOrder(req, res, next) {
  try {
    return await withTransaction(async (session) => {
      const { businessId, userId } = req.user;
      const {
        items: receivedItemsInput,
        dealerInvoiceNumber,
        note,
        paidNow = 0,
        paymentMethod = "cash",
        referenceNumber
      } = req.body;

      const po = await PurchaseOrder.findOne({ _id: req.params.id, businessId }).session(session);
      if (!po) return errorResponse({ res, statusCode: 404, message: "Purchase order not found" });

      if (!["draft", "sent", "partially_received"].includes(po.status)) {
        return errorResponse({
          res,
          statusCode: 400,
          message: `Cannot receive stock for a ${po.status} purchase order`
        });
      }

      const dealer = await Dealer.findOne({ _id: po.dealerId, businessId }).session(session);
      if (!dealer) return errorResponse({ res, statusCode: 404, message: "Dealer not found" });

      const poItemMap = new Map(po.items.map((item) => [item.productId.toString(), item]));
      const receiptItems = [];
      let batchTotalAmount = 0;

      for (const rec of receivedItemsInput) {
        const poItem = poItemMap.get(String(rec.productId));
        if (!poItem) {
          return errorResponse({
            res,
            statusCode: 400,
            message: `Product ${rec.productId} is not part of this purchase order`
          });
        }

        const remaining = poItem.orderedQty - (poItem.receivedQty || 0);
        if (rec.qtyReceived > remaining) {
          return errorResponse({
            res,
            statusCode: 400,
            message: `Received quantity (${rec.qtyReceived}) exceeds remaining ordered quantity (${remaining}) for ${poItem.name}`
          });
        }

        const effectiveUnitCost = rec.unitCost !== undefined ? round2(Number(rec.unitCost)) : poItem.unitCost;
        const baseQtyReceived = rec.qtyReceived * (poItem.conversionFactor || 1);
        const lineBaseAmount = round2(rec.qtyReceived * effectiveUnitCost);
        const lineTaxAmount = round2((lineBaseAmount * (poItem.taxRate || 0)) / 100);
        const lineAmount = round2(lineBaseAmount + lineTaxAmount);
        batchTotalAmount = round2(batchTotalAmount + lineAmount);

        poItem.receivedQty = (poItem.receivedQty || 0) + rec.qtyReceived;

        const product = await Product.findOne({ _id: poItem.productId, businessId }).session(session);
        if (!product) {
          return errorResponse({ res, statusCode: 404, message: `Product not found: ${poItem.name}` });
        }

        let inventory = await Inventory.findOne({
          productId: poItem.productId,
          outletId: po.outletId,
          businessId
        }).session(session);

        const qtyBefore = inventory ? inventory.onHandQty : 0;
        const qtyAfter = qtyBefore + baseQtyReceived;

        if (inventory) {
          await Inventory.findByIdAndUpdate(
            inventory._id,
            { $inc: { onHandQty: baseQtyReceived } },
            { session }
          );
        } else {
          await new Inventory({
            businessId,
            outletId: po.outletId,
            productId: poItem.productId,
            onHandQty: baseQtyReceived,
            lowStockThreshold: 10
          }).save({ session });
        }

        const sellPrice = resolveUnitSellPrice(product, poItem.packagingUnitId);
        const sellValue = round2(rec.qtyReceived * sellPrice);
        const costValue = lineBaseAmount;

        await new StockEntry({
          businessId,
          outletId: po.outletId,
          productId: poItem.productId,
          type: "purchase",
          qty: baseQtyReceived,
          qtyBefore,
          qtyAfter,
          soldQty: rec.qtyReceived,
          soldUnit: poItem.unit,
          packagingUnitId: poItem.packagingUnitId || undefined,
          conversionFactor: poItem.conversionFactor || 1,
          baseUnit: poItem.baseUnit || product.unit || "pcs",
          soldUnitCost: effectiveUnitCost,
          soldUnitPrice: sellPrice,
          costValue,
          sellValue,
          expectedProfit: round2(sellValue - costValue),
          note: `PO ${po.poNumber} received from ${dealer.name}${dealerInvoiceNumber ? ` (Inv: ${dealerInvoiceNumber})` : ""}`,
          referenceId: po._id,
          referenceType: "PurchaseOrder",
          createdBy: userId
        }).save({ session });

        if (rec.updateProductCost) {
          if (!poItem.packagingUnitId) {
            await Product.findByIdAndUpdate(product._id, { costPrice: effectiveUnitCost }, { session });
          } else {
            const pkgId = poItem.packagingUnitId.toString();
            const packagingUnits = (product.packagingUnits || []).map((pkg) => {
              const plain = pkg.toObject?.() ?? pkg;
              const id = plain.unitId?.toString?.() || String(plain.unitId);
              if (id !== pkgId) return plain;
              return { ...plain, costPrice: effectiveUnitCost };
            });
            await Product.findByIdAndUpdate(product._id, { packagingUnits }, { session });
          }
        }

        // Track last unit cost on dealer's suppliedProducts
        const existingSupplied = (dealer.suppliedProducts || []).find(
          (sp) => sp.productId.toString() === poItem.productId.toString()
        );
        if (existingSupplied) {
          existingSupplied.lastUnitCost = effectiveUnitCost;
          existingSupplied.lastOrderedAt = new Date();
        } else {
          dealer.suppliedProducts.push({
            productId: poItem.productId,
            lastUnitCost: effectiveUnitCost,
            lastOrderedAt: new Date()
          });
        }

        receiptItems.push({
          productId: poItem.productId,
          name: poItem.name,
          qtyReceived: rec.qtyReceived,
          baseQtyReceived,
          unit: poItem.unit,
          unitCost: effectiveUnitCost,
          lineAmount
        });
      }

      await dealer.save({ session });

      po.receivedTotal = round2((po.receivedTotal || 0) + batchTotalAmount);
      if (dealerInvoiceNumber) po.dealerInvoiceNumber = dealerInvoiceNumber;

      po.receipts.push({
        receivedAt: new Date(),
        receivedBy: userId,
        dealerInvoiceNumber,
        note,
        totalAmount: batchTotalAmount,
        items: receiptItems
      });

      const allReceived = po.items.every((item) => (item.receivedQty || 0) >= item.orderedQty);
      po.status = allReceived ? "received" : "partially_received";

      // Record payable in Dealer Ledger for the received batch
      if (batchTotalAmount > 0) {
        await applyDealerPayable({
          dealerId: dealer._id,
          businessId,
          outletId: po.outletId,
          amount: batchTotalAmount,
          purchaseOrderId: po._id,
          userId,
          note: `Stock received for ${po.poNumber}`,
          type: "purchase",
          session
        });
      }

      const paidAmount = round2(Number(paidNow || 0));
      if (paidAmount > 0) {
        const maxPayable = round2(po.receivedTotal - (po.amountPaid || 0));
        if (paidAmount > maxPayable) {
          return errorResponse({
            res,
            statusCode: 400,
            message: `Immediate payment (${paidAmount}) exceeds received due (${maxPayable})`
          });
        }
        po.amountPaid = round2((po.amountPaid || 0) + paidAmount);
        await applyDealerPayment({
          dealerId: dealer._id,
          businessId,
          outletId: po.outletId,
          amount: paidAmount,
          purchaseOrderId: po._id,
          paymentMethod,
          referenceNumber,
          userId,
          note: `Payment on receive for ${po.poNumber}`,
          session
        });
      }

      po.amountDue = round2(Math.max(0, po.receivedTotal - (po.amountPaid || 0)));
      po.paymentStatus = po.amountDue <= 0 ? "paid" : po.amountPaid > 0 ? "partial" : "unpaid";

      await po.save({ session });

      await new AuditLog({
        businessId,
        outletId: po.outletId,
        actorId: userId,
        module: "purchase_orders",
        action: "receive",
        targetType: "PurchaseOrder",
        targetId: po._id,
        targetName: po.poNumber,
        message: `Received stock for ${po.poNumber} (${po.status}, value: ${batchTotalAmount})`,
        ip: req.ip
      }).save({ session });

      clearProfitLedgerCache(businessId);

      notifyBusiness({
        businessId,
        type: "po_received",
        title: `Stock Received: ${po.poNumber}`,
        body: `Received goods worth ${batchTotalAmount} from ${dealer.name}`,
        metadata: { purchaseOrderId: po._id, poNumber: po.poNumber },
        link: `/dashboard/purchase-orders/${po._id}`,
        excludeUserId: userId
      });

      return successResponse({
        res,
        data: { purchaseOrder: po },
        message: "Stock received and inventory updated"
      });
    });
  } catch (error) {
    return next(error);
  }
}

async function recordPurchaseOrderPayment(req, res, next) {
  try {
    return await withTransaction(async (session) => {
      const { businessId, userId } = req.user;
      const { amount, paymentMethod = "cash", referenceNumber, note } = req.body;

      const po = await PurchaseOrder.findOne({ _id: req.params.id, businessId }).session(session);
      if (!po) return errorResponse({ res, statusCode: 404, message: "Purchase order not found" });

      if ((po.amountDue || 0) <= 0) {
        return errorResponse({ res, statusCode: 400, message: "No payable due on this purchase order" });
      }
      if (amount > po.amountDue) {
        return errorResponse({
          res,
          statusCode: 400,
          message: `Payment exceeds PO due amount of ${po.amountDue}`
        });
      }

      po.amountPaid = round2((po.amountPaid || 0) + amount);
      po.amountDue = round2(Math.max(0, (po.receivedTotal || 0) - po.amountPaid));
      po.paymentStatus = po.amountDue <= 0 ? "paid" : po.amountPaid > 0 ? "partial" : "unpaid";
      await po.save({ session });

      const tx = await applyDealerPayment({
        dealerId: po.dealerId,
        businessId,
        outletId: po.outletId,
        amount,
        purchaseOrderId: po._id,
        paymentMethod,
        referenceNumber,
        userId,
        note: note || `Payment for ${po.poNumber}`,
        session
      });

      await new AuditLog({
        businessId,
        outletId: po.outletId,
        actorId: userId,
        module: "purchase_orders",
        action: "update",
        targetType: "PurchaseOrder",
        targetId: po._id,
        targetName: po.poNumber,
        message: `Recorded payment of ${amount} for ${po.poNumber}`,
        ip: req.ip
      }).save({ session });

      return successResponse({
        res,
        statusCode: 201,
        data: { purchaseOrder: po, transaction: tx },
        message: "Payment recorded"
      });
    });
  } catch (error) {
    return next(error);
  }
}

async function cancelPurchaseOrder(req, res, next) {
  try {
    const { businessId, userId } = req.user;
    const { reason } = req.body;
    const po = await PurchaseOrder.findOne({ _id: req.params.id, businessId });
    if (!po) return errorResponse({ res, statusCode: 404, message: "Purchase order not found" });

    if (!["draft", "sent"].includes(po.status)) {
      return errorResponse({
        res,
        statusCode: 400,
        message: "Cannot cancel a purchase order that has already received stock or is already cancelled"
      });
    }

    po.status = "cancelled";
    po.cancelledBy = userId;
    po.cancelledAt = new Date();
    po.cancelReason = reason || "Cancelled by user";
    await po.save();

    await AuditLog.create({
      businessId,
      outletId: po.outletId,
      actorId: userId,
      module: "purchase_orders",
      action: "void",
      targetType: "PurchaseOrder",
      targetId: po._id,
      targetName: po.poNumber,
      message: `Purchase order ${po.poNumber} cancelled. Reason: ${po.cancelReason}`,
      ip: req.ip
    });

    return successResponse({ res, data: { purchaseOrder: po }, message: "Purchase order cancelled" });
  } catch (error) {
    return next(error);
  }
}

export {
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
};
