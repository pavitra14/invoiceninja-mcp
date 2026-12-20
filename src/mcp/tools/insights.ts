import { setTimeout as sleep } from "node:timers/promises";
import { z } from "zod";
import { CHARTS, DATE_RANGES, REPORTS } from "../../invoiceninja/constants.js";
import { compact, defineTool, fileResult, isoDate, jsonResult } from "../tool.js";

export const insightTools = [
  defineTool({
    name: "run_report",
    title: "Run a report",
    category: "Reports & insights",
    description: `Run an Invoice Ninja report and return its rows. Reports: ${REPORTS.join(", ")}.`,
    readOnly: true,
    input: {
      report: z.enum(REPORTS),
      date_range: z.enum(DATE_RANGES).default("this_year"),
      start_date: isoDate.optional().describe("With date_range custom"),
      end_date: isoDate.optional(),
      date_key: z.string().optional().describe("Date column to filter on, e.g. date or due_date"),
      report_keys: z.array(z.string()).optional().describe("Columns to include; empty for the default set"),
      extra: z
        .record(z.string(), z.any())
        .optional()
        .describe("Other report options, e.g. {client_id:'...', status:'paid'}"),
    },
    async handler(a, { client }) {
      const body = {
        date_range: a.date_range,
        start_date: a.start_date,
        end_date: a.end_date,
        date_key: a.date_key,
        report_keys: a.report_keys ?? [],
        send_email: false,
        ...(a.extra ?? {}),
      };
      const first = await client.raw("POST", `reports/${a.report}`, { body });
      if (first.isFile) return fileResult(first.buf, first.mime, `${a.report}.${first.ext}`, "Report");
      const hash: string | undefined = first.json?.hash;
      if (!hash) return jsonResult(compact(first.json ?? first.text), `Report ${a.report}`);
      for (let n = 0; n < 15; n++) {
        await sleep(2000);
        const r = await client.raw("POST", `reports/preview/${hash}`, { okStatuses: [404, 409] });
        if (r.status === 404 || r.status === 409 || (!r.isFile && /working/i.test(String(r.json?.message ?? ""))))
          continue;
        if (r.isFile) return fileResult(r.buf, r.mime, `${a.report}.${r.ext}`, "Report");
        return jsonResult(compact(r.json ?? r.text), `Report ${a.report}`);
      }
      return jsonResult({
        hash,
        note: "The report is still being prepared. Fetch it shortly with api_request POST reports/preview/<hash>.",
      });
    },
  }),
  defineTool({
    name: "chart_data",
    title: "Dashboard figures",
    category: "Reports & insights",
    description: `Dashboard figures: totals, summaries, analytics, cash-flow forecast, client payment analytics, project analytics and burn-up. Charts: ${CHARTS.join(", ")}.`,
    readOnly: true,
    input: {
      chart: z.enum(CHARTS),
      date_range: z.enum(DATE_RANGES).default("this_year"),
      start_date: isoDate.optional(),
      end_date: isoDate.optional(),
      project_id: z.string().optional().describe("Needed for project_analytics and project_burnup"),
      extra: z
        .record(z.string(), z.any())
        .optional()
        .describe("e.g. {bucket_type:'monthly', include_drafts:false} for cashflow_forecast"),
    },
    async handler(a, { client }) {
      const isProject = a.chart.startsWith("project_");
      if (isProject && !a.project_id) throw new Error("project_id is required for this chart.");
      const path = isProject ? `charts/${a.chart}/${a.project_id}` : `charts/${a.chart}`;
      return jsonResult(
        compact(
          await client.json("POST", path, {
            body: { date_range: a.date_range, start_date: a.start_date, end_date: a.end_date, ...(a.extra ?? {}) },
          }),
        ),
      );
    },
  }),
  defineTool({
    name: "search",
    title: "Search everything",
    category: "Reports & insights",
    description:
      "Search across all Invoice Ninja records: clients, contacts, invoices, quotes, projects, tasks and more.",
    readOnly: true,
    input: { query: z.string().min(1) },
    async handler({ query }, { client }) {
      return jsonResult(compact(await client.json("POST", "search", { body: { search: query } })));
    },
  }),
  defineTool({
    name: "activity_log",
    title: "Activity log",
    category: "Reports & insights",
    description: "Activity history: the latest activity across the account, or the history of one record.",
    readOnly: true,
    input: {
      entity: z
        .enum([
          "invoice",
          "quote",
          "credit",
          "client",
          "payment",
          "project",
          "task",
          "expense",
          "vendor",
          "purchase_order",
          "recurring_invoice",
        ])
        .optional(),
      entity_id: z.string().optional(),
      per_page: z.number().int().min(1).max(200).default(50),
    },
    async handler({ entity, entity_id, per_page }, { client }) {
      const r =
        entity && entity_id
          ? await client.json("POST", "activities/entity", { body: { entity, entity_id } })
          : await client.get("activities", { per_page, rows: per_page });
      return jsonResult(compact(r.data ?? r));
    },
  }),
  defineTool({
    name: "statics",
    title: "Reference data",
    category: "Reports & insights",
    description:
      "Reference data: currencies, countries, languages, payment types, industries, sizes, timezones, date formats, gateways and more. Without section it lists the section names.",
    readOnly: true,
    input: { section: z.string().optional() },
    async handler({ section }, { client }) {
      const r = await client.get<Record<string, unknown>>("statics");
      if (!section) return jsonResult(Object.keys(r));
      if (!(section in r)) throw new Error(`Unknown section. Sections: ${Object.keys(r).join(", ")}`);
      return jsonResult(r[section]);
    },
  }),
];
