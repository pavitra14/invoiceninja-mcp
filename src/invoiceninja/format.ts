import type { FieldMapping } from "../config.js";
import { INVOICE_STATUS, PAYMENT_STATUS, QUOTE_STATUS } from "./constants.js";

/** Compact, model-friendly views of Invoice Ninja records for the workflow tools. */
type Rec = Record<string, any>;

export const truthy = (v: unknown) =>
  ["1", "true", "yes", "y", "deployed"].includes(
    String(v ?? "")
      .trim()
      .toLowerCase(),
  );
const opt = <T>(v: T) => (v === "" || v === null ? undefined : v);

export function fmtClient(c: Rec) {
  return {
    id: c.id,
    name: c.display_name || c.name,
    number: opt(c.number),
    contacts: (c.contacts ?? []).map((x: Rec) => ({
      id: x.id,
      name: [x.first_name, x.last_name].filter(Boolean).join(" "),
      email: opt(x.email),
      phone: opt(x.phone),
    })),
    website: opt(c.website),
    balance: c.balance,
    paid_to_date: c.paid_to_date,
    notes: opt(c.private_notes),
    archived: Boolean(c.archived_at),
  };
}

export function fmtProject(p: Rec, f: FieldMapping) {
  return {
    id: p.id,
    number: opt(p.number),
    name: p.name,
    client_id: p.client_id,
    status: opt(p[f.projectStatus]),
    deployed: p[f.projectDeployed] ? truthy(p[f.projectDeployed]) : undefined,
    deployed_url: opt(p[f.projectDeployedUrl]),
    budgeted_hours: p.budgeted_hours,
    budgeted_amount: opt(p.budgeted_amount),
    task_rate: p.task_rate,
    due_date: opt(p.due_date),
    current_hours: p.current_hours,
    notes: opt(p.private_notes),
    public_notes: opt(p.public_notes),
    archived: Boolean(p.archived_at),
  };
}

export function taskHours(t: Rec): number | undefined {
  try {
    const log = JSON.parse(t.time_log || "[]") as [number, number?][];
    const nowSec = Math.floor(Date.now() / 1000);
    const sec = log.reduce((s, [a, b]) => s + ((b || nowSec) - a), 0);
    return Math.round((sec / 3600) * 100) / 100;
  } catch {
    return undefined;
  }
}

export function fmtTask(t: Rec, f: FieldMapping, statuses: Rec[]) {
  const st = statuses.find((s) => s.id === t.status_id);
  return {
    id: t.id,
    number: t.number,
    description: t.description,
    project_id: opt(t.project_id),
    client_id: opt(t.client_id),
    status: st?.name ?? opt(t.status_id),
    status_id: opt(t.status_id),
    deployed: t[f.iterationDeployed] ? truthy(t[f.iterationDeployed]) : undefined,
    deployed_url: opt(t[f.iterationDeployedUrl]),
    rate: t.rate,
    hours: taskHours(t),
    timer_running: Boolean(t.is_running),
    due_date: opt(t.due_date),
    invoiced: Boolean(t.invoice_id),
    invoice_id: opt(t.invoice_id),
    archived: Boolean(t.archived_at),
  };
}

const fmtItems = (items: Rec[] | undefined) =>
  (items ?? []).map((i) => ({
    item: opt(i.product_key),
    description: i.notes,
    quantity: i.quantity,
    cost: i.cost,
    total: i.line_total,
  }));

export function fmtQuote(q: Rec, f: FieldMapping) {
  return {
    id: q.id,
    number: q.number,
    client_id: q.client_id,
    project_id: opt(q.project_id),
    iteration_id: opt(q[f.quoteIteration]),
    status: QUOTE_STATUS[String(q.status_id)] ?? q.status_id,
    date: q.date,
    valid_until: opt(q.due_date),
    amount: q.amount,
    invoice_id: opt(q.invoice_id),
    items: fmtItems(q.line_items),
    public_notes: opt(q.public_notes),
    link: q.invitations?.[0]?.link,
    archived: Boolean(q.archived_at),
  };
}

export const isOverdue = (i: Rec) =>
  Boolean(
    i.due_date &&
    Number(i.balance) > 0 &&
    ["2", "3"].includes(String(i.status_id)) &&
    i.due_date < new Date().toISOString().slice(0, 10),
  );

export function fmtInvoice(i: Rec, f: FieldMapping) {
  return {
    id: i.id,
    number: i.number,
    client_id: i.client_id,
    project_id: opt(i.project_id),
    iteration_id: opt(i[f.invoiceIteration]),
    status: INVOICE_STATUS[String(i.status_id)] ?? i.status_id,
    paid: String(i.status_id) === "4",
    date: i.date,
    due_date: opt(i.due_date),
    overdue: isOverdue(i),
    amount: i.amount,
    balance_due: i.balance,
    paid_to_date: i.paid_to_date,
    items: fmtItems(i.line_items),
    link: i.invitations?.[0]?.link,
    archived: Boolean(i.archived_at),
  };
}

export function fmtPayment(p: Rec) {
  return {
    id: p.id,
    number: p.number,
    client_id: p.client_id,
    amount: p.amount,
    refunded: p.refunded,
    date: p.date,
    reference: opt(p.transaction_reference),
    status: PAYMENT_STATUS[String(p.status_id)] ?? p.status_id,
    invoices: (p.paymentables ?? []).map((x: Rec) => ({ invoice_id: x.invoice_id, amount: x.amount })),
  };
}
