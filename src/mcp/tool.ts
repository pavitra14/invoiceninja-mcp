import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z, type ZodRawShape } from "zod";
import type { Config } from "../config.js";
import type { InvoiceNinjaClient } from "../invoiceninja/client.js";

export interface ToolContext {
  client: InvoiceNinjaClient;
  config: Config;
}

export type ToolCategory =
  | "Overview"
  | "Clients"
  | "Projects & iterations"
  | "Quotes"
  | "Invoices & payments"
  | "Records (any entity)"
  | "Email"
  | "Files & documents"
  | "Reports & insights"
  | "Advanced";

export interface ToolDefinition<S extends ZodRawShape = ZodRawShape> {
  name: string;
  title: string;
  category: ToolCategory;
  description: string;
  input: S;
  /** Only reads data. Read-only tools stay available when READ_ONLY=true. */
  readOnly?: boolean;
  /** Can delete or irreversibly change data. */
  destructive?: boolean;
  /** Reaches people or systems outside Invoice Ninja (emails a client, charges a card). */
  external?: boolean;
  handler: (args: z.objectOutputType<S, z.ZodTypeAny>, ctx: ToolContext) => Promise<CallToolResult>;
}

/** Identity helper that keeps the argument types of each tool's handler. */
export function defineTool<S extends ZodRawShape>(def: ToolDefinition<S>): ToolDefinition<S> {
  return def;
}

// ---------- result helpers ----------
export const MAX_TEXT = 90_000;

/** Drops null, empty strings, empty arrays and empty objects, recursively. */
export function compact<T>(v: T): T {
  if (Array.isArray(v)) return v.map(compact) as T;
  if (v && typeof v === "object") {
    const o: Record<string, unknown> = {};
    for (const [k, raw] of Object.entries(v as Record<string, unknown>)) {
      if (raw === null || raw === undefined || raw === "") continue;
      const x = compact(raw);
      if (Array.isArray(x) && !x.length) continue;
      if (x && typeof x === "object" && !Array.isArray(x) && !Object.keys(x).length) continue;
      o[k] = x;
    }
    return o as T;
  }
  return v;
}

export function jsonResult(data: unknown, note?: string): CallToolResult {
  let text = typeof data === "string" ? data : JSON.stringify(data, null, 1);
  if (text.length > MAX_TEXT)
    text = `${text.slice(0, MAX_TEXT)}\n... [cut at ${MAX_TEXT} characters; narrow the query or page through results]`;
  return { content: [{ type: "text", text: note ? `${note}\n${text}` : text }] };
}

export const MAX_FILE_BYTES = 8 * 1024 * 1024;
export function fileResult(buf: Buffer, mime: string, name: string, label = "File"): CallToolResult {
  const content: CallToolResult["content"] = [
    { type: "text", text: `${label}: ${name} (${mime}, ${buf.length} bytes)` },
  ];
  if (buf.length <= MAX_FILE_BYTES) {
    content.push({
      type: "resource",
      resource: {
        uri: `invoiceninja://file/${encodeURIComponent(name)}`,
        mimeType: mime,
        blob: buf.toString("base64"),
      },
    });
  } else {
    content.push({ type: "text", text: `The file is over ${MAX_FILE_BYTES / 1024 / 1024} MB, so it is not attached.` });
  }
  return { content };
}

export function errorResult(e: unknown): CallToolResult {
  return { isError: true, content: [{ type: "text", text: e instanceof Error ? e.message : String(e) }] };
}

// ---------- shared schemas ----------
export const hashedId = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/, "an Invoice Ninja hashed id");
export const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "a date as YYYY-MM-DD");

export const lineItem = z.object({
  description: z.string().describe("What the line is for"),
  cost: z.number().describe("Unit price"),
  quantity: z.number().default(1),
  item: z.string().optional().describe("Short item name / product key"),
});
export const toLineItems = (items: z.infer<typeof lineItem>[]) =>
  items.map((i) => ({
    product_key: i.item ?? "",
    notes: i.description,
    cost: i.cost,
    quantity: i.quantity ?? 1,
    type_id: "1",
  }));

export function deepMerge(a: unknown, b: unknown): unknown {
  const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);
  if (!isObj(a) || !isObj(b)) return b;
  const out: Record<string, unknown> = { ...a };
  for (const [k, v] of Object.entries(b)) out[k] = k in a ? deepMerge(a[k], v) : v;
  return out;
}

export const today = () => new Date().toISOString().slice(0, 10);
