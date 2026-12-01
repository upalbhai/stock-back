/**
 * Structured knowledge base for Mini Hisab software features, workflows, and dashboard paths.
 * Retrieved on-demand via the `get_software_guide` tool so we don't bloat every prompt with all docs.
 */
export const SOFTWARE_TOPICS = {
  overview: {
    title: "Mini Hisab Platform Overview",
    summary:
      "Mini Hisab is a multi-outlet Retail POS, Wholesale Billing, Inventory & Stock, Customer Khata (Udhar), GST Invoicing, and Financial Reporting SaaS.",
    modules: [
      "Dashboard (/dashboard): Live sales pulse, inventory alerts, and quick command deck.",
      "Billing POS (/dashboard/billing): Fast barcode/manual checkout, takeaway/dine-in/parcel/quick/wholesale modes, split payments, and receipt printing.",
      "Orders (/dashboard/orders): Order history, bill reprints, refunds, and voiding with audit trail.",
      "GST Invoices (/dashboard/invoices): B2B & B2C GST tax invoices (CGST/SGST intra-state & IGST inter-state).",
      "Customers & Khata (/dashboard/customers): Customer directory, GSTIN, credit limits, and udhar/credit collection.",
      "Products, Categories, Brands, Units (/dashboard/products, /dashboard/categories, /dashboard/brands, /dashboard/units): Catalog, HSN/tax rates, and packaging units (e.g. peti/crate).",
      "Stock & Transfers (/dashboard/stock, /dashboard/stock/transfers): Per-outlet stock levels, low-stock alerts, stock-in, adjustments, and inter-outlet transfers.",
      "Expenses, Reports & Profit/Loss (/dashboard/expenses, /dashboard/reports, /dashboard/profit): Expense tracking, daily/summary reports, outlet comparisons, and P&L.",
      "Outlets, Staff, Roles & Audit Logs (/dashboard/outlets, /dashboard/staff, /dashboard/roles, /dashboard/audit-logs): Multi-branch management and granular RBAC.",
      "Settings & Subscription (/dashboard/settings, /dashboard/subscribe): Store profile, tax defaults, billing plans, and manual/Razorpay payments."
    ]
  },

  billing_pos: {
    title: "POS Billing & Payments (/dashboard/billing, /dashboard/orders)",
    details: [
      "Billing modes: quick, takeaway, dine_in, parcel, and wholesale (for bulk peti/crate billing with manual pricing when wholesale_billing feature is enabled).",
      "Payment methods: cash, upi, card, wallet, credit (udhar), and split (combine cash + upi + card + wallet on one bill).",
      "Partial & Credit payments: Selecting credit or paying less than total records amountDue on the order and updates the customer's Khata outstandingBalance.",
      "Tax modes: exclusive (tax added on top of price) or inclusive (tax extracted from item price).",
      "Voiding & Refunds (/dashboard/orders): Users with billing:void or billing:refund permission can void or refund orders, automatically restoring stock and logging an AuditLog entry.",
      "Offline Queue: If internet drops during POS use, supported requests are queued locally in the browser and synced when back online."
    ]
  },

  gst_invoices: {
    title: "GST Tax Invoices (/dashboard/invoices)",
    details: [
      "Requires the gst_invoices plan feature and an order with tax > 0.",
      "Customer & GSTIN: A saved customer with a valid 15-character GSTIN is required on the order to generate a B2B GST invoice.",
      "Tax split: Intra-state supply splits GST into CGST + SGST; inter-state supply applies IGST.",
      "Each product can store its HSN code and taxRate (%).",
      "Generated invoices receive a sequential invoiceNumber and can be viewed/printed from /dashboard/invoices or /dashboard/invoices/[id]."
    ]
  },

  inventory_stock: {
    title: "Stock, Low-Stock Alerts & Transfers (/dashboard/stock, /dashboard/stock/transfers)",
    details: [
      "Stock is tracked per outlet in the Inventory collection (onHandQty and lowStockThreshold).",
      "Stock Receive (bulk_stock_in): Receive inventory in base units or packaging units (peti/crate) with automatic conversionFactor multiplication.",
      "Stock Adjustments: Adjust quantities with reason notes; every change creates an immutable StockEntry ledger record and AuditLog.",
      "Low Stock Alerts: Items where onHandQty <= lowStockThreshold trigger alerts on the Dashboard, Stock page, Notifications bell, and AI Assistant.",
      "Inter-Outlet Transfers (/dashboard/stock/transfers): Move stock from a source outlet to a destination outlet with create, approve, and void workflow."
    ]
  },

  products_units: {
    title: "Products, Categories, Brands & Packaging Units (/dashboard/products, /dashboard/units)",
    details: [
      "Products store name, SKU, barcode, price, costPrice, taxRate, hsnCode, categoryId, brandId, and base unit.",
      "Packaging Units (/dashboard/units & packaging_units feature): Define bulk units like Box/Peti/Crate with a conversionFactor (e.g. 1 Crate = 24 pcs) for wholesale billing and bulk stock receiving.",
      "Plan limits: Each business has maxProducts enforced on product creation."
    ]
  },

  customers_khata: {
    title: "Customer Directory & Credit Khata (/dashboard/customers)",
    details: [
      "Store customers with name, phone, address, optional 15-digit GSTIN, defaultTaxMode, and creditLimit.",
      "Credit / Udhar (credit_khata feature): Unpaid or partial bills automatically add to customer.outstandingBalance.",
      "Collecting Payments: From /dashboard/customers or /dashboard/customers/[id], staff with customers:collect permission can record khata collections to reduce outstandingBalance."
    ]
  },

  expenses_reports: {
    title: "Expenses, Reports & Profit/Loss (/dashboard/expenses, /dashboard/reports, /dashboard/profit)",
    details: [
      "Expenses (/dashboard/expenses): Track operational expenses across categories: rent, salary, utilities, supplies, marketing, maintenance, other. Supports voiding wrong entries.",
      "Reports (/dashboard/reports): Daily sales report, wholesale summary, profit ledger, outlet comparison, and revenue trends.",
      "Profit & Loss (/dashboard/profit): Compares sales revenue against expenses and product costs."
    ]
  },

  outlets_transfers: {
    title: "Multi-Outlet Management (/dashboard/outlets)",
    details: [
      "Businesses can operate one or multiple outlets up to their plan's maxOutlets limit.",
      "Each outlet has its own name, code, address, taxEnabled, defaultTaxRate, and allowed billingModes.",
      "Use the Outlet Switcher in the top navbar to switch active outlet context; staff can be restricted to specific outletIds via their role."
    ]
  },

  staff_rbac: {
    title: "Staff, Roles & RBAC (/dashboard/staff, /dashboard/roles)",
    details: [
      "Roles (/dashboard/roles): Create custom roles with per-module permissions (billing, inventory, products, reports, expenses, customers, invoices, dashboard, outlets, users, roles, audit_logs, settings) and outletScope (all outlets vs assigned outletIds).",
      "Staff (/dashboard/staff): Invite or create staff up to maxStaff, assign a Role and outletIds, or add customPermissions overrides.",
      "Login methods: Users can log in via Email + Password or Email OTP, and manage active device sessions from /dashboard/profile."
    ]
  },

  printing_offline: {
    title: "Thermal Printing & Offline Support",
    details: [
      "Thermal Receipt Printing: Supports ESC/POS thermal receipt printers (USB/Web Bluetooth/browser print) for POS bills and GST receipts.",
      "Offline Mode: The header shows an Offline badge when disconnected; supported mutations queue locally and sync once connectivity returns."
    ]
  },

  settings_subscription: {
    title: "Store Settings, Subscription & Plans (/dashboard/settings, /dashboard/subscribe)",
    details: [
      "Store Settings (/dashboard/settings): Configure business name, GSTIN, address, currency, and default tax/billing preferences.",
      "Subscription (/dashboard/subscribe): View active plan, trial end date, limits (maxOutlets, maxStaff, maxProducts), and enabledFeatures.",
      "Payments: Upgrade or renew via Razorpay online checkout or Manual Bank/UPI Transfer (submit UTR + optional screenshot for admin verification).",
      "Custom Plans: Businesses can request custom limits/features; agents or admins can quote and approve them."
    ]
  },

  audit_notifications: {
    title: "Audit Logs & Real-Time Notifications (/dashboard/audit-logs)",
    details: [
      "Audit Logs (/dashboard/audit-logs): Records security and operational actions (logins, orders, voids, stock adjustments, role changes, impersonation) with actor, timestamp, and IP.",
      "Real-Time Notifications: Powered by Socket.IO for low-stock alerts, approvals, and billing/subscription updates."
    ]
  }
};

export const SOFTWARE_TOPIC_KEYS = Object.keys(SOFTWARE_TOPICS);
