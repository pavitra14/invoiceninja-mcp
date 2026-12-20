/**
 * Regenerates src/data/fields.json (the entity_fields tool's reference) from Invoice Ninja's
 * official OpenAPI spec.
 *   npm run fields:generate                       downloads the spec from GitHub (v5-stable)
 *   npm run fields:generate -- ./api-docs.yaml    uses a local copy
 */
import { readFileSync, writeFileSync } from "node:fs";
import { parse } from "yaml";

const SPEC_URL = "https://raw.githubusercontent.com/invoiceninja/invoiceninja/v5-stable/openapi/api-docs.yaml";

const ENTITY_SCHEMAS: Record<string, string> = {
  clients: "Client",
  client_contacts: "ClientContact",
  products: "Product",
  invoices: "Invoice",
  invoice_items: "InvoiceItem",
  recurring_invoices: "RecurringInvoice",
  quotes: "Quote",
  recurring_quotes: "RecurringQuote",
  credits: "Credit",
  payments: "Payment",
  projects: "Project",
  tasks: "Task",
  task_statuses: "TaskStatus",
  task_schedulers: "TaskScheduler",
  expenses: "Expense",
  recurring_expenses: "RecurringExpense",
  expense_categories: "ExpenseCategory",
  vendors: "Vendor",
  vendor_contacts: "VendorContact",
  purchase_orders: "PurchaseOrder",
  documents: "Document",
  tax_rates: "TaxRate",
  payment_terms: "PaymentTerm",
  designs: "Design",
  group_settings: "GroupSetting",
  subscriptions: "Subscription",
  webhooks: "Webhook",
  company_gateways: "CompanyGateway",
  bank_integrations: "BankIntegration",
  bank_transactions: "BankTransaction",
  bank_transaction_rules: "BankTransactionRule",
  tags: "Tag",
  locations: "Location",
  users: "User",
  companies: "Company",
  company_settings: "CompanySettings",
  client_settings: "ClientSettings",
  activities: "Activity",
  system_logs: "SystemLog",
  client_gateway_tokens: "ClientGatewayToken",
};

type Node = Record<string, any>;

async function loadSpec(): Promise<Node> {
  const local = process.argv[2];
  const text = local ? readFileSync(local, "utf8") : await (await fetch(SPEC_URL)).text();
  return parse(text) as Node;
}

const spec = await loadSpec();
const resolve = (n: any): Node => {
  let cur = n;
  while (cur && typeof cur === "object" && "$ref" in cur) {
    cur = String(cur.$ref)
      .replace(/^#\//, "")
      .split("/")
      .reduce((o: any, k: string) => o?.[k], spec);
  }
  return cur ?? {};
};

function fields(schemaName: string): Record<string, string> {
  const sch = resolve(spec.components.schemas[schemaName]);
  const props: Record<string, any> = { ...(sch.properties ?? {}) };
  for (const part of sch.allOf ?? []) Object.assign(props, resolve(part).properties ?? {});
  const out: Record<string, string> = {};
  for (const [k, raw] of Object.entries(props)) {
    const v = resolve(raw);
    if (v.readOnly) continue;
    let type: string = v.type ?? (v.properties ? "object" : "");
    if (type === "array") {
      const ref = v.items?.$ref as string | undefined;
      type = `array<${ref ? ref.split("/").pop() : (resolve(v.items).type ?? "")}>`;
    }
    const desc = String(v.description ?? "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 160);
    out[k] = `${type}${v.enum ? ` one of ${JSON.stringify(v.enum)}` : ""}${desc ? ` — ${desc}` : ""}`;
  }
  return out;
}

const result: Record<string, Record<string, string>> = {};
for (const [entity, schema] of Object.entries(ENTITY_SCHEMAS)) {
  if (spec.components?.schemas?.[schema]) result[entity] = fields(schema);
  else console.warn(`Schema ${schema} not found in the spec; skipping ${entity}`);
}
writeFileSync(
  new URL("../src/data/fields.json", import.meta.url),
  JSON.stringify(result, null, 0).replace(/},"/g, '},\n"') + "\n",
);
console.log(`Wrote src/data/fields.json (${Object.keys(result).length} entities).`);
