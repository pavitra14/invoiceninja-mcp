import { describe, expect, it } from "vitest";
import { isAllowedRedirect } from "../src/auth/oauth.js";
import { FailureLimiter } from "../src/auth/rateLimit.js";
import { TokenSigner, now } from "../src/auth/tokens.js";
import { loadConfig } from "../src/config.js";
import { createLogger } from "../src/logger.js";
import { checkApiPath } from "../src/mcp/tools/advanced.js";
import { compact, deepMerge } from "../src/mcp/tool.js";
import { ALL_TOOLS, enabledTools } from "../src/mcp/server.js";

const base = { PUBLIC_URL: "https://crm.example.com/", IN_URL: "https://in.example.com" };

describe("config", () => {
  it("applies defaults and trims trailing slashes", () => {
    const c = loadConfig(base);
    expect(c.publicUrl).toBe("https://crm.example.com");
    expect(c.mcpPath).toBe("/mcp");
    expect(c.fields.projectStatus).toBe("custom_value1");
    expect(c.readOnly).toBe(false);
    expect(c.allowedRedirectHosts).toContain("claude.ai");
  });
  it("rejects missing or invalid values", () => {
    expect(() => loadConfig({})).toThrow(/PUBLIC_URL/);
    expect(() => loadConfig({ ...base, MCP_PATH: "mcp" })).toThrow(/MCP_PATH/);
    expect(() => loadConfig({ ...base, FIELD_PROJECT_DEPLOYED: "custom_value1" })).toThrow(/FIELD_PROJECT/);
  });
  it("changes the signing key when the password changes", () => {
    const a = loadConfig({ ...base, MCP_LOGIN_PASSWORD: "password-one-1" });
    const b = loadConfig({ ...base, MCP_LOGIN_PASSWORD: "password-two-2" });
    expect(a.signingKey.equals(b.signingKey)).toBe(false);
  });
});

describe("tokens", () => {
  const signer = new TokenSigner(Buffer.alloc(32, 1));
  it("round-trips and checks the type", () => {
    const t = signer.sign({ t: "at", exp: now() + 60, aud: "x" });
    expect(signer.verify(t, "at")?.aud).toBe("x");
    expect(signer.verify(t, "rt")).toBeNull();
  });
  it("rejects expired, tampered and foreign tokens", () => {
    expect(signer.verify(signer.sign({ t: "at", exp: now() - 1 }), "at")).toBeNull();
    const t = signer.sign({ t: "at", exp: now() + 60 });
    expect(signer.verify(t.slice(0, -2) + "xx", "at")).toBeNull();
    expect(new TokenSigner(Buffer.alloc(32, 2)).verify(t, "at")).toBeNull();
    expect(signer.verify("nonsense", "at")).toBeNull();
  });
});

describe("redirect allowlist", () => {
  const hosts = ["claude.ai", "*.example.org", "localhost"];
  it("accepts allowed https hosts and loopback http", () => {
    expect(isAllowedRedirect("https://claude.ai/api/mcp/auth_callback", hosts)).toBe(true);
    expect(isAllowedRedirect("https://app.example.org/cb", hosts)).toBe(true);
    expect(isAllowedRedirect("http://localhost:6274/cb", hosts)).toBe(true);
  });
  it("rejects other hosts, plain http and fragments", () => {
    expect(isAllowedRedirect("https://evil.com/cb", hosts)).toBe(false);
    expect(isAllowedRedirect("http://claude.ai/cb", hosts)).toBe(false);
    expect(isAllowedRedirect("https://claude.ai/cb#x", hosts)).toBe(false);
    expect(isAllowedRedirect("javascript:alert(1)", ["*"])).toBe(false);
    expect(isAllowedRedirect("https://anything.dev/cb", ["*"])).toBe(true);
  });
});

describe("rate limiter", () => {
  it("locks an IP after 5 failures and recovers after the window", () => {
    let t = 0;
    const l = new FailureLimiter(5, 1000, 100, 1000, () => t);
    for (let i = 0; i < 5; i++) l.fail("1.1.1.1");
    expect(l.blocked("1.1.1.1")).toBe(true);
    expect(l.blocked("2.2.2.2")).toBe(false);
    t = 2000;
    expect(l.blocked("1.1.1.1")).toBe(false);
  });
});

describe("api_request path checks", () => {
  it("normalises good paths", () => {
    expect(checkApiPath("GET", "/api/v1/invoices/abc")).toEqual({ ok: true, path: "invoices/abc" });
  });
  it("refuses traversal, absolute URLs and blocked endpoints", () => {
    for (const p of [
      "../x",
      "invoices/../tokens",
      "https://evil.com",
      "invoices?x=1",
      "tokens",
      "login",
      "self-update",
      "invoices/a%2F",
    ]) {
      expect(checkApiPath("GET", p).ok).toBe(false);
    }
    expect(checkApiPath("DELETE", "companies/abc").ok).toBe(false);
  });
});

describe("helpers", () => {
  it("compact drops empty values", () => {
    expect(compact({ a: 1, b: null, c: "", d: [], e: {}, f: { g: "" }, h: 0 })).toEqual({ a: 1, h: 0 });
  });
  it("deepMerge merges objects and replaces arrays", () => {
    expect(deepMerge({ a: { b: 1, c: 2 }, l: [1, 2] }, { a: { c: 3 }, l: [9] })).toEqual({ a: { b: 1, c: 3 }, l: [9] });
  });
  it("logger redacts secret-looking fields", () => {
    const lines: string[] = [];
    createLogger("info", (l) => lines.push(l)).info("x", { access_token: "abc", password: "p", user: "u" });
    const rec = JSON.parse(lines[0]!);
    expect(rec.access_token).toBe("[redacted]");
    expect(rec.password).toBe("[redacted]");
    expect(rec.user).toBe("u");
  });
});

describe("tool catalogue", () => {
  it("has unique names, titles and descriptions", () => {
    const names = ALL_TOOLS.map((t) => t.name);
    expect(new Set(names).size).toBe(names.length);
    for (const t of ALL_TOOLS) {
      expect(t.name).toMatch(/^[a-z][a-z0-9_]{2,63}$/);
      expect(t.title.length).toBeGreaterThan(3);
      expect(t.description.length).toBeGreaterThan(20);
    }
  });
  it("READ_ONLY keeps only read tools and DISABLED_TOOLS removes tools", () => {
    const ro = enabledTools({ readOnly: true, disabledTools: new Set() });
    expect(ro.every((t) => t.readOnly)).toBe(true);
    expect(ro.length).toBeGreaterThan(10);
    const some = enabledTools({ readOnly: false, disabledTools: new Set(["api_request", "send_email"]) });
    expect(some.map((t) => t.name)).not.toContain("api_request");
    expect(some.length).toBe(ALL_TOOLS.length - 2);
  });
});
