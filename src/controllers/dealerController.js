import { successResponse } from "../utils/successResponse.js";
import { errorResponse } from "../utils/errorResponse.js";
import { Dealer } from "../models/Dealer.js";
import { DealerTransaction } from "../models/DealerTransaction.js";
import { PurchaseOrder } from "../models/PurchaseOrder.js";
import { AuditLog } from "../models/AuditLog.js";
import { applyDealerPayment } from "../utils/dealerLedger.js";
import { withTransaction } from "../utils/transaction.js";

function round2(n) {
  return Math.round(n * 100) / 100;
}

async function listDealers(req, res, next) {
  try {
    const { businessId } = req.user;
    const { outletId, search, hasBalance, page = 1, limit = 50 } = req.query;
    const conditions = [{ businessId, isActive: true }];

    if (outletId) {
      conditions.push({ $or: [{ outletId }, { outletId: null }] });
    }
    if (hasBalance === "true") {
      conditions.push({ outstandingPayable: { $gt: 0 } });
    }
    if (search) {
      conditions.push({
        $or: [
          { name: { $regex: search, $options: "i" } },
          { contactPerson: { $regex: search, $options: "i" } },
          { phone: { $regex: search, $options: "i" } },
          { gstin: { $regex: search, $options: "i" } }
        ]
      });
    }

    const query = conditions.length > 1 ? { $and: conditions } : conditions[0];
    const skip = (Number(page) - 1) * Number(limit);

    const [dealers, total, stats] = await Promise.all([
      Dealer.find(query)
        .sort({ name: 1 })
        .skip(skip)
        .limit(Number(limit))
        .populate("createdBy", "name")
        .lean(),
      Dealer.countDocuments(query),
      Dealer.aggregate([
        { $match: query },
        {
          $group: {
            _id: null,
            totalPayable: { $sum: { $ifNull: ["$outstandingPayable", 0] } },
            dealersWithDue: {
              $sum: { $cond: [{ $gt: ["$outstandingPayable", 0] }, 1, 0] }
            }
          }
        }
      ])
    ]);

    return successResponse({
      res,
      data: {
        dealers,
        total,
        totalPayable: stats[0]?.totalPayable || 0,
        dealersWithDue: stats[0]?.dealersWithDue || 0,
        page: Number(page),
        pages: Math.ceil(total / Number(limit)) || 1
      }
    });
  } catch (error) {
    return next(error);
  }
}

async function createDealer(req, res, next) {
  try {
    const { businessId, userId } = req.user;
    const {
      outletId,
      name,
      contactPerson,
      phone,
      whatsapp,
      email,
      gstin,
      address,
      paymentTermsDays,
      openingBalance,
      notes,
      note
    } = req.body;

    const initialPayable = round2(Number(openingBalance || 0));

    const dealer = await Dealer.create({
      businessId,
      outletId: outletId || null,
      name,
      contactPerson,
      phone: phone || undefined,
      whatsapp: whatsapp || undefined,
      email: email || undefined,
      gstin: gstin || undefined,
      address,
      paymentTermsDays: paymentTermsDays || 0,
      outstandingPayable: initialPayable,
      notes,
      createdBy: userId
    });

    if (initialPayable > 0) {
      await DealerTransaction.create({
        businessId,
        outletId: outletId || null,
        dealerId: dealer._id,
        type: "opening_balance",
        credit: initialPayable,
        debit: 0,
        balanceAfter: initialPayable,
        note: note || "Opening payable balance",
        createdBy: userId
      });
    }

    await AuditLog.create({
      businessId,
      outletId: outletId || undefined,
      actorId: userId,
      module: "dealers",
      action: "create",
      targetType: "Dealer",
      targetId: dealer._id,
      targetName: dealer.name,
      message: `Dealer created: ${dealer.name}`,
      ip: req.ip
    });

    return successResponse({ res, statusCode: 201, data: { dealer } });
  } catch (error) {
    return next(error);
  }
}

async function getDealer(req, res, next) {
  try {
    const { businessId } = req.user;
    const dealer = await Dealer.findOne({ _id: req.params.id, businessId, isActive: true })
      .populate("createdBy", "name")
      .populate("suppliedProducts.productId", "name sku unit costPrice")
      .lean();
    if (!dealer) {
      return errorResponse({ res, statusCode: 404, message: "Dealer not found" });
    }

    const poCount = await PurchaseOrder.countDocuments({
      businessId,
      dealerId: dealer._id,
      status: { $ne: "cancelled" }
    });

    return successResponse({ res, data: { dealer, poCount } });
  } catch (error) {
    return next(error);
  }
}

async function updateDealer(req, res, next) {
  try {
    const { businessId, userId } = req.user;
    const allowed = [
      "name",
      "contactPerson",
      "phone",
      "whatsapp",
      "email",
      "gstin",
      "address",
      "paymentTermsDays",
      "notes",
      "outletId",
      "isActive"
    ];
    const update = {};
    for (const key of allowed) {
      if (req.body[key] !== undefined) {
        update[key] = req.body[key] === "" && ["phone", "whatsapp", "email", "gstin"].includes(key)
          ? undefined
          : req.body[key];
      }
    }

    const dealer = await Dealer.findOneAndUpdate(
      { _id: req.params.id, businessId },
      { $set: update },
      { new: true, runValidators: true }
    ).lean();

    if (!dealer) {
      return errorResponse({ res, statusCode: 404, message: "Dealer not found" });
    }

    await AuditLog.create({
      businessId,
      actorId: userId,
      module: "dealers",
      action: "update",
      targetType: "Dealer",
      targetId: dealer._id,
      targetName: dealer.name,
      message: `Dealer updated: ${dealer.name}`,
      ip: req.ip
    });

    return successResponse({ res, data: { dealer } });
  } catch (error) {
    return next(error);
  }
}

async function deleteDealer(req, res, next) {
  try {
    const { businessId, userId } = req.user;
    const dealer = await Dealer.findOne({ _id: req.params.id, businessId });
    if (!dealer) {
      return errorResponse({ res, statusCode: 404, message: "Dealer not found" });
    }

    if ((dealer.outstandingPayable || 0) > 0) {
      return errorResponse({
        res,
        statusCode: 400,
        message: `Cannot delete dealer with an outstanding payable of ${dealer.outstandingPayable}. Settle dues before deleting.`
      });
    }

    dealer.isActive = false;
    await dealer.save();

    await AuditLog.create({
      businessId,
      actorId: userId,
      module: "dealers",
      action: "delete",
      targetType: "Dealer",
      targetId: dealer._id,
      targetName: dealer.name,
      message: `Dealer deleted: ${dealer.name}`,
      ip: req.ip
    });

    return successResponse({
      res,
      message: "Dealer deleted successfully",
      data: { dealerId: dealer._id }
    });
  } catch (error) {
    return next(error);
  }
}

async function getDealerLedger(req, res, next) {
  try {
    const { businessId } = req.user;
    const { page = 1, limit = 50, recordStatus = "active", from, to } = req.query;

    const dealer = await Dealer.findOne({ _id: req.params.id, businessId, isActive: true }).lean();
    if (!dealer) {
      return errorResponse({ res, statusCode: 404, message: "Dealer not found" });
    }

    const txQuery = { businessId, dealerId: dealer._id };
    if (recordStatus === "active") txQuery.status = { $ne: "voided" };
    else if (recordStatus === "voided") txQuery.status = "voided";

    if (from || to) {
      txQuery.createdAt = {};
      if (from) txQuery.createdAt.$gte = new Date(from);
      if (to) txQuery.createdAt.$lte = new Date(to);
    }

    const skip = (Number(page) - 1) * Number(limit);
    const [transactions, total] = await Promise.all([
      DealerTransaction.find(txQuery)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(Number(limit))
        .populate("createdBy", "name")
        .populate("purchaseOrderId", "poNumber total receivedTotal")
        .lean(),
      DealerTransaction.countDocuments(txQuery)
    ]);

    return successResponse({
      res,
      data: {
        dealer,
        transactions,
        total,
        page: Number(page),
        pages: Math.ceil(total / Number(limit)) || 1
      }
    });
  } catch (error) {
    return next(error);
  }
}

async function recordDealerPayment(req, res, next) {
  try {
    return await withTransaction(async (session) => {
      const { businessId, userId } = req.user;
      const { amount, paymentMethod = "cash", referenceNumber, purchaseOrderId, note, outletId } = req.body;

      const dealer = await Dealer.findOne({ _id: req.params.id, businessId, isActive: true }).session(session);
      if (!dealer) {
        return errorResponse({ res, statusCode: 404, message: "Dealer not found" });
      }
      if (amount <= 0) {
        return errorResponse({ res, statusCode: 400, message: "Payment amount must be positive" });
      }
      if (amount > (dealer.outstandingPayable || 0)) {
        return errorResponse({
          res,
          statusCode: 400,
          message: `Payment exceeds outstanding payable of ${dealer.outstandingPayable}`
        });
      }

      if (purchaseOrderId) {
        const po = await PurchaseOrder.findOne({
          _id: purchaseOrderId,
          businessId,
          dealerId: dealer._id
        }).session(session);
        if (!po) {
          return errorResponse({ res, statusCode: 404, message: "Purchase order not found for this dealer" });
        }
        if (amount > (po.amountDue || 0)) {
          return errorResponse({
            res,
            statusCode: 400,
            message: `Payment exceeds PO due amount of ${po.amountDue}`
          });
        }
        const newPaid = round2((po.amountPaid || 0) + amount);
        const newDue = round2(Math.max(0, (po.receivedTotal || 0) - newPaid));
        po.amountPaid = newPaid;
        po.amountDue = newDue;
        po.paymentStatus = newDue <= 0 ? "paid" : newPaid > 0 ? "partial" : "unpaid";
        await po.save({ session });
      }

      const tx = await applyDealerPayment({
        dealerId: dealer._id,
        businessId,
        outletId: outletId || dealer.outletId,
        amount,
        purchaseOrderId: purchaseOrderId || undefined,
        paymentMethod,
        referenceNumber,
        userId,
        note: note || `Payment made (${paymentMethod})`,
        session
      });

      await new AuditLog({
        businessId,
        outletId: outletId || dealer.outletId,
        actorId: userId,
        module: "dealers",
        action: "collect",
        targetType: "Dealer",
        targetId: dealer._id,
        targetName: dealer.name,
        message: `Paid ${amount} to dealer ${dealer.name}`,
        ip: req.ip
      }).save({ session });

      const updated = await Dealer.findById(dealer._id).session(session).lean();
      return successResponse({
        res,
        statusCode: 201,
        data: { transaction: tx, dealer: updated },
        message: "Dealer payment recorded"
      });
    });
  } catch (error) {
    return next(error);
  }
}

export {
  listDealers,
  createDealer,
  getDealer,
  updateDealer,
  deleteDealer,
  getDealerLedger,
  recordDealerPayment
};
