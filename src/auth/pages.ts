/** HTML for the OAuth consent page. Self-contained: no scripts, no external assets. */
export const esc = (s: unknown) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string,
  );

export const PAGE_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; form-action 'self' https:; frame-ancestors 'none'";

export function page(title: string, inner: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>${esc(title)}</title><style>
body{font-family:system-ui,-apple-system,sans-serif;background:#f5f5f4;color:#1c1917;display:flex;min-height:100vh;align-items:center;justify-content:center;margin:0}
.card{background:#fff;border:1px solid #e7e5e4;border-radius:12px;padding:28px;max-width:380px;width:90%}
h1{font-size:20px;margin:0 0 8px}p{color:#57534e;font-size:14px;line-height:1.5}
label{font-size:14px}input{width:100%;box-sizing:border-box;padding:10px;border:1px solid #d6d3d1;border-radius:8px;font-size:15px;margin:8px 0 14px}
button{width:100%;padding:10px;border:0;border-radius:8px;background:#1c1917;color:#fff;font-size:15px;cursor:pointer}
.err{color:#b91c1c}.small{font-size:12px;color:#78716c;word-break:break-all}
</style></head><body><main class="card">${inner}</main></body></html>`;
}

export function errorPage(message: string): string {
  return page("Can't connect", `<h1>Can't connect</h1><p class="err">${esc(message)}</p>`);
}

export function consentPage(opts: {
  clientName: string;
  instanceHost: string;
  redirectHost: string;
  hidden: Record<string, string>;
  passwordReady: boolean;
  minPasswordLength: number;
  error?: string;
}): string {
  const hidden = Object.entries(opts.hidden)
    .map(([k, v]) => `<input type="hidden" name="${esc(k)}" value="${esc(v)}">`)
    .join("");
  const body = opts.passwordReady
    ? `<form method="post">${hidden}<label for="pw">MCP password</label><input id="pw" name="password" type="password" autocomplete="current-password" autofocus required><button type="submit">Allow access</button></form>`
    : `<p class="err">The MCP password is not set. Set MCP_LOGIN_PASSWORD (${opts.minPasswordLength}+ characters) on the server and restart it.</p>`;
  return page(
    "Connect to Invoice Ninja",
    `<h1>Connect to Invoice Ninja</h1>
<p><b>${esc(opts.clientName)}</b> wants to manage clients, projects, quotes, invoices and payments on ${esc(opts.instanceHost)}.</p>
${opts.error ? `<p class="err">${esc(opts.error)}</p>` : ""}
${body}
<p class="small">After you allow access you'll be sent back to ${esc(opts.redirectHost)}</p>`,
  );
}
