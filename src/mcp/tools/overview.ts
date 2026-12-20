import { QUOTE_STATUS } from "../../invoiceninja/constants.js";
import { fmtInvoice, fmtProject } from "../../invoiceninja/format.js";
import { defineTool, jsonResult } from "../tool.js";

const round = (n: number) => Math.round(n * 100) / 100;

export const overviewTools = [
  defineTool({
    name: "dashboard",
    title: "Business dashboard",
    category: "Overview",
    description:
      "Overview of the business: active projects with status and deployed state, open quotes, draft, unpaid and overdue invoices, and totals outstanding and overdue.",
    readOnly: true,
    input: {},
    async handler(_a, { client, config }) {
      const f = config.fields;
      const [clients, projects, quotes, invoices] = await Promise.all([
        client.list("clients"),
        client.list("projects"),
        client.list("quotes", { client_status: "draft,sent,approved" }),
        client.list("invoices", { client_status: "unpaid,overdue" }),
      ]);
      const name = Object.fromEntries(clients.map((c) => [c.id, c.display_name || c.name]));
      const all = invoices.map((i) => fmtInvoice(i, f));
      const unpaid = all.filter(
        (i) => Number(i.balance_due) > 0 && !["draft", "cancelled", "reversed"].includes(String(i.status)),
      );
      return jsonResult({
        projects: projects.map((p) => ({ ...fmtProject(p, f), client: name[p.client_id] })),
        open_quotes: quotes.map((q) => ({
          id: q.id,
          number: q.number,
          client: name[q.client_id],
          project_id: q.project_id || undefined,
          status: QUOTE_STATUS[String(q.status_id)],
          amount: q.amount,
        })),
        unpaid_invoices: unpaid.map((i) => ({
          id: i.id,
          number: i.number,
          client: name[i.client_id],
          project_id: i.project_id,
          status: i.status,
          due_date: i.due_date,
          overdue: i.overdue,
          balance_due: i.balance_due,
        })),
        draft_invoices: all
          .filter((i) => i.status === "draft")
          .map((i) => ({ id: i.id, number: i.number, client: name[i.client_id], amount: i.amount })),
        total_outstanding: round(unpaid.reduce((s, i) => s + Number(i.balance_due ?? 0), 0)),
        total_overdue: round(unpaid.filter((i) => i.overdue).reduce((s, i) => s + Number(i.balance_due ?? 0), 0)),
      });
    },
  }),
  defineTool({
    name: "setup_custom_fields",
    title: "Label the custom fields",
    category: "Overview",
    description:
      "One-time setup: label the Invoice Ninja custom fields this server uses (project Status, Deployed, Deployed URL; iteration Deployed, Deployed URL; quote and invoice Iteration) so they show in the Invoice Ninja web app. Safe to run again.",
    input: {},
    async handler(_a, { client, config }) {
      const f = config.fields;
      const companies = await client.get("companies");
      const company = (companies.data ?? [])[0];
      if (!company) throw new Error("No company found for this API token.");
      const slot = (prefix: string, field: string) => `${prefix}${field.slice(-1)}`; // custom_value2 -> project2
      const custom_fields = {
        ...(company.custom_fields ?? {}),
        [slot("project", f.projectStatus)]: `Status|${config.projectStatuses.join(",")}`,
        [slot("project", f.projectDeployed)]: "Deployed|switch",
        [slot("project", f.projectDeployedUrl)]: "Deployed URL",
        [slot("task", f.iterationDeployed)]: "Deployed|switch",
        [slot("task", f.iterationDeployedUrl)]: "Deployed URL",
        [slot("quote", f.quoteIteration)]: "Iteration",
        [slot("invoice", f.invoiceIteration)]: "Iteration",
      };
      await client.json("PUT", `companies/${company.id}`, { body: { ...company, custom_fields } });
      return jsonResult({ done: true, custom_fields });
    },
  }),
];
