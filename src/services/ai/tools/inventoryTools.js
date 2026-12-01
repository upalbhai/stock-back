import { tool } from "@langchain/core/tools";
import { z } from "zod";
import { Inventory } from "../../../models/Inventory.js";
import { Product } from "../../../models/Product.js";
import { escapeRegex } from "./utils.js";

export function createInventoryTools({ bizObjectId, outletScope, can }) {
  if (!can(["inventory", "products"])) return [];

  return [
    tool(
      async ({ limit }) => {
        const items = await Inventory.find({
          businessId: bizObjectId,
          ...outletScope,
          isActive: true,
          $expr: { $lte: ["$onHandQty", "$lowStockThreshold"] }
        })
          .sort({ onHandQty: 1 })
          .limit(Math.min(limit || 15, 25))
          .populate("productId", "name sku unit")
          .populate("outletId", "name")
          .lean();

        return JSON.stringify(
          items.map((item) => ({
            productName: item.productId?.name || "Unknown",
            sku: item.productId?.sku || "",
            unit: item.productId?.unit || "pcs",
            outlet: item.outletId?.name || "Main",
            onHandQty: item.onHandQty,
            lowStockThreshold: item.lowStockThreshold
          }))
        );
      },
      {
        name: "get_low_stock_items",
        description: "List products that are out of stock or at/below their low-stock threshold.",
        schema: z.object({ limit: z.number().int().min(1).max(25).default(15) })
      }
    ),
    tool(
      async ({ query }) => {
        const safe = escapeRegex(query.trim());
        if (!safe) return JSON.stringify([]);
        const regex = new RegExp(safe, "i");
        const products = await Product.find({
          businessId: bizObjectId,
          isActive: true,
          $or: [{ name: regex }, { sku: regex }]
        })
          .limit(10)
          .select("_id name sku unit price")
          .lean();

        if (!products.length) return JSON.stringify([]);

        const invList = await Inventory.find({
          businessId: bizObjectId,
          ...outletScope,
          productId: { $in: products.map((p) => p._id) },
          isActive: true
        })
          .populate("outletId", "name")
          .lean();

        const invByProduct = new Map();
        for (const inv of invList) {
          const key = inv.productId.toString();
          if (!invByProduct.has(key)) invByProduct.set(key, []);
          invByProduct.get(key).push({
            outlet: inv.outletId?.name || "Main",
            onHandQty: inv.onHandQty,
            lowStockThreshold: inv.lowStockThreshold
          });
        }

        return JSON.stringify(
          products.map((p) => ({
            name: p.name,
            sku: p.sku,
            unit: p.unit,
            price: p.price,
            stockByOutlet: invByProduct.get(p._id.toString()) || []
          }))
        );
      },
      {
        name: "search_product_stock",
        description: "Search products by name or SKU and check their stock quantity across outlets.",
        schema: z.object({ query: z.string().min(1).max(60) })
      }
    )
  ];
}
