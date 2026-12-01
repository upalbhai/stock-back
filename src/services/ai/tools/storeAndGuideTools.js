import { tool } from "@langchain/core/tools";
import { z } from "zod";
import { Business } from "../../../models/Business.js";
import { Outlet } from "../../../models/Outlet.js";
import { User } from "../../../models/User.js";
import { Role } from "../../../models/Role.js";
import { SOFTWARE_TOPICS, SOFTWARE_TOPIC_KEYS } from "../knowledge/softwareKnowledge.js";
import { searchKnowledgeRag } from "../knowledge/ragService.js";

export function createStoreAndGuideTools({ bizObjectId, allowedOutletObjectIds, can }) {
  const tools = [];

  if (can(["users", "roles"])) {
    tools.push(
      tool(
        async () => {
          const [staffCount, roles] = await Promise.all([
            User.countDocuments({ businessId: bizObjectId, isActive: true }),
            Role.find({ businessId: bizObjectId }).select("name outletScope permissions").lean()
          ]);
          return JSON.stringify({
            activeUsersCount: staffCount,
            roles: roles.map((r) => ({
              name: r.name,
              outletScope: r.outletScope || "all",
              modules: (r.permissions || []).map((p) => `${p.module}:${(p.actions || []).join(",")}`)
            }))
          });
        },
        {
          name: "get_staff_and_roles_summary",
          description: "Get active staff count and configured RBAC roles/permissions for this business.",
          schema: z.object({})
        }
      )
    );
  }

  tools.push(
    tool(
      async () => {
        const [biz, outlets] = await Promise.all([
          Business.findById(bizObjectId)
            .select("name planType businessProfile subscriptionStatus trialEndsAt currentPeriodEnd maxOutlets maxStaff maxProducts enabledFeatures currency")
            .lean(),
          Outlet.find({
            businessId: bizObjectId,
            ...(allowedOutletObjectIds ? { _id: { $in: allowedOutletObjectIds } } : {})
          })
            .select("name code status isActive taxEnabled defaultTaxRate billingModes")
            .lean()
        ]);

        return JSON.stringify({ business: biz || {}, outlets });
      },
      {
        name: "get_store_profile_and_outlets",
        description: "Get this store's subscription plan, limits, enabled features, and outlet configurations.",
        schema: z.object({})
      }
    ),
    tool(
      async ({ query }) => {
        const matches = await searchKnowledgeRag(query, 3);
        return JSON.stringify(
          matches.map((m) => ({ topic: m.topic, title: m.title, content: m.content }))
        );
      },
      {
        name: "search_software_knowledge",
        description: "Semantic RAG search across Mini Hisab documentation, workflows, troubleshooting, and feature guides.",
        schema: z.object({ query: z.string().min(2).max(200) })
      }
    ),
    tool(
      async ({ topic }) => {
        if (topic === "all") return JSON.stringify(SOFTWARE_TOPICS);
        return JSON.stringify(SOFTWARE_TOPICS[topic] || SOFTWARE_TOPICS.overview);
      },
      {
        name: "get_software_guide",
        description: "Get official Mini Hisab software documentation by specific topic key.",
        schema: z.object({ topic: z.enum(["all", ...SOFTWARE_TOPIC_KEYS]).default("overview") })
      }
    )
  );

  return tools;
}
