import { z } from "zod";
import type { InvoiceNinjaClient } from "../../invoiceninja/client.js";
import { fmtInvoice, fmtProject, fmtQuote, fmtTask } from "../../invoiceninja/format.js";
import { defineTool, hashedId, isoDate, jsonResult } from "../tool.js";

const statusCache = new WeakMap<InvoiceNinjaClient, { at: number; rows: any[] }>();
export async function taskStatuses(client: InvoiceNinjaClient): Promise<any[]> {
  const hit = statusCache.get(client);
  if (hit && Date.now() - hit.at < 5 * 60_000) return hit.rows;
  const rows = await client.list("task_statuses");
  statusCache.set(client, { at: Date.now(), rows });
  return rows;
}
async function resolveStatus(client: InvoiceNinjaClient, status?: string) {
  if (!status) return undefined;
  const all = await taskStatuses(client);
  const s = all.find((x) => x.id === status || String(x.name).toLowerCase() === status.toLowerCase());
  if (!s) throw new Error(`Unknown iteration status "${status}". Known: ${all.map((x) => x.name).join(", ")}`);
  return s.id as string;
}

export const projectTools = [
  defineTool({
    name: "list_projects",
    title: "List projects",
    category: "Projects & iterations",
    description: "List projects with their status, deployed state, budget and hours. Filter by client or name.",
    readOnly: true,
    input: {
      client_id: z.string().optional(),
      search: z.string().optional(),
      include_archived: z.boolean().default(false),
    },
    async handler({ client_id, search, include_archived }, { client, config }) {
      let rows = await client.list("projects", {
        client_id,
        filter: search,
        status: include_archived ? "active,archived" : "active",
      });
      if (client_id) rows = rows.filter((p) => p.client_id === client_id);
      return jsonResult(rows.map((p) => fmtProject(p, config.fields)));
    },
  }),
  defineTool({
    name: "create_project",
    title: "Create a project",
    category: "Projects & iterations",
    description: "Create a project for a client, with status and deployed state kept in the configured custom fields.",
    input: {
      client_id: hashedId,
      name: z.string().min(1),
      status: z.string().optional().describe("Project status, e.g. one of the configured PROJECT_STATUSES"),
      deployed: z.boolean().optional(),
      deployed_url: z.string().optional(),
      budgeted_hours: z.number().optional(),
      budgeted_amount: z.number().optional(),
      task_rate: z.number().optional().describe("Hourly rate"),
      due_date: isoDate.optional(),
      notes: z.string().optional().describe("Private notes"),
    },
    async handler(a, { client, config }) {
      const f = config.fields;
      const body: Record<string, unknown> = {
        client_id: a.client_id,
        name: a.name,
        budgeted_hours: a.budgeted_hours,
        budgeted_amount: a.budgeted_amount,
        task_rate: a.task_rate,
        due_date: a.due_date,
        private_notes: a.notes,
        [f.projectStatus]: a.status ?? "",
        [f.projectDeployed]: a.deployed === undefined ? "" : a.deployed ? "1" : "0",
        [f.projectDeployedUrl]: a.deployed_url ?? "",
      };
      return jsonResult(fmtProject((await client.json("POST", "projects", { body })).data, f));
    },
  }),
  defineTool({
    name: "update_project",
    title: "Update a project",
    category: "Projects & iterations",
    description: "Update a project's name, status, deployed state, deployed URL, budget, rate, due date or notes.",
    input: {
      id: hashedId,
      name: z.string().optional(),
      status: z.string().optional(),
      deployed: z.boolean().optional(),
      deployed_url: z.string().optional(),
      budgeted_hours: z.number().optional(),
      budgeted_amount: z.number().optional(),
      task_rate: z.number().optional(),
      due_date: isoDate.optional(),
      notes: z.string().optional(),
    },
    async handler(a, { client, config }) {
      const f = config.fields;
      const body = { ...(await client.one(`projects/${a.id}`)) };
      if (a.name !== undefined) body.name = a.name;
      if (a.status !== undefined) body[f.projectStatus] = a.status;
      if (a.deployed !== undefined) body[f.projectDeployed] = a.deployed ? "1" : "0";
      if (a.deployed_url !== undefined) body[f.projectDeployedUrl] = a.deployed_url;
      for (const k of ["budgeted_hours", "budgeted_amount", "task_rate", "due_date"] as const)
        if (a[k] !== undefined) body[k] = a[k];
      if (a.notes !== undefined) body.private_notes = a.notes;
      return jsonResult(fmtProject((await client.json("PUT", `projects/${a.id}`, { body })).data, f));
    },
  }),
  defineTool({
    name: "project_summary",
    title: "Project summary",
    category: "Projects & iterations",
    description:
      "Everything about one project: client, status, deployed state, iterations, quotes, invoices, and totals quoted, invoiced, paid and outstanding.",
    readOnly: true,
    input: { id: hashedId },
    async handler({ id }, { client, config }) {
      const f = config.fields;
      const p = await client.one(`projects/${id}`);
      const [cl, tasks, quotes, invoices, statuses] = await Promise.all([
        client.one(`clients/${p.client_id}`).catch(() => null),
        client.list("tasks", { project_tasks: id, status: "active,archived" }),
        client.list("quotes", { client_id: p.client_id, status: "active,archived" }),
        client.list("invoices", { client_id: p.client_id, status: "active,archived" }),
        taskStatuses(client),
      ]);
      const pq = quotes.filter((q) => q.project_id === id).map((q) => fmtQuote(q, f));
      const pi = invoices.filter((i) => i.project_id === id).map((i) => fmtInvoice(i, f));
      const billable = pi.filter((i) => !["draft", "cancelled", "reversed"].includes(String(i.status)));
      const sum = (xs: any[], k: string) => Math.round(xs.reduce((s, x) => s + Number(x[k] ?? 0), 0) * 100) / 100;
      return jsonResult({
        project: fmtProject(p, f),
        client: cl ? { id: cl.id, name: cl.display_name || cl.name } : p.client_id,
        iterations: tasks.filter((t) => t.project_id === id).map((t) => fmtTask(t, f, statuses)),
        quotes: pq,
        invoices: pi,
        totals: {
          quoted: sum(
            pq.filter((q) => q.status !== "expired"),
            "amount",
          ),
          invoiced: sum(billable, "amount"),
          paid: sum(billable, "paid_to_date"),
          outstanding: sum(billable, "balance_due"),
        },
      });
    },
  }),
  defineTool({
    name: "list_iteration_statuses",
    title: "List iteration statuses",
    category: "Projects & iterations",
    description:
      "List the statuses an iteration can have (Invoice Ninja task statuses, e.g. Backlog, Ready to do, In progress, Done).",
    readOnly: true,
    input: {},
    async handler(_a, { client }) {
      return jsonResult((await taskStatuses(client)).map((s) => ({ id: s.id, name: s.name })));
    },
  }),
  defineTool({
    name: "list_iterations",
    title: "List iterations",
    category: "Projects & iterations",
    description:
      "List iterations (Invoice Ninja tasks) with status, deployed state, hours, timer state and whether they're invoiced. Filter by project or client.",
    readOnly: true,
    input: {
      project_id: z.string().optional(),
      client_id: z.string().optional(),
      include_archived: z.boolean().default(false),
    },
    async handler({ project_id, client_id, include_archived }, { client, config }) {
      let rows = await client.list("tasks", {
        project_tasks: project_id,
        client_id,
        status: include_archived ? "active,archived" : "active",
      });
      if (project_id) rows = rows.filter((t) => t.project_id === project_id);
      if (client_id) rows = rows.filter((t) => t.client_id === client_id);
      const statuses = await taskStatuses(client);
      return jsonResult(rows.map((t) => fmtTask(t, config.fields, statuses)));
    },
  }),
  defineTool({
    name: "create_iteration",
    title: "Create an iteration",
    category: "Projects & iterations",
    description: "Create an iteration (a round of work or a change request) under a project.",
    input: {
      project_id: hashedId,
      description: z.string().min(1).describe("What this iteration covers"),
      status: z.string().optional().describe("Status name or id, see list_iteration_statuses"),
      rate: z.number().optional().describe("Hourly rate, if different from the project's"),
      due_date: isoDate.optional(),
    },
    async handler(a, { client, config }) {
      const p = await client.one(`projects/${a.project_id}`);
      const body = {
        project_id: a.project_id,
        client_id: p.client_id,
        description: a.description,
        rate: a.rate,
        due_date: a.due_date,
        status_id: await resolveStatus(client, a.status),
        [config.fields.iterationDeployed]: "0",
      };
      return jsonResult(
        fmtTask((await client.json("POST", "tasks", { body })).data, config.fields, await taskStatuses(client)),
      );
    },
  }),
  defineTool({
    name: "update_iteration",
    title: "Update an iteration",
    category: "Projects & iterations",
    description: "Update an iteration's description, status, deployed state, deployed URL, rate or due date.",
    input: {
      id: hashedId,
      description: z.string().optional(),
      status: z.string().optional(),
      deployed: z.boolean().optional(),
      deployed_url: z.string().optional(),
      rate: z.number().optional(),
      due_date: isoDate.optional(),
    },
    async handler(a, { client, config }) {
      const f = config.fields;
      const body = { ...(await client.one(`tasks/${a.id}`)) };
      if (a.description !== undefined) body.description = a.description;
      if (a.status !== undefined) body.status_id = await resolveStatus(client, a.status);
      if (a.deployed !== undefined) body[f.iterationDeployed] = a.deployed ? "1" : "0";
      if (a.deployed_url !== undefined) body[f.iterationDeployedUrl] = a.deployed_url;
      if (a.rate !== undefined) body.rate = a.rate;
      if (a.due_date !== undefined) body.due_date = a.due_date;
      return jsonResult(
        fmtTask((await client.json("PUT", `tasks/${a.id}`, { body })).data, f, await taskStatuses(client)),
      );
    },
  }),
  defineTool({
    name: "log_time",
    title: "Log time on an iteration",
    category: "Projects & iterations",
    description:
      "Add time worked to an iteration. To run a live timer instead, use bulk_action on tasks with start or stop.",
    input: {
      id: hashedId,
      hours: z.number().positive().max(24),
      date: isoDate.optional().describe("Default today"),
      note: z.string().optional(),
      billable: z.boolean().default(true),
    },
    async handler({ id, hours, date, note, billable }, { client, config }) {
      const cur = await client.one(`tasks/${id}`);
      let log: unknown[];
      try {
        log = JSON.parse(cur.time_log || "[]");
      } catch {
        log = [];
      }
      const secs = Math.round(hours * 3600);
      const start = date
        ? Math.floor(new Date(`${date}T09:00:00Z`).getTime() / 1000)
        : Math.floor(Date.now() / 1000) - secs;
      log.push([start, start + secs, note ?? "", billable]);
      const updated = (await client.json("PUT", `tasks/${id}`, { body: { ...cur, time_log: JSON.stringify(log) } }))
        .data;
      return jsonResult(fmtTask(updated, config.fields, await taskStatuses(client)));
    },
  }),
];
