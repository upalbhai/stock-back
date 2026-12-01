import { createToolScope } from "./utils.js";
import { createSalesTools } from "./salesTools.js";
import { createInventoryTools } from "./inventoryTools.js";
import { createFinanceTools } from "./financeTools.js";
import { createStoreAndGuideTools } from "./storeAndGuideTools.js";

/**
 * Builds LangChain tools strictly bound to the authenticated user's
 * businessId, allowed outletIds, and RBAC permissions.
 */
export function buildScopedTools(userContext) {
  const scope = createToolScope(userContext);
  return [
    ...createSalesTools(scope),
    ...createInventoryTools(scope),
    ...createFinanceTools(scope),
    ...createStoreAndGuideTools(scope)
  ];
}
