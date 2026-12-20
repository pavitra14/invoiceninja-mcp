import { z } from "zod";
import { BLOCKED_PATHS } from "../../invoiceninja/constants.js";
import { compact, defineTool, fileResult, jsonResult } from "../tool.js";

/** Normalises and checks a path for api_request. Returns an error message, or the clean path. */
export function checkApiPath(method: string, path: string): { ok: true; path: string } | { ok: false; error: string } {
  const p = path
    .trim()
    .replace(/^\/+/, "")
    .replace(/^api\/v1\//, "");
  if (!p || /(^|\/)\.\.?(\/|$)|:\/\/|[?#\\%\s]/.test(p) || !/^[A-Za-z0-9_\-/.]+$/.test(p)) {
    return {
      ok: false,
      error: "path must be a plain relative API path such as 'invoices/abc123' (put query values in query).",
    };
  }
  if (BLOCKED_PATHS.some((re) => re.test(p)))
    return {
      ok: false,
      error: "That endpoint is refused by this server (sign-in, licensing, self-update and API tokens).",
    };
  if (method === "DELETE" && /^companies(\/|$)/.test(p))
    return { ok: false, error: "Deleting the company is refused by this server." };
  return { ok: true, path: p };
}

export const advancedTools = [
  defineTool({
    name: "api_request",
    title: "Call any API endpoint",
    category: "Advanced",
    description:
      "Call any Invoice Ninja v5 API endpoint directly, for what the other tools don't cover (e.g. invoices/{id}/payment_schedule, invoices/update_reminders, bank_integrations/refresh_accounts, templates, preview, export, import, settings). path is relative to /api/v1, e.g. 'invoices/abc123'. Sign-in, logout, self-update, licensing and API-token endpoints are refused. Reference: https://api-docs.invoicing.co",
    destructive: true,
    external: true,
    input: {
      method: z.enum(["GET", "POST", "PUT", "DELETE"]),
      path: z.string().min(1).max(300),
      query: z.record(z.string(), z.string()).optional(),
      body: z.any().optional(),
    },
    async handler({ method, path, query, body }, { client }) {
      const chk = checkApiPath(method, path);
      if (!chk.ok) throw new Error(chk.error);
      const r = await client.raw(method, chk.path, { query, body });
      if (r.isFile) return fileResult(r.buf, r.mime, `${chk.path.replace(/\//g, "-")}.${r.ext}`, "File");
      return jsonResult(compact(r.json ?? r.text), `${method} ${chk.path} -> ${r.status}`);
    },
  }),
];
