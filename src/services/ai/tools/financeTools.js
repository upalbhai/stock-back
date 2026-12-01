import { tool } from "@langchain/core/tools";
import { z } from "zod";
import { Customer } from "../../../models/Customer.js";
import { Expense } from "../../../models/Expense.js";
import { escapeRegex, getDateRange, roundNum } from "./utils.js";

export function createFinanceTools({ bizObjectId, outletScope, can }) {
  const tools = [];

  if (can(["customers"])) {
    tools.push(
      tool(
        async ({ search }) => {
          const filter = {
            businessId: bizObjectId,
            isActive: true,
            outstandingBalance: { $gt: 0 }
          };
          if (search && search.trim()) {
            filter.name = new RegExp(escapeRegex(search.trim()), "i");
          }
          const customers = await Customer.find(filter)
            .sort({ outstandingBalance: -1 })
            .limit(15)
            .select("name outstandingBalance creditLimit")
            .lean();

          const totalPending = roundNum(
            customers.reduce((sum, c) => sum + (c.outstandingBalance || 0), 0)
          );
          return JSON.stringify({ totalShownPending: totalPending, customers });
        },
        {
          name: "get_customer_khata_summary",
          description: "Get customers with pending credit (udhar / outstanding balance) for this business.",
          schema: z.object({ search: z.string().max(60).optional() })
        }
      )
    );
  }

  if (can(["expenses", "reports"])) {
    tools.push(
      tool(
        async ({ period }) => {
          const dateFilter = getDateRange(period);
          const breakdown = await Expense.aggregate([
            {
              $match: {
                businessId: bizObjectId,
                ...outletScope,
                status: "active",
                date: dateFilter
              }
            },
            {
              $group: {
                _id: "$category",
                totalAmount: { $sum: "$amount" },
                count: { $sum: 1 }
              }
            },
            { $sort: { totalAmount: -1 } }
          ]);

          const grandTotal = roundNum(
            breakdown.reduce((sum, b) => sum + b.totalAmount, 0)
          );
          return JSON.stringify({
            grandTotal,
            byCategory: breakdown.map((b) => ({
              category: b._id,
              totalAmount: roundNum(b.totalAmount),
              count: b.count
            }))
          });
        },
        {
          name: "get_expense_summary",
          description: "Get active expenses grouped by category for this business.",
          schema: z.object({
            period: z.enum(["today", "yesterday", "7d", "30d", "this_month"]).default("this_month")
          })
        }
      )
    );
  }

  return tools;
}
