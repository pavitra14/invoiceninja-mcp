/** Invoice Ninja v5 constants used by the tools. Sources: the official OpenAPI spec. */

export const INVOICE_STATUS: Record<string, string> = {
  "1": "draft",
  "2": "sent",
  "3": "partially paid",
  "4": "paid",
  "5": "cancelled",
  "6": "reversed",
};
export const QUOTE_STATUS: Record<string, string> = {
  "1": "draft",
  "2": "sent",
  "3": "approved",
  "4": "converted",
  "-1": "expired",
};
export const CREDIT_STATUS: Record<string, string> = {
  "1": "draft",
  "2": "sent",
  "3": "partially applied",
  "4": "applied",
};
export const PAYMENT_STATUS: Record<string, string> = {
  "1": "pending",
  "2": "voided",
  "3": "failed",
  "4": "completed",
  "5": "partially refunded",
  "6": "refunded",
};

/** Resources reachable through the generic record tools (path segment under /api/v1). */
export const ENTITIES = [
  "clients",
  "products",
  "invoices",
  "recurring_invoices",
  "quotes",
  "recurring_quotes",
  "credits",
  "payments",
  "projects",
  "tasks",
  "task_statuses",
  "task_schedulers",
  "expenses",
  "recurring_expenses",
  "expense_categories",
  "vendors",
  "purchase_orders",
  "documents",
  "tax_rates",
  "payment_terms",
  "designs",
  "group_settings",
  "subscriptions",
  "webhooks",
  "company_gateways",
  "bank_integrations",
  "bank_transactions",
  "bank_transaction_rules",
  "tags",
  "locations",
  "users",
  "companies",
  "activities",
  "system_logs",
  "client_gateway_tokens",
] as const;
export type Entity = (typeof ENTITIES)[number];
export const READ_ONLY_ENTITIES: ReadonlySet<Entity> = new Set(["activities", "system_logs"]);

export const BULK_ACTIONS: Partial<Record<Entity | "_default", string>> = {
  _default: "archive, restore, delete",
  invoices:
    "archive, restore, delete, mark_sent, mark_paid, cancel, email, send_email (with email_type), auto_bill (charges the client's saved payment method), clone_to_invoice, clone_to_quote, download, bulk_download, bulk_print",
  quotes:
    "archive, restore, delete, mark_sent, approve, convert (to invoice), send_email, email, clone_to_invoice, clone_to_quote, download, bulk_download",
  credits: "archive, restore, delete, mark_sent, mark_paid, clone_to_credit, email, send_email, download",
  recurring_invoices: "archive, restore, delete, start (starts or restarts the schedule), stop, send_now (draft only)",
  recurring_quotes: "archive, restore, delete, start, stop, send_now",
  recurring_expenses: "archive, restore, delete, start, stop",
  purchase_orders:
    "archive, restore, delete, mark_sent, email, send_email, accept, cancel, expense (convert to expense), add_to_inventory, download",
  tasks: "archive, restore, delete, start (start the timer), stop (stop the timer), invoice",
  expenses: "archive, restore, delete, invoice",
  payments: "archive, restore, delete, email",
  products: "archive, restore, delete, set_tax_id (with tax_id)",
  documents: "archive, restore, delete, download",
  bank_transactions: "archive, restore, delete, convert_matched, unlink",
};

/** Bulk actions that contact someone outside or move money. */
export const SENSITIVE_ACTIONS = new Set(["email", "send_email", "auto_bill", "send_now", "bulk_download"]);

export const REPORTS = [
  "invoices",
  "invoice_items",
  "quotes",
  "quote_items",
  "credits",
  "payments",
  "clients",
  "contacts",
  "client_contacts",
  "products",
  "product_sales",
  "profitloss",
  "expenses",
  "tasks",
  "projects",
  "documents",
  "recurring_invoices",
  "recurring_invoice_items",
  "vendors",
  "purchase_orders",
  "purchase_order_items",
  "activities",
  "ar_detail_report",
  "ar_summary_report",
  "client_balance_report",
  "client_sales_report",
  "tax_summary_report",
  "tax_period_report",
  "user_sales_report",
  "locations",
  "client_locations",
] as const;

export const CHARTS = [
  "totals",
  "totals_v2",
  "chart_summary",
  "chart_summary_v2",
  "calculated_fields",
  "entity_totals",
  "analytics_summary",
  "analytics_totals",
  "cashflow_forecast",
  "client_payment_analytics",
  "project_analytics",
  "project_burnup",
] as const;

export const DATE_RANGES = [
  "last7_days",
  "last30_days",
  "last365_days",
  "this_month",
  "last_month",
  "this_quarter",
  "last_quarter",
  "this_year",
  "last_year",
  "all_time",
  "custom",
] as const;

export const EMAIL_TEMPLATES = [
  "email_template_invoice",
  "email_template_quote",
  "email_template_credit",
  "email_template_payment",
  "email_template_payment_partial",
  "email_template_statement",
  "email_template_reminder1",
  "email_template_reminder2",
  "email_template_reminder3",
  "email_template_reminder_endless",
  "email_template_custom1",
  "email_template_custom2",
  "email_template_custom3",
  "email_template_purchase_order",
  "email_quote_template_reminder1",
] as const;

/** Endpoints the raw api_request tool refuses: sign-in/session, self-update, licensing, API tokens, user accounts. */
export const BLOCKED_PATHS = [
  /^login/,
  /^logout/,
  /^refresh/,
  /^self-update/,
  /^claim_license/,
  /^confirm_purchase/,
  /^one_time_token/,
  /^tokens/,
  /^passkeys/,
  /^support/,
  /^user\//,
];
