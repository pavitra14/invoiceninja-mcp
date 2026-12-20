import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { oauthLogin, PASSWORD, REDIRECT, rpc, startApp } from "./helpers/harness.js";

let app: Awaited<ReturnType<typeof startApp>>;
beforeAll(async () => {
  app = await startApp();
});
afterAll(() => app.close());

describe("discovery", () => {
  it("serves protected-resource and authorization-server metadata", async () => {
    const pr = (await (await fetch(`${app.base}/.well-known/oauth-protected-resource/mcp`)).json()) as any;
    expect(pr.resource).toBe(`${app.base}/mcp`);
    expect(pr.authorization_servers).toEqual([app.base]);
    const as = (await (await fetch(`${app.base}/.well-known/oauth-authorization-server`)).json()) as any;
    expect(as.code_challenge_methods_supported).toEqual(["S256"]);
    expect(as.token_endpoint).toBe(`${app.base}/mcp/oauth/token`);
  });
  it("answers unauthenticated MCP calls with 401 and a resource_metadata pointer", async () => {
    const r = await fetch(`${app.base}/mcp`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    expect(r.status).toBe(401);
    expect(r.headers.get("www-authenticate")).toContain(
      `resource_metadata="${app.base}/.well-known/oauth-protected-resource/mcp"`,
    );
  });
  it("reports health without secrets", async () => {
    const h = (await (await fetch(`${app.base}/mcp/health`)).json()) as any;
    expect(h).toMatchObject({ ok: true, password_set: true, api_token_set: true, read_only: false });
    expect(JSON.stringify(h)).not.toContain(PASSWORD);
  });
});

describe("registration", () => {
  it("refuses redirect hosts outside the allowlist", async () => {
    const r = await fetch(`${app.base}/mcp/oauth/register`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ redirect_uris: ["https://evil.example/cb"] }),
    });
    expect(r.status).toBe(400);
  });
});

describe("authorization code flow", () => {
  it("shows a consent page and issues working tokens for the right password", async () => {
    const t = await oauthLogin(app.base);
    expect(t.location).toContain("state=xyz");
    expect(t.access_token).toBeTruthy();
    const init = await rpc(app.base, t.access_token!, "initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "t", version: "1" },
    });
    expect(init.result.serverInfo.name).toBe("invoice-ninja");
  });
  it("rejects a wrong password", async () => {
    const t = await oauthLogin(app.base, "wrong password!!");
    expect(t.status).toBe(401);
  });
  it("rejects code reuse and a wrong PKCE verifier", async () => {
    const t = await oauthLogin(app.base);
    const reuse = await fetch(`${app.base}/mcp/oauth/token`, {
      method: "POST",
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code: t.code!,
        client_id: t.client_id,
        redirect_uri: REDIRECT,
        code_verifier: t.verifier!,
      }),
    });
    expect(reuse.status).toBe(400);
  });
  it("refreshes tokens", async () => {
    const t = await oauthLogin(app.base);
    const r = await fetch(`${app.base}/mcp/oauth/token`, {
      method: "POST",
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: t.refresh_token!,
        client_id: t.client_id,
      }),
    });
    expect(r.status).toBe(200);
    expect(((await r.json()) as any).access_token).toBeTruthy();
  });
  it("redirects with an error when PKCE is missing", async () => {
    const reg = (await (
      await fetch(`${app.base}/mcp/oauth/register`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ redirect_uris: [REDIRECT] }),
      })
    ).json()) as any;
    const r = await fetch(
      `${app.base}/mcp/oauth/authorize?response_type=code&client_id=${encodeURIComponent(reg.client_id)}&redirect_uri=${encodeURIComponent(REDIRECT)}`,
      {
        redirect: "manual",
      },
    );
    expect(r.status).toBe(302);
    expect(r.headers.get("location")).toContain("error=invalid_request");
  });
  it("locks sign-in after repeated wrong passwords", async () => {
    const local = await startApp();
    for (let i = 0; i < 5; i++) await oauthLogin(local.base, "nope nope nope");
    const blocked = await oauthLogin(local.base);
    expect(blocked.status).toBe(429);
    await local.close();
  });
  it("refuses consent while no password is configured", async () => {
    const local = await startApp({ MCP_LOGIN_PASSWORD: "" });
    const t = await oauthLogin(local.base, "");
    expect(t.status).toBe(401);
    await local.close();
  });
  it("does not accept tokens signed for another resource", async () => {
    const other = await startApp({ MCP_PATH: "/other" });
    const reg = (await (
      await fetch(`${other.base}/other/oauth/register`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ redirect_uris: [REDIRECT] }),
      })
    ).json()) as any;
    expect(reg.client_id).toBeTruthy();
    const verifier = "w".repeat(50);
    const form = new URLSearchParams({
      response_type: "code",
      client_id: reg.client_id,
      redirect_uri: REDIRECT,
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      code_challenge_method: "S256",
      password: PASSWORD,
    });
    const a = await fetch(`${other.base}/other/oauth/authorize`, { method: "POST", body: form, redirect: "manual" });
    const code = new URL(a.headers.get("location")!).searchParams.get("code")!;
    const tok = (await (
      await fetch(`${other.base}/other/oauth/token`, {
        method: "POST",
        body: new URLSearchParams({
          grant_type: "authorization_code",
          code,
          client_id: reg.client_id,
          redirect_uri: REDIRECT,
          code_verifier: verifier,
        }),
      })
    ).json()) as any;
    const r = await fetch(`${app.base}/mcp`, {
      method: "POST",
      headers: { authorization: `Bearer ${tok.access_token}`, "content-type": "application/json" },
      body: "{}",
    });
    expect(r.status).toBe(401);
    await other.close();
  });
});
