// Invoice Ninja MCP server
// Remote MCP (streamable HTTP, stateless) with a small built-in OAuth 2.1 server,
// so it can be added to Claude as a custom connector.
//
// Env:
//   PUBLIC_URL           public origin, default https://crm.pavitra.dev
//   IN_URL               Invoice Ninja base URL, default = PUBLIC_URL
//   IN_API_TOKEN         Invoice Ninja API token (Settings > Account Management > Integrations > API tokens)
//   MCP_LOGIN_PASSWORD   password asked on the connect page (min 12 chars); changing it signs every client out
//   MCP_SIGNING_SECRET   optional extra secret mixed into the token signing key
//   PORT                 default 3000

import crypto from "node:crypto";
import express from "express";
import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";

const PUBLIC_URL = (process.env.PUBLIC_URL || "https://crm.pavitra.dev").replace(/\/+$/, "");
const IN_URL = (process.env.IN_URL || PUBLIC_URL).replace(/\/+$/, "");
const IN_API_TOKEN = process.env.IN_API_TOKEN || "";
const LOGIN_PASSWORD = process.env.MCP_LOGIN_PASSWORD || "";
const PORT = Number(process.env.PORT || 3000);
const MCP_PATH = "/mcp";
const RESOURCE = PUBLIC_URL + MCP_PATH;
const ISSUER = PUBLIC_URL;
const ACCESS_TTL = 60 * 60; // 1 hour
const REFRESH_TTL = 60 * 60 * 24 * 60; // 60 days
const CODE_TTL = 5 * 60;

const passwordReady = LOGIN_PASSWORD.length >= 12;
const signingKey = crypto
  .createHash("sha256")
  .update(`in-mcp-v1|${LOGIN_PASSWORD}|${process.env.MCP_SIGNING_SECRET || ""}`)
  .digest();

// ---------- small signed-token helpers (HMAC, stateless) ----------
const b64u = (buf) => Buffer.from(buf).toString("base64url");
function sign(payload) {
  const body = b64u(JSON.stringify(payload));
  const mac = crypto.createHmac("sha256", signingKey).update(body).digest("base64url");
  return `${body}.${mac}`;
}
function verify(token, type) {
  if (typeof token !== "string" || !token.includes(".")) return null;
  const [body, mac] = token.split(".");
  const want = crypto.createHmac("sha256", signingKey).update(body).digest("base64url");
  const a = Buffer.from(mac || "");
  const b = Buffer.from(want);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  let p;
  try {
    p = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  if (p.t !== type) return null;
  if (typeof p.exp !== "number" || p.exp < Math.floor(Date.now() / 1000)) return null;
  return p;
}
const now = () => Math.floor(Date.now() / 1000);
const sha = (s) => crypto.createHash("sha256").update(String(s)).digest();
function passwordOk(given) {
  if (!passwordReady) return false;
  return crypto.timingSafeEqual(sha(given || ""), sha(LOGIN_PASSWORD));
}
const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

// Single-use auth codes and failed-login throttling (in memory; fine for one instance)
const usedCodes = new Map();
const failures = new Map();
let globalFailures = [];
function tooManyFailures(ip) {
  const t = Date.now();
  globalFailures = globalFailures.filter((x) => t - x < 60 * 60 * 1000);
  const mine = (failures.get(ip) || []).filter((x) => t - x < 15 * 60 * 1000);
  failures.set(ip, mine);
  return mine.length >= 5 || globalFailures.length >= 30;
}
function noteFailure(ip) {
  const t = Date.now();
  failures.set(ip, [...(failures.get(ip) || []), t]);
  globalFailures.push(t);
}
setInterval(() => {
  const t = now();
  for (const [k, exp] of usedCodes) if (exp < t) usedCodes.delete(k);
}, 60 * 1000).unref();

// ---------- Express app ----------
const app = express();
app.set("trust proxy", true);
app.disable("x-powered-by");
app.use(express.json({ limit: "1mb" }));
app.use(express.urlencoded({ extended: false, limit: "64kb" }));
app.use((req, res, next) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type, Mcp-Session-Id, Mcp-Protocol-Version");
  res.setHeader("Access-Control-Expose-Headers", "WWW-Authenticate, Mcp-Session-Id");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
  if (req.method === "OPTIONS") return res.status(204).end();
  next();
});
const clientIp = (req) => req.get("cf-connecting-ip") || req.ip || "unknown";

// ---------- OAuth discovery ----------
const protectedResourceMetadata = () => ({
  resource: RESOURCE,
  authorization_servers: [ISSUER],
  scopes_supported: ["crm"],
  bearer_methods_supported: ["header"],
  resource_name: "Invoice Ninja (crm.pavitra.dev)",
});
const authServerMetadata = () => ({
  issuer: ISSUER,
  authorization_endpoint: `${PUBLIC_URL}${MCP_PATH}/oauth/authorize`,
  token_endpoint: `${PUBLIC_URL}${MCP_PATH}/oauth/token`,
  registration_endpoint: `${PUBLIC_URL}${MCP_PATH}/oauth/register`,
  response_types_supported: ["code"],
  grant_types_supported: ["authorization_code", "refresh_token"],
  code_challenge_methods_supported: ["S256"],
  token_endpoint_auth_methods_supported: ["none", "client_secret_post", "client_secret_basic"],
  scopes_supported: ["crm"],
});
for (const p of [
  "/.well-known/oauth-protected-resource",
  `/.well-known/oauth-protected-resource${MCP_PATH}`,
  `${MCP_PATH}/.well-known/oauth-protected-resource`,
]) {
  app.get(p, (_req, res) => res.json(protectedResourceMetadata()));
}
for (const p of [
  "/.well-known/oauth-authorization-server",
  `/.well-known/oauth-authorization-server${MCP_PATH}`,
  `${MCP_PATH}/.well-known/oauth-authorization-server`,
  `${MCP_PATH}/.well-known/openid-configuration`,
]) {
  app.get(p, (_req, res) => res.json(authServerMetadata()));
}

// ---------- Dynamic client registration (stateless: client_id is signed) ----------
function validRedirect(u) {
  try {
    const url = new URL(u);
    if (url.hash) return false;
    if (url.protocol === "https:") return true;
    return url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  } catch {
    return false;
  }
}
app.post(`${MCP_PATH}/oauth/register`, (req, res) => {
  const body = req.body || {};
  const redirect_uris = Array.isArray(body.redirect_uris) ? body.redirect_uris.map(String) : [];
  if (!redirect_uris.length || redirect_uris.length > 10 || !redirect_uris.every(validRedirect)) {
    return res.status(400).json({ error: "invalid_redirect_uri", error_description: "redirect_uris must be https (or localhost) URLs" });
  }
  const client_name = String(body.client_name || "MCP client").slice(0, 100);
  const client_id = sign({ t: "client", r: redirect_uris, n: client_name, exp: now() + 60 * 60 * 24 * 365 * 5 });
  res.status(201).json({
    client_id,
    client_id_issued_at: now(),
    client_name,
    redirect_uris,
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    token_endpoint_auth_method: "none",
  });
});

function getClient(client_id) {
  const c = verify(client_id, "client");
  return c ? { redirect_uris: c.r, name: c.n } : null;
}

// ---------- Authorize ----------
function page(title, inner) {
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title><style>
body{font-family:system-ui,-apple-system,sans-serif;background:#f5f5f4;color:#1c1917;display:flex;min-height:100vh;align-items:center;justify-content:center;margin:0}
.card{background:#fff;border:1px solid #e7e5e4;border-radius:12px;padding:28px;max-width:380px;width:90%}
h1{font-size:20px;margin:0 0 8px}p{color:#57534e;font-size:14px;line-height:1.5}
input{width:100%;box-sizing:border-box;padding:10px;border:1px solid #d6d3d1;border-radius:8px;font-size:15px;margin:8px 0 14px}
button{width:100%;padding:10px;border:0;border-radius:8px;background:#1c1917;color:#fff;font-size:15px;cursor:pointer}
.err{color:#b91c1c}.small{font-size:12px;color:#78716c;word-break:break-all}
</style></head><body><div class="card">${inner}</div></body></html>`;
}
function authParams(src) {
  return {
    response_type: String(src.response_type || ""),
    client_id: String(src.client_id || ""),
    redirect_uri: String(src.redirect_uri || ""),
    code_challenge: String(src.code_challenge || ""),
    code_challenge_method: String(src.code_challenge_method || ""),
    state: src.state == null ? "" : String(src.state),
    scope: src.scope == null ? "" : String(src.scope),
    resource: src.resource == null ? "" : String(src.resource),
  };
}
function checkAuthParams(p) {
  const client = getClient(p.client_id);
  if (!client) return { fatal: "Unknown client. Remove the connector and add it again." };
  if (!client.redirect_uris.includes(p.redirect_uri)) return { fatal: "This redirect address is not registered for the client." };
  if (p.response_type !== "code") return { redirectError: "unsupported_response_type", client };
  if (!p.code_challenge || p.code_challenge_method !== "S256") return { redirectError: "invalid_request", client };
  return { client };
}
function redirectWith(res, redirect_uri, params) {
  const u = new URL(redirect_uri);
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== "") u.searchParams.set(k, v);
  res.redirect(302, u.toString());
}
function loginForm(p, client, error) {
  const hidden = Object.entries(p)
    .map(([k, v]) => `<input type="hidden" name="${esc(k)}" value="${esc(v)}">`)
    .join("");
  const host = (() => {
    try {
      return new URL(p.redirect_uri).host;
    } catch {
      return "";
    }
  })();
  return page(
    "Connect to Invoice Ninja",
    `<h1>Connect to Invoice Ninja</h1>
<p><b>${esc(client.name)}</b> wants to manage your clients, projects, quotes and invoices on crm.pavitra.dev.</p>
${error ? `<p class="err">${esc(error)}</p>` : ""}
${
  passwordReady
    ? `<form method="post">${hidden}<label for="pw">MCP password</label><input id="pw" name="password" type="password" autocomplete="current-password" autofocus required><button type="submit">Allow access</button></form>`
    : `<p class="err">The MCP password is not set yet. Set MCP_LOGIN_PASSWORD (12+ characters) on the MCP app in Coolify and redeploy.</p>`
}
<p class="small">You will be sent back to ${esc(host)}</p>`
  );
}
app.get(`${MCP_PATH}/oauth/authorize`, (req, res) => {
  const p = authParams(req.query);
  const chk = checkAuthParams(p);
  if (chk.fatal) return res.status(400).send(page("Error", `<h1>Can't connect</h1><p class="err">${esc(chk.fatal)}</p>`));
  if (chk.redirectError) return redirectWith(res, p.redirect_uri, { error: chk.redirectError, state: p.state, iss: ISSUER });
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; form-action 'self' https:");
  res.send(loginForm(p, chk.client));
});
app.post(`${MCP_PATH}/oauth/authorize`, (req, res) => {
  const p = authParams(req.body || {});
  const chk = checkAuthParams(p);
  if (chk.fatal) return res.status(400).send(page("Error", `<h1>Can't connect</h1><p class="err">${esc(chk.fatal)}</p>`));
  if (chk.redirectError) return redirectWith(res, p.redirect_uri, { error: chk.redirectError, state: p.state, iss: ISSUER });
  res.setHeader("X-Frame-Options", "DENY");
  const ip = clientIp(req);
  if (tooManyFailures(ip)) {
    return res.status(429).send(loginForm(p, chk.client, "Too many wrong tries. Wait 15 minutes and try again."));
  }
  if (!passwordOk(req.body?.password)) {
    noteFailure(ip);
    return res.status(401).send(loginForm(p, chk.client, "That password is not right."));
  }
  const code = sign({
    t: "code",
    j: crypto.randomUUID(),
    c: sha(p.client_id).toString("base64url"),
    r: p.redirect_uri,
    ch: p.code_challenge,
    exp: now() + CODE_TTL,
  });
  redirectWith(res, p.redirect_uri, { code, state: p.state, iss: ISSUER });
});

// ---------- Token ----------
function issueTokens(clientHash) {
  return {
    access_token: sign({ t: "at", c: clientHash, aud: RESOURCE, j: crypto.randomUUID(), exp: now() + ACCESS_TTL }),
    token_type: "Bearer",
    expires_in: ACCESS_TTL,
    refresh_token: sign({ t: "rt", c: clientHash, j: crypto.randomUUID(), exp: now() + REFRESH_TTL }),
    scope: "crm",
  };
}
app.post(`${MCP_PATH}/oauth/token`, (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const b = req.body || {};
  let client_id = b.client_id ? String(b.client_id) : "";
  const basic = req.get("authorization");
  if (!client_id && basic && basic.startsWith("Basic ")) {
    try {
      client_id = decodeURIComponent(Buffer.from(basic.slice(6), "base64").toString("utf8").split(":")[0]);
    } catch {}
  }
  if (!getClient(client_id)) return res.status(401).json({ error: "invalid_client" });
  const clientHash = sha(client_id).toString("base64url");

  if (b.grant_type === "authorization_code") {
    const code = verify(String(b.code || ""), "code");
    if (!code || code.c !== clientHash || usedCodes.has(code.j)) return res.status(400).json({ error: "invalid_grant" });
    if (String(b.redirect_uri || "") !== code.r) return res.status(400).json({ error: "invalid_grant", error_description: "redirect_uri mismatch" });
    const verifier = String(b.code_verifier || "");
    const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
    if (!verifier || challenge !== code.ch) return res.status(400).json({ error: "invalid_grant", error_description: "PKCE check failed" });
    usedCodes.set(code.j, code.exp);
    return res.json(issueTokens(clientHash));
  }
  if (b.grant_type === "refresh_token") {
    const rt = verify(String(b.refresh_token || ""), "rt");
    if (!rt || rt.c !== clientHash) return res.status(400).json({ error: "invalid_grant" });
    return res.json(issueTokens(clientHash));
  }
  return res.status(400).json({ error: "unsupported_grant_type" });
});

// ---------- Invoice Ninja API client ----------
async function inApi(method, path, { query, body } = {}) {
  if (!IN_API_TOKEN) throw new Error("IN_API_TOKEN is not set on the MCP app in Coolify.");
  const url = new URL(`${IN_URL}/api/v1/${path.replace(/^\/+/, "")}`);
  for (const [k, v] of Object.entries(query || {})) if (v !== undefined && v !== null && v !== "") url.searchParams.set(k, String(v));
  const r = await fetch(url, {
    method,
    headers: {
      "X-API-TOKEN": IN_API_TOKEN,
      "X-Requested-With": "XMLHttpRequest",
      Accept: "application/json",
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  let json;
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    json = { raw: text.slice(0, 500) };
  }
  if (!r.ok) {
    const msg = json?.message || json?.raw || r.statusText;
    const errs = json?.errors ? ` ${JSON.stringify(json.errors)}` : "";
    throw new Error(`Invoice Ninja ${method} ${path} failed (${r.status}): ${msg}${errs}`);
  }
  return json;
}
const listAll = async (path, query = {}) => (await inApi("GET", path, { query: { per_page: 100, ...query } })).data || [];

const INVOICE_STATUS = { 1: "draft", 2: "sent", 3: "partially paid", 4: "paid", 5: "cancelled", 6: "reversed" };
const QUOTE_STATUS = { 1: "draft", 2: "sent", 3: "approved", 4: "converted", "-1": "expired" };
const PAYMENT_STATUS = { 1: "pending", 2: "voided", 3: "failed", 4: "completed", 5: "partially refunded", 6: "refunded" };
let taskStatusCache = null;
async function taskStatuses() {
  if (!taskStatusCache) taskStatusCache = await listAll("task_statuses");
  return taskStatusCache;
}
const yes = (v) => ["1", "true", "yes", "y", "deployed"].includes(String(v ?? "").trim().toLowerCase());

const fmtClient = (c) => ({
  id: c.id,
  name: c.display_name || c.name,
  contacts: (c.contacts || []).map((x) => ({ name: [x.first_name, x.last_name].filter(Boolean).join(" "), email: x.email, phone: x.phone })),
  website: c.website || undefined,
  balance: c.balance,
  paid_to_date: c.paid_to_date,
  notes: c.private_notes || undefined,
  archived: !!c.archived_at,
});
const fmtProject = (p) => ({
  id: p.id,
  name: p.name,
  client_id: p.client_id,
  status: p.custom_value1 || undefined,
  deployed: p.custom_value2 ? yes(p.custom_value2) : undefined,
  deployed_url: p.custom_value3 || undefined,
  budgeted_hours: p.budgeted_hours,
  task_rate: p.task_rate,
  due_date: p.due_date || undefined,
  current_hours: p.current_hours,
  notes: p.private_notes || undefined,
  public_notes: p.public_notes || undefined,
  archived: !!p.archived_at,
});
function taskHours(t) {
  try {
    const log = JSON.parse(t.time_log || "[]");
    let s = 0;
    for (const [a, b] of log) s += ((b || now()) - a) / 3600;
    return Math.round(s * 100) / 100;
  } catch {
    return undefined;
  }
}
async function fmtTask(t) {
  const st = (await taskStatuses()).find((s) => s.id === t.status_id);
  return {
    id: t.id,
    number: t.number,
    description: t.description,
    project_id: t.project_id || undefined,
    client_id: t.client_id || undefined,
    status: st?.name || t.status_id || undefined,
    status_id: t.status_id || undefined,
    deployed: t.custom_value1 ? yes(t.custom_value1) : undefined,
    deployed_url: t.custom_value2 || undefined,
    rate: t.rate,
    hours: taskHours(t),
    invoiced: !!t.invoice_id,
    invoice_id: t.invoice_id || undefined,
    archived: !!t.archived_at,
  };
}
const fmtItems = (items) =>
  (items || []).map((i) => ({ item: i.product_key || undefined, description: i.notes, quantity: i.quantity, cost: i.cost, total: i.line_total }));
const fmtQuote = (q) => ({
  id: q.id,
  number: q.number,
  client_id: q.client_id,
  project_id: q.project_id || undefined,
  iteration_id: q.custom_value1 || undefined,
  status: QUOTE_STATUS[q.status_id] || q.status_id,
  date: q.date,
  valid_until: q.due_date || undefined,
  amount: q.amount,
  invoice_id: q.invoice_id || undefined,
  items: fmtItems(q.line_items),
  public_notes: q.public_notes || undefined,
  link: q.invitations?.[0]?.link || undefined,
  archived: !!q.archived_at,
});
const fmtInvoice = (i) => ({
  id: i.id,
  number: i.number,
  client_id: i.client_id,
  project_id: i.project_id || undefined,
  iteration_id: i.custom_value1 || undefined,
  status: INVOICE_STATUS[i.status_id] || i.status_id,
  paid: String(i.status_id) === "4",
  date: i.date,
  due_date: i.due_date || undefined,
  overdue: !!(i.due_date && Number(i.balance) > 0 && ["2", "3"].includes(String(i.status_id)) && i.due_date < new Date().toISOString().slice(0, 10)),
  amount: i.amount,
  balance_due: i.balance,
  paid_to_date: i.paid_to_date,
  items: fmtItems(i.line_items),
  link: i.invitations?.[0]?.link || undefined,
  archived: !!i.archived_at,
});
const fmtPayment = (p) => ({
  id: p.id,
  number: p.number,
  client_id: p.client_id,
  amount: p.amount,
  date: p.date,
  reference: p.transaction_reference || undefined,
  status: PAYMENT_STATUS[p.status_id] || p.status_id,
  invoices: (p.paymentables || []).map((x) => ({ invoice_id: x.invoice_id, amount: x.amount })),
});

const lineItemSchema = z.object({
  description: z.string().describe("What the line is for"),
  cost: z.number().describe("Unit price"),
  quantity: z.number().default(1),
  item: z.string().optional().describe("Short item name / product key"),
});
const toLineItems = (items) =>
  items.map((i) => ({ product_key: i.item || "", notes: i.description, cost: i.cost, quantity: i.quantity ?? 1, type_id: "1" }));
const ok = (data) => ({ content: [{ type: "text", text: JSON.stringify(data, null, 2) }] });
const archivedFilter = (include) => (include ? "active,archived" : "active");
const matches = (s, q) => !q || String(s || "").toLowerCase().includes(q.toLowerCase());

// ---------- MCP tools ----------
function buildServer() {
  const server = new McpServer(
    { name: "invoice-ninja", version: "1.0.0" },
    {
      instructions:
        "Tools for Pavitra's self-hosted Invoice Ninja at crm.pavitra.dev. Model: client -> project (custom field Status, Deployed, Deployed URL) -> iterations (Invoice Ninja tasks, with a task status and Deployed flag) -> quotes per iteration -> invoices -> payments. IDs are Invoice Ninja hashed ids. Nothing here emails clients. Run setup_custom_fields once if project/iteration status or deployed fields show empty labels in the Invoice Ninja UI.",
    }
  );
  const reg = (name, desc, schema, handler, annotations = {}) =>
    server.registerTool(name, { description: desc, inputSchema: schema, annotations }, async (args) => {
      try {
        return await handler(args);
      } catch (e) {
        return { isError: true, content: [{ type: "text", text: String(e?.message || e) }] };
      }
    });
  const RO = { readOnlyHint: true };

  // Overview
  reg(
    "dashboard",
    "Overview of the freelance business: active projects with status and deployed state, open quotes, unpaid and overdue invoices, and totals outstanding.",
    {},
    async () => {
      const [clients, projects, quotes, invoices] = await Promise.all([
        listAll("clients"),
        listAll("projects"),
        listAll("quotes", { client_status: "draft,sent,approved" }),
        listAll("invoices", { client_status: "unpaid,overdue" }),
      ]);
      const cname = Object.fromEntries(clients.map((c) => [c.id, c.display_name || c.name]));
      const unpaid = invoices.map(fmtInvoice).filter((i) => Number(i.balance_due) > 0 && !["draft", "cancelled", "reversed"].includes(i.status));
      return ok({
        projects: projects.map((p) => ({ ...fmtProject(p), client: cname[p.client_id] })),
        open_quotes: quotes.map((q) => ({ id: q.id, number: q.number, client: cname[q.client_id], project_id: q.project_id || undefined, status: QUOTE_STATUS[q.status_id], amount: q.amount })),
        unpaid_invoices: unpaid.map((i) => ({ id: i.id, number: i.number, client: cname[i.client_id], project_id: i.project_id, status: i.status, due_date: i.due_date, overdue: i.overdue, balance_due: i.balance_due })),
        draft_invoices: invoices.filter((i) => String(i.status_id) === "1").map((i) => ({ id: i.id, number: i.number, client: cname[i.client_id], amount: i.amount })),
        total_outstanding: Math.round(unpaid.reduce((s, i) => s + Number(i.balance_due || 0), 0) * 100) / 100,
        total_overdue: Math.round(unpaid.filter((i) => i.overdue).reduce((s, i) => s + Number(i.balance_due || 0), 0) * 100) / 100,
      });
    },
    RO
  );

  // Clients
  reg(
    "list_clients",
    "List clients, optionally filtered by a name search.",
    { search: z.string().optional(), include_archived: z.boolean().default(false) },
    async ({ search, include_archived }) =>
      ok((await listAll("clients", { filter: search, status: archivedFilter(include_archived) })).map(fmtClient)),
    RO
  );
  reg("get_client", "Get one client by id.", { id: z.string() }, async ({ id }) => ok(fmtClient((await inApi("GET", `clients/${id}`)).data)), RO);
  reg(
    "create_client",
    "Create a client (company or person) with one primary contact.",
    {
      name: z.string(),
      contact_first_name: z.string().optional(),
      contact_last_name: z.string().optional(),
      email: z.string().optional(),
      phone: z.string().optional(),
      website: z.string().optional(),
      address: z.string().optional(),
      city: z.string().optional(),
      postal_code: z.string().optional(),
      notes: z.string().optional().describe("Private notes"),
    },
    async (a) => {
      const body = {
        name: a.name,
        website: a.website,
        address1: a.address,
        city: a.city,
        postal_code: a.postal_code,
        private_notes: a.notes,
        contacts: [{ first_name: a.contact_first_name || "", last_name: a.contact_last_name || "", email: a.email || "", phone: a.phone || "", send_email: true, is_primary: true }],
      };
      return ok(fmtClient((await inApi("POST", "clients", { body })).data));
    }
  );
  reg(
    "update_client",
    "Update a client's name, website, phone or notes.",
    { id: z.string(), name: z.string().optional(), website: z.string().optional(), phone: z.string().optional(), notes: z.string().optional() },
    async ({ id, notes, ...rest }) => {
      const cur = (await inApi("GET", `clients/${id}`)).data;
      const body = { ...cur, ...Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined)) };
      if (notes !== undefined) body.private_notes = notes;
      return ok(fmtClient((await inApi("PUT", `clients/${id}`, { body })).data));
    }
  );

  // Projects
  reg(
    "list_projects",
    "List projects with their status, deployed state and hours. Filter by client or name.",
    { client_id: z.string().optional(), search: z.string().optional(), include_archived: z.boolean().default(false) },
    async ({ client_id, search, include_archived }) => {
      let ps = await listAll("projects", { client_id, filter: search, status: archivedFilter(include_archived) });
      if (client_id) ps = ps.filter((p) => p.client_id === client_id);
      return ok(ps.filter((p) => matches(p.name, search)).map(fmtProject));
    },
    RO
  );
  reg(
    "create_project",
    "Create a project for a client.",
    {
      client_id: z.string(),
      name: z.string(),
      status: z.string().optional().describe("e.g. Lead, Quoted, In progress, In review, Live, Done, On hold"),
      deployed: z.boolean().optional(),
      deployed_url: z.string().optional(),
      budgeted_hours: z.number().optional(),
      task_rate: z.number().optional().describe("Hourly rate"),
      due_date: z.string().optional().describe("YYYY-MM-DD"),
      notes: z.string().optional().describe("Private notes"),
    },
    async (a) => {
      const body = {
        client_id: a.client_id,
        name: a.name,
        budgeted_hours: a.budgeted_hours,
        task_rate: a.task_rate,
        due_date: a.due_date,
        private_notes: a.notes,
        custom_value1: a.status || "",
        custom_value2: a.deployed === undefined ? "" : a.deployed ? "1" : "0",
        custom_value3: a.deployed_url || "",
      };
      return ok(fmtProject((await inApi("POST", "projects", { body })).data));
    }
  );
  reg(
    "update_project",
    "Update a project's status, deployed state, deployed URL, budget, rate, due date or notes.",
    {
      id: z.string(),
      name: z.string().optional(),
      status: z.string().optional(),
      deployed: z.boolean().optional(),
      deployed_url: z.string().optional(),
      budgeted_hours: z.number().optional(),
      task_rate: z.number().optional(),
      due_date: z.string().optional(),
      notes: z.string().optional(),
    },
    async (a) => {
      const cur = (await inApi("GET", `projects/${a.id}`)).data;
      const body = { ...cur };
      if (a.name !== undefined) body.name = a.name;
      if (a.status !== undefined) body.custom_value1 = a.status;
      if (a.deployed !== undefined) body.custom_value2 = a.deployed ? "1" : "0";
      if (a.deployed_url !== undefined) body.custom_value3 = a.deployed_url;
      if (a.budgeted_hours !== undefined) body.budgeted_hours = a.budgeted_hours;
      if (a.task_rate !== undefined) body.task_rate = a.task_rate;
      if (a.due_date !== undefined) body.due_date = a.due_date;
      if (a.notes !== undefined) body.private_notes = a.notes;
      return ok(fmtProject((await inApi("PUT", `projects/${a.id}`, { body })).data));
    }
  );
  reg(
    "project_summary",
    "Everything about one project: client, status, deployed state, iterations, quotes, invoices, and how much is paid and outstanding.",
    { id: z.string() },
    async ({ id }) => {
      const p = (await inApi("GET", `projects/${id}`)).data;
      const [client, tasks, quotes, invoices] = await Promise.all([
        inApi("GET", `clients/${p.client_id}`).then((r) => r.data).catch(() => null),
        listAll("tasks", { project_tasks: id, status: "active,archived" }),
        listAll("quotes", { client_id: p.client_id, status: "active,archived" }),
        listAll("invoices", { client_id: p.client_id, status: "active,archived" }),
      ]);
      const pq = quotes.filter((q) => q.project_id === id).map(fmtQuote);
      const pi = invoices.filter((i) => i.project_id === id).map(fmtInvoice);
      const billable = pi.filter((i) => !["draft", "cancelled", "reversed"].includes(i.status));
      return ok({
        project: fmtProject(p),
        client: client ? { id: client.id, name: client.display_name || client.name } : p.client_id,
        iterations: await Promise.all(tasks.filter((t) => t.project_id === id).map(fmtTask)),
        quotes: pq,
        invoices: pi,
        totals: {
          quoted: pq.filter((q) => q.status !== "expired").reduce((s, q) => s + Number(q.amount || 0), 0),
          invoiced: billable.reduce((s, i) => s + Number(i.amount || 0), 0),
          paid: billable.reduce((s, i) => s + Number(i.paid_to_date || 0), 0),
          outstanding: billable.reduce((s, i) => s + Number(i.balance_due || 0), 0),
        },
      });
    },
    RO
  );

  // Iterations (tasks)
  reg("list_iteration_statuses", "List the status names an iteration can have (Invoice Ninja task statuses).", {}, async () =>
    ok((await taskStatuses()).map((s) => ({ id: s.id, name: s.name }))), RO);
  async function resolveStatus(status) {
    if (!status) return undefined;
    const all = await taskStatuses();
    const s = all.find((x) => x.id === status || x.name.toLowerCase() === status.toLowerCase());
    if (!s) throw new Error(`Unknown iteration status "${status}". Known: ${all.map((x) => x.name).join(", ")}`);
    return s.id;
  }
  reg(
    "list_iterations",
    "List iterations (Invoice Ninja tasks) with status, deployed state, hours and whether they're invoiced. Filter by project or client.",
    { project_id: z.string().optional(), client_id: z.string().optional(), include_archived: z.boolean().default(false) },
    async ({ project_id, client_id, include_archived }) => {
      let ts = await listAll("tasks", { project_tasks: project_id, client_id, status: archivedFilter(include_archived) });
      if (project_id) ts = ts.filter((t) => t.project_id === project_id);
      if (client_id) ts = ts.filter((t) => t.client_id === client_id);
      return ok(await Promise.all(ts.map(fmtTask)));
    },
    RO
  );
  reg(
    "create_iteration",
    "Create an iteration (a round of work or change request) under a project.",
    {
      project_id: z.string(),
      description: z.string().describe("What this iteration covers"),
      status: z.string().optional().describe("Status name or id, see list_iteration_statuses"),
      rate: z.number().optional().describe("Hourly rate, if different from the project"),
    },
    async (a) => {
      const p = (await inApi("GET", `projects/${a.project_id}`)).data;
      const body = { project_id: a.project_id, client_id: p.client_id, description: a.description, rate: a.rate, status_id: await resolveStatus(a.status), custom_value1: "0" };
      return ok(await fmtTask((await inApi("POST", "tasks", { body })).data));
    }
  );
  reg(
    "update_iteration",
    "Update an iteration's description, status, deployed state or deployed URL.",
    { id: z.string(), description: z.string().optional(), status: z.string().optional(), deployed: z.boolean().optional(), deployed_url: z.string().optional(), rate: z.number().optional() },
    async (a) => {
      const cur = (await inApi("GET", `tasks/${a.id}`)).data;
      const body = { ...cur };
      if (a.description !== undefined) body.description = a.description;
      if (a.status !== undefined) body.status_id = await resolveStatus(a.status);
      if (a.deployed !== undefined) body.custom_value1 = a.deployed ? "1" : "0";
      if (a.deployed_url !== undefined) body.custom_value2 = a.deployed_url;
      if (a.rate !== undefined) body.rate = a.rate;
      return ok(await fmtTask((await inApi("PUT", `tasks/${a.id}`, { body })).data));
    }
  );
  reg(
    "log_time",
    "Add time worked to an iteration.",
    { id: z.string(), hours: z.number().positive(), date: z.string().optional().describe("YYYY-MM-DD, default today"), note: z.string().optional() },
    async ({ id, hours, date, note }) => {
      const cur = (await inApi("GET", `tasks/${id}`)).data;
      let log = [];
      try {
        log = JSON.parse(cur.time_log || "[]");
      } catch {}
      const start = date ? Math.floor(new Date(`${date}T09:00:00Z`).getTime() / 1000) : now() - Math.round(hours * 3600);
      log.push([start, start + Math.round(hours * 3600), note || "", true]);
      return ok(await fmtTask((await inApi("PUT", `tasks/${id}`, { body: { ...cur, time_log: JSON.stringify(log) } })).data));
    }
  );

  // Quotes
  reg(
    "list_quotes",
    "List quotes. Filter by client, project, iteration or status (draft, sent, approved, converted, expired).",
    { client_id: z.string().optional(), project_id: z.string().optional(), iteration_id: z.string().optional(), status: z.enum(["draft", "sent", "approved", "converted", "expired", "open"]).optional(), include_archived: z.boolean().default(false) },
    async ({ client_id, project_id, iteration_id, status, include_archived }) => {
      const cs = status === "open" ? "draft,sent,approved" : status;
      let qs = (await listAll("quotes", { client_id, client_status: cs, status: archivedFilter(include_archived) })).map(fmtQuote);
      if (client_id) qs = qs.filter((q) => q.client_id === client_id);
      if (project_id) qs = qs.filter((q) => q.project_id === project_id);
      if (iteration_id) qs = qs.filter((q) => q.iteration_id === iteration_id);
      return ok(qs);
    },
    RO
  );
  reg("get_quote", "Get one quote with its line items.", { id: z.string() }, async ({ id }) => ok(fmtQuote((await inApi("GET", `quotes/${id}`)).data)), RO);
  reg(
    "create_quote",
    "Create a draft quote for a client, optionally tied to a project and an iteration. It is not emailed.",
    {
      client_id: z.string(),
      project_id: z.string().optional(),
      iteration_id: z.string().optional().describe("Iteration (task) id this quote prices"),
      items: z.array(lineItemSchema).min(1),
      valid_until: z.string().optional().describe("YYYY-MM-DD"),
      public_notes: z.string().optional(),
      terms: z.string().optional(),
    },
    async (a) => {
      const body = { client_id: a.client_id, project_id: a.project_id, line_items: toLineItems(a.items), due_date: a.valid_until, public_notes: a.public_notes, terms: a.terms, custom_value1: a.iteration_id || "" };
      return ok(fmtQuote((await inApi("POST", "quotes", { body })).data));
    }
  );
  reg(
    "update_quote",
    "Replace a quote's line items, notes or validity date.",
    { id: z.string(), items: z.array(lineItemSchema).optional(), valid_until: z.string().optional(), public_notes: z.string().optional(), project_id: z.string().optional(), iteration_id: z.string().optional() },
    async (a) => {
      const cur = (await inApi("GET", `quotes/${a.id}`)).data;
      const body = { ...cur };
      if (a.items) body.line_items = toLineItems(a.items);
      if (a.valid_until !== undefined) body.due_date = a.valid_until;
      if (a.public_notes !== undefined) body.public_notes = a.public_notes;
      if (a.project_id !== undefined) body.project_id = a.project_id;
      if (a.iteration_id !== undefined) body.custom_value1 = a.iteration_id;
      return ok(fmtQuote((await inApi("PUT", `quotes/${a.id}`, { body })).data));
    }
  );
  const quoteBulk = (action) => async ({ id }) => {
    await inApi("POST", "quotes/bulk", { body: { action, ids: [id] } });
    return ok(fmtQuote((await inApi("GET", `quotes/${id}`)).data));
  };
  reg("mark_quote_sent", "Mark a quote as sent (no email is sent).", { id: z.string() }, quoteBulk("mark_sent"));
  reg("approve_quote", "Mark a quote as approved by the client.", { id: z.string() }, quoteBulk("approve"));
  reg(
    "convert_quote_to_invoice",
    "Convert an approved quote into a draft invoice. Returns the new invoice.",
    { id: z.string() },
    async ({ id }) => {
      await inApi("POST", "quotes/bulk", { body: { action: "convert_to_invoice", ids: [id] } });
      const q = (await inApi("GET", `quotes/${id}`)).data;
      if (!q.invoice_id) return ok({ quote: fmtQuote(q), note: "Converted, but the invoice id was not returned yet. Check list_invoices." });
      return ok({ quote: fmtQuote(q), invoice: fmtInvoice((await inApi("GET", `invoices/${q.invoice_id}`)).data) });
    }
  );

  // Invoices
  reg(
    "list_invoices",
    "List invoices. Filter by client, project, or status: unpaid, overdue, paid, draft, all.",
    { client_id: z.string().optional(), project_id: z.string().optional(), status: z.enum(["unpaid", "overdue", "paid", "draft", "all"]).default("all"), include_archived: z.boolean().default(false) },
    async ({ client_id, project_id, status, include_archived }) => {
      const cs = { unpaid: "unpaid", overdue: "overdue", paid: "paid", draft: "draft", all: undefined }[status];
      let is = (await listAll("invoices", { client_id, client_status: cs, status: archivedFilter(include_archived) })).map(fmtInvoice);
      if (client_id) is = is.filter((i) => i.client_id === client_id);
      if (project_id) is = is.filter((i) => i.project_id === project_id);
      return ok(is);
    },
    RO
  );
  reg("get_invoice", "Get one invoice with its line items and payment state.", { id: z.string() }, async ({ id }) => ok(fmtInvoice((await inApi("GET", `invoices/${id}`)).data)), RO);
  reg(
    "create_invoice",
    "Create a draft invoice for a client, optionally tied to a project and an iteration. It is not emailed.",
    {
      client_id: z.string(),
      project_id: z.string().optional(),
      iteration_id: z.string().optional(),
      items: z.array(lineItemSchema).min(1),
      due_date: z.string().optional().describe("YYYY-MM-DD"),
      public_notes: z.string().optional(),
    },
    async (a) => {
      const body = { client_id: a.client_id, project_id: a.project_id, line_items: toLineItems(a.items), due_date: a.due_date, public_notes: a.public_notes, custom_value1: a.iteration_id || "" };
      return ok(fmtInvoice((await inApi("POST", "invoices", { body })).data));
    }
  );
  reg("mark_invoice_sent", "Mark an invoice as sent (no email is sent).", { id: z.string() }, async ({ id }) => {
    await inApi("POST", "invoices/bulk", { body: { action: "mark_sent", ids: [id] } });
    return ok(fmtInvoice((await inApi("GET", `invoices/${id}`)).data));
  });

  // Payments
  reg(
    "record_payment",
    "Record a payment you received against an invoice (bookkeeping only; it does not charge anyone). Amount defaults to the invoice's balance due.",
    { invoice_id: z.string(), amount: z.number().positive().optional(), date: z.string().optional().describe("YYYY-MM-DD, default today"), reference: z.string().optional().describe("e.g. UPI or bank reference") },
    async ({ invoice_id, amount, date, reference }) => {
      const inv = (await inApi("GET", `invoices/${invoice_id}`)).data;
      if (String(inv.status_id) === "1") await inApi("POST", "invoices/bulk", { body: { action: "mark_sent", ids: [invoice_id] } });
      const amt = amount ?? Number(inv.balance);
      const body = {
        client_id: inv.client_id,
        amount: amt,
        date: date || new Date().toISOString().slice(0, 10),
        transaction_reference: reference || "",
        invoices: [{ invoice_id, amount: amt }],
      };
      const pay = (await inApi("POST", "payments", { body })).data;
      return ok({ payment: fmtPayment(pay), invoice: fmtInvoice((await inApi("GET", `invoices/${invoice_id}`)).data) });
    }
  );
  reg(
    "list_payments",
    "List payments received, optionally for one client.",
    { client_id: z.string().optional() },
    async ({ client_id }) => {
      let ps = (await listAll("payments", { client_id })).map(fmtPayment);
      if (client_id) ps = ps.filter((p) => p.client_id === client_id);
      return ok(ps);
    },
    RO
  );

  // Setup
  reg(
    "setup_custom_fields",
    "One-time setup: label the custom fields this server uses so they show in the Invoice Ninja UI (Project: Status, Deployed, Deployed URL; Task: Deployed, Deployed URL; Quote and Invoice: Iteration).",
    {},
    async () => {
      const companies = await inApi("GET", "companies");
      const company = (companies.data || [])[0];
      if (!company) throw new Error("No company found for this API token.");
      const custom_fields = {
        ...(company.custom_fields || {}),
        project1: "Status|Lead,Quoted,In progress,In review,Live,Done,On hold",
        project2: "Deployed|switch",
        project3: "Deployed URL",
        task1: "Deployed|switch",
        task2: "Deployed URL",
        quote1: "Iteration",
        invoice1: "Iteration",
      };
      await inApi("PUT", `companies/${company.id}`, { body: { ...company, custom_fields } });
      return ok({ done: true, custom_fields });
    }
  );
  return server;
}

// ---------- MCP endpoint ----------
function unauthorized(res, desc) {
  res.setHeader(
    "WWW-Authenticate",
    `Bearer realm="invoice-ninja-mcp", error="invalid_token", error_description="${desc}", resource_metadata="${PUBLIC_URL}/.well-known/oauth-protected-resource${MCP_PATH}"`
  );
  res.status(401).json({ error: "invalid_token", error_description: desc });
}
function requireAuth(req, res, next) {
  const h = req.get("authorization") || "";
  const m = h.match(/^Bearer\s+(.+)$/i);
  if (!m) return unauthorized(res, "Missing bearer token");
  const at = verify(m[1].trim(), "at");
  if (!at || at.aud !== RESOURCE) return unauthorized(res, "Invalid or expired token");
  next();
}
app.get(`${MCP_PATH}/health`, (_req, res) => res.json({ ok: true, password_set: passwordReady, api_token_set: !!IN_API_TOKEN }));
app.post(MCP_PATH, requireAuth, async (req, res) => {
  const server = buildServer();
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  res.on("close", () => {
    transport.close();
    server.close();
  });
  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (e) {
    console.error("MCP error", e);
    if (!res.headersSent) res.status(500).json({ jsonrpc: "2.0", error: { code: -32603, message: "Internal error" }, id: null });
  }
});
app.get(MCP_PATH, requireAuth, (_req, res) => res.status(405).set("Allow", "POST").json({ error: "Use POST" }));
app.delete(MCP_PATH, requireAuth, (_req, res) => res.status(405).set("Allow", "POST").json({ error: "Stateless server" }));
app.use((_req, res) => res.status(404).json({ error: "not_found" }));

app.listen(PORT, () => {
  console.log(`Invoice Ninja MCP on :${PORT} (public ${RESOURCE}); password set: ${passwordReady}; API token set: ${!!IN_API_TOKEN}`);
});
