import { tool } from "@langchain/core/tools";
import { z } from "zod";
import { Order } from "../../../models/Order.js";
import { Payment } from "../../../models/Payment.js";
import { Expense } from "../../../models/Expense.js";
import { getDateRange, roundNum } from "./utils.js";

const PERIOD_ENUM = z.enum(["today", "yesterday", "7d", "30d", "this_month"]);

export function createSalesTools({ bizObjectId, outletScope, can }) {
  const tools = [];

  if (can(["reports", "billing", "dashboard"])) {
    tools.push(
      tool(
        async ({ period }) => {
          const dateFilter = getDateRange(period);
          const [[summary], paymentRows] = await Promise.all([
            Order.aggregate([
              {
                $match: {
                  businessId: bizObjectId,
                  ...outletScope,
                  status: { $nin: ["voided", "cancelled", "refunded"] },
                  createdAt: dateFilter
                }
              },
              {
                $group: {
                  _id: null,
                  orderCount: { $sum: 1 },
                  totalRevenue: { $sum: "$total" },
                  totalTax: { $sum: "$tax" },
                  totalPaid: { $sum: "$amountPaid" },
                  totalDue: { $sum: "$amountDue" }
                }
              }
            ]),
            Payment.aggregate([
              {
                $match: {
                  businessId: bizObjectId,
                  ...outletScope,
                  status: "completed",
                  createdAt: dateFilter
                }
              },
              {
                $group: {
                  _id: "$method",
                  total: { $sum: "$amount" },
                  splitCash: { $sum: { $ifNull: ["$split.cash", 0] } },
                  splitUpi: { $sum: { $ifNull: ["$split.upi", 0] } },
                  splitCard: { $sum: { $ifNull: ["$split.card", 0] } },
                  splitWallet: { $sum: { $ifNull: ["$split.wallet", 0] } }
                }
              }
            ])
          ]);

          const paymentBreakdown = { cash: 0, upi: 0, card: 0, wallet: 0, credit: 0 };
          for (const row of paymentRows) {
            if (row._id === "split") {
              paymentBreakdown.cash += row.splitCash || 0;
              paymentBreakdown.upi += row.splitUpi || 0;
              paymentBreakdown.card += row.splitCard || 0;
              paymentBreakdown.wallet += row.splitWallet || 0;
            } else if (row._id in paymentBreakdown) {
              paymentBreakdown[row._id] += row.total || 0;
            }
          }

          for (const key of Object.keys(paymentBreakdown)) {
            paymentBreakdown[key] = roundNum(paymentBreakdown[key]);
          }

          return JSON.stringify({
            period,
            orderCount: summary?.orderCount || 0,
            totalRevenue: roundNum(summary?.totalRevenue),
            totalTax: roundNum(summary?.totalTax),
            totalPaid: roundNum(summary?.totalPaid),
            totalDue: roundNum(summary?.totalDue),
            paymentBreakdown
          });
        },
        {
          name: "get_sales_summary",
          description: "Get sales revenue, order count, tax, paid, due, and payment method breakdown (cash, upi, card, wallet, credit).",
          schema: z.object({ period: PERIOD_ENUM.default("today") })
        }
      ),
      tool(
        async ({ period, limit }) => {
          const dateFilter = getDateRange(period);
          const top = await Order.aggregate([
            {
              $match: {
                businessId: bizObjectId,
                ...outletScope,
                status: { $nin: ["voided", "cancelled", "refunded"] },
                createdAt: dateFilter
              }
            },
            { $unwind: "$items" },
            {
              $group: {
                _id: "$items.name",
                qtySold: { $sum: "$items.qty" },
                revenue: { $sum: "$items.lineTotal" }
              }
            },
            { $sort: { revenue: -1 } },
            { $limit: Math.min(limit || 10, 15) }
          ]);

          return JSON.stringify(
            top.map((t) => ({ name: t._id, qtySold: t.qtySold, revenue: roundNum(t.revenue) }))
          );
        },
        {
          name: "get_top_selling_products",
          description: "Get top-selling products by revenue and quantity sold for a period.",
          schema: z.object({
            period: PERIOD_ENUM.default("7d"),
            limit: z.number().int().min(1).max(15).default(10)
          })
        }
      ),
      tool(
        async ({ limit }) => {
          const orders = await Order.find({ businessId: bizObjectId, ...outletScope })
            .sort({ createdAt: -1 })
            .limit(Math.min(limit || 10, 15))
            .select("orderNumber total tax amountPaid amountDue status paymentStatus billingMode createdAt")
            .lean();

          return JSON.stringify(orders);
        },
        {
          name: "get_recent_orders",
          description: "Get the most recent orders/bills for this business.",
          schema: z.object({ limit: z.number().int().min(1).max(15).default(10) })
        }
      )
    );
  }

  if (can(["reports"])) {
    tools.push(
      tool(
        async ({ period }) => {
          const dateFilter = getDateRange(period);
          const [[salesRow], [expRow]] = await Promise.all([
            Order.aggregate([
              {
                $match: {
                  businessId: bizObjectId,
                  ...outletScope,
                  status: { $nin: ["voided", "cancelled", "refunded"] },
                  createdAt: dateFilter
                }
              },
              {
                $group: {
                  _id: null,
                  revenue: { $sum: "$total" },
                  tax: { $sum: "$tax" },
                  orders: { $sum: 1 }
                }
              }
            ]),
            Expense.aggregate([
              {
                $match: {
                  businessId: bizObjectId,
                  ...outletScope,
                  status: "active",
                  date: dateFilter
                }
              },
              { $group: { _id: null, expenses: { $sum: "$amount" } } }
            ])
          ]);

          const revenue = roundNum(salesRow?.revenue);
          const expenses = roundNum(expRow?.expenses);
          return JSON.stringify({
            period,
            orders: salesRow?.orders || 0,
            revenue,
            tax: roundNum(salesRow?.tax),
            expenses,
            netAfterExpenses: roundNum(revenue - expenses)
          });
        },
        {
          name: "get_profit_and_loss_summary",
          description: "Get revenue, total expenses, and net surplus after expenses for a period.",
          schema: z.object({ period: PERIOD_ENUM.default("this_month") })
        }
      )
    );
  }

  return tools;
}
