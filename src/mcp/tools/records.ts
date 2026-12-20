import { readFileSync } from "node:fs";
import { z } from "zod";
import { BULK_ACTIONS, ENTITIES, READ_ONLY_ENTITIES, type Entity } from "../../invoiceninja/constants.js";
import { compact, deepMerge, defineTool, fileResult, hashedId, jsonResult } from "../tool.js";

/** Field reference generated from the official OpenAPI spec by scripts/generate-fields.ts. */
const FIELDS: Record<string, Record<string, string>> = JSON.parse(
  readFileSync(new URL("../../data/fields.json", import.meta.url), "utf8"),
);

const entity = z.enum(ENTITIES);
const writable = z.enum(ENTITIES.filter((e) => !READ_ONLY_ENTITIES.has(e)) as [Entity, ...Entity[]]);
const bulkDoc = Object.entries(BULK_ACTIONS)
  .map(([k, v]) => `${k === "_default" ? "every other entity" : k}: ${v}`)
  .join("; ");

export const recordTools = [
  defineTool({
    name: "entity_fields",
    title: "Field reference",
    category: "Records (any entity)",
    description:
      "Field reference for any Invoice Ninja entity, from the official API spec: each field's name, type and meaning. Check it before create_record or update_record. Also has invoice_items (line items), client_contacts, vendor_contacts, company_settings and client_settings.",
    readOnly: true,
    input: { entity: z.enum(Object.keys(FIELDS) as [string, ...string[]]) },
    async handler({ entity: e }) {
      return jsonResult(FIELDS[e]);
    },
  }),
  defineTool({
    name: "list_records",
    title: "List records",
    category: "Records (any entity)",
    description: `List any Invoice Ninja entity with filters, one page at a time. Entities: ${ENTITIES.join(", ")}.`,
    readOnly: true,
    input: {
      entity,
      search: z.string().optional().describe("Free-text search"),
      status: z.enum(["active", "archived", "deleted", "all"]).default("active"),
      client_id: z.string().optional(),
      vendor_id: z.string().optional(),
      sort: z.string().optional().describe("column|asc or column|desc, e.g. date|desc"),
      page: z.number().int().min(1).default(1),
      per_page: z.number().int().min(1).max(200).default(50),
      include: z.string().optional().describe("Comma-separated child relations, e.g. contacts,documents,activities"),
      query: z
        .record(z.string(), z.string())
        .optional()
        .describe(
          "Any other list filter the API supports, e.g. {client_status:'unpaid,overdue'} for invoices, {project_tasks:'<project id>'} for tasks, {date_range:'2026-01-01,2026-03-31'}",
        ),
    },
    async handler(a, { client }) {
      const status = a.status === "all" ? "active,archived,deleted" : a.status;
      const r = await client.get(a.entity, {
        filter: a.search,
        status,
        client_id: a.client_id,
        vendor_id: a.vendor_id,
        sort: a.sort,
        page: a.page,
        per_page: a.per_page,
        include: a.include,
        ...(a.query ?? {}),
      });
      const p = r?.meta?.pagination;
      return jsonResult(
        compact(r.data ?? r),
        p ? `${a.entity}: page ${p.current_page} of ${p.total_pages}, ${p.total} in total` : undefined,
      );
    },
  }),
  defineTool({
    name: "get_record",
    title: "Get a record",
    category: "Records (any entity)",
    description: "Get one record of any entity by id, with optional child relations.",
    readOnly: true,
    input: { entity, id: hashedId, include: z.string().optional() },
    async handler({ entity: e, id, include }, { client }) {
      return jsonResult(compact(await client.one(`${e}/${id}`, { include })));
    },
  }),
  defineTool({
    name: "create_record",
    title: "Create a record",
    category: "Records (any entity)",
    description:
      "Create a record of any entity: pass the API fields in data (see entity_fields). Invoices, quotes and credits start as drafts and are not emailed unless query sets send_email.",
    input: {
      entity: writable,
      data: z.record(z.string(), z.any()),
      query: z
        .record(z.string(), z.string())
        .optional()
        .describe("Optional flags, e.g. {mark_sent:'true'}. {send_email:'true'} emails the client."),
    },
    async handler({ entity: e, data, query }, { client }) {
      return jsonResult(compact((await client.json("POST", e, { body: data, query })).data));
    },
  }),
  defineTool({
    name: "update_record",
    title: "Update a record",
    category: "Records (any entity)",
    description:
      "Update a record of any entity. Only the fields in data change: the tool reads the record, merges your fields in (nested objects such as settings merge; arrays such as line_items are replaced) and saves it.",
    input: {
      entity: writable,
      id: hashedId,
      data: z.record(z.string(), z.any()),
      query: z.record(z.string(), z.string()).optional(),
    },
    async handler({ entity: e, id, data, query }, { client }) {
      const cur = await client.one(`${e}/${id}`);
      return jsonResult(compact((await client.json("PUT", `${e}/${id}`, { body: deepMerge(cur, data), query })).data));
    },
  }),
  defineTool({
    name: "bulk_action",
    title: "Run an action on records",
    category: "Records (any entity)",
    description: `Run an action on one or more records (archive, restore, delete, mark paid, start a timer, convert, clone and more). Actions by entity: ${bulkDoc}. Email actions and auto_bill reach or charge the client: only use them after the user approved that exact step.`,
    destructive: true,
    external: true,
    input: {
      entity: writable,
      action: z.string().regex(/^[a-z_]+$/),
      ids: z.array(hashedId).min(1).max(100),
      extra: z
        .record(z.string(), z.any())
        .optional()
        .describe("Extra body fields, e.g. {email_type:'reminder1'} or {tax_id:'1'}"),
    },
    async handler({ entity: e, action, ids, extra }, { client }) {
      const r = await client.raw("POST", `${e}/bulk`, { body: { ...(extra ?? {}), action, ids } });
      if (r.isFile) return fileResult(r.buf, r.mime, `${e}-${action}.${r.ext}`, "Download");
      return jsonResult(compact(r.json?.data ?? r.json ?? r.text), `${action} on ${ids.length} ${e}`);
    },
  }),
];
