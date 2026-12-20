import { createHash } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { createApp } from "../../src/app.js";
import { loadConfig, type Config } from "../../src/config.js";
import { silentLogger } from "../../src/logger.js";

export const PASSWORD = "correct horse battery";
export const REDIRECT = "https://claude.ai/api/mcp/auth_callback";

/** Starts the MCP app on a random port with the given env overrides. */
export async function startApp(env: Record<string, string> = {}) {
  // Listen first so PUBLIC_URL can name the real port, then attach the app.
  const server = createServer();
  await new Promise<void>((res) => server.listen(0, "127.0.0.1", () => res()));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const config: Config = loadConfig({
    PUBLIC_URL: base,
    IN_URL: "http://127.0.0.1:9",
    MCP_LOGIN_PASSWORD: PASSWORD,
    IN_API_TOKEN: "test-token",
    LOG_LEVEL: "error",
    ...env,
  });
  server.on("request", createApp({ config, log: silentLogger }));
  return { base, config, close: () => new Promise<void>((res) => server.close(() => res())) };
}

/** Runs the whole OAuth flow (register, authorize with password, token) and returns tokens. */
export async function oauthLogin(base: string, password = PASSWORD): Promise<any> {
  const reg = await fetch(`${base}/mcp/oauth/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ redirect_uris: [REDIRECT], client_name: "Test client" }),
  });
  const { client_id } = (await reg.json()) as { client_id: string };
  const verifier = "v".repeat(50);
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const form = new URLSearchParams({
    response_type: "code",
    client_id,
    redirect_uri: REDIRECT,
    code_challenge: challenge,
    code_challenge_method: "S256",
    state: "xyz",
    password,
  });
  const auth = await fetch(`${base}/mcp/oauth/authorize`, { method: "POST", body: form, redirect: "manual" });
  const location = auth.headers.get("location") ?? "";
  const code = location ? new URL(location).searchParams.get("code") : null;
  if (!code) return { client_id, status: auth.status };
  const tok = await fetch(`${base}/mcp/oauth/token`, {
    method: "POST",
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      client_id,
      redirect_uri: REDIRECT,
      code_verifier: verifier,
    }),
  });
  const tokens = (await tok.json()) as { access_token: string; refresh_token: string };
  return { client_id, code, verifier, location, ...tokens };
}

let rpcId = 0;
export async function rpc(base: string, token: string, method: string, params?: unknown) {
  const r = await fetch(`${base}/mcp`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method, params }),
  });
  return (await r.json()) as any;
}

/** Calls a tool and returns its parsed JSON text (or the raw result when not JSON). */
export async function callTool(base: string, token: string, name: string, args: Record<string, unknown> = {}) {
  const r = await rpc(base, token, "tools/call", { name, arguments: args });
  if (r.error) throw new Error(JSON.stringify(r.error));
  const res = r.result;
  const text: string = res.content?.find((c: any) => c.type === "text")?.text ?? "";
  // jsonResult may put a one-line note before the JSON.
  const body = /^[[{"]/.test(text) ? text : text.slice(text.indexOf("\n") + 1);
  let data: any;
  try {
    data = JSON.parse(body);
  } catch {
    data = undefined;
  }
  return { isError: Boolean(res.isError), text, data, content: res.content };
}
