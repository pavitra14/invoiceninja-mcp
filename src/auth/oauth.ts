import { createHash } from "node:crypto";
import express, { type Request, type Response, type Router } from "express";
import { MIN_PASSWORD_LENGTH, passwordReady, type Config } from "../config.js";
import type { Logger } from "../logger.js";
import { consentPage, errorPage, PAGE_CSP } from "./pages.js";
import { FailureLimiter, UsedSet } from "./rateLimit.js";
import { hashId, newJti, now, safeEqual, TokenSigner, type TokenPayload } from "./tokens.js";

/**
 * A small OAuth 2.1 authorization server, built into the MCP server so it needs no
 * external identity provider:
 *  - RFC 8414 / RFC 9728 discovery metadata
 *  - RFC 7591 dynamic client registration (stateless: the client_id is a signed token)
 *  - authorization code flow with PKCE (S256 only), consented with a single password
 *  - refresh tokens
 */
export interface ClientToken extends TokenPayload {
  t: "client";
  r: string[];
  n: string;
}
interface CodeToken extends TokenPayload {
  t: "code";
  j: string;
  c: string;
  r: string;
  ch: string;
}
export interface AccessToken extends TokenPayload {
  t: "at";
  c: string;
  aud: string;
  j: string;
}

const CODE_TTL = 300;
const CLIENT_TTL = 60 * 60 * 24 * 365 * 5;

export function oauthUrls(config: Config) {
  const base = `${config.publicUrl}${config.mcpPath}`;
  return {
    issuer: config.publicUrl,
    resource: base,
    authorize: `${base}/oauth/authorize`,
    token: `${base}/oauth/token`,
    register: `${base}/oauth/register`,
    resourceMetadata: `${config.publicUrl}/.well-known/oauth-protected-resource${config.mcpPath}`,
  };
}

export function isAllowedRedirect(uri: string, allowedHosts: string[]): boolean {
  let url: URL;
  try {
    url = new URL(uri);
  } catch {
    return false;
  }
  if (url.hash || url.username || url.password) return false;
  const host = url.hostname.toLowerCase();
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(host);
  if (url.protocol === "http:" && !loopback) return false;
  if (url.protocol !== "https:" && url.protocol !== "http:") return false;
  if (allowedHosts.includes("*")) return true;
  return allowedHosts.some((h) => host === h || (h.startsWith("*.") && host.endsWith(h.slice(1))));
}

export function createOAuthRouter(config: Config, signer: TokenSigner, log: Logger): Router {
  const router = express.Router();
  const urls = oauthUrls(config);
  const p = config.mcpPath;
  const limiter = new FailureLimiter();
  const usedCodes = new UsedSet();
  const instanceHost = new URL(config.invoiceNinjaUrl).host;

  const protectedResource = () => ({
    resource: urls.resource,
    authorization_servers: [urls.issuer],
    scopes_supported: ["crm"],
    bearer_methods_supported: ["header"],
    resource_name: `Invoice Ninja (${instanceHost})`,
  });
  const authServer = () => ({
    issuer: urls.issuer,
    authorization_endpoint: urls.authorize,
    token_endpoint: urls.token,
    registration_endpoint: urls.register,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none", "client_secret_post", "client_secret_basic"],
    scopes_supported: ["crm"],
  });
  for (const path of [
    "/.well-known/oauth-protected-resource",
    `/.well-known/oauth-protected-resource${p}`,
    `${p}/.well-known/oauth-protected-resource`,
  ]) {
    router.get(path, (_req, res) => res.json(protectedResource()));
  }
  for (const path of [
    "/.well-known/oauth-authorization-server",
    `/.well-known/oauth-authorization-server${p}`,
    `${p}/.well-known/oauth-authorization-server`,
    `${p}/.well-known/openid-configuration`,
  ]) {
    router.get(path, (_req, res) => res.json(authServer()));
  }

  // ---- Dynamic client registration ----
  router.post(`${p}/oauth/register`, (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const redirectUris = Array.isArray(body.redirect_uris) ? body.redirect_uris.map(String) : [];
    if (
      !redirectUris.length ||
      redirectUris.length > 10 ||
      !redirectUris.every((u) => isAllowedRedirect(u, config.allowedRedirectHosts))
    ) {
      log.warn("client registration refused", {
        redirect_hosts: redirectUris.map((u) => (URL.canParse(u) ? new URL(u).host : "invalid")),
      });
      return res.status(400).json({
        error: "invalid_redirect_uri",
        error_description: "redirect_uris must be https URLs on an allowed host (see OAUTH_ALLOWED_REDIRECT_HOSTS)",
      });
    }
    const clientName = String(body.client_name ?? "MCP client").slice(0, 100);
    const clientId = signer.sign({
      t: "client",
      r: redirectUris,
      n: clientName,
      exp: now() + CLIENT_TTL,
    } satisfies ClientToken);
    log.info("client registered", { client_name: clientName });
    res.status(201).json({
      client_id: clientId,
      client_id_issued_at: now(),
      client_name: clientName,
      redirect_uris: redirectUris,
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    });
  });

  // ---- Authorization ----
  type AuthParams = Record<
    | "response_type"
    | "client_id"
    | "redirect_uri"
    | "code_challenge"
    | "code_challenge_method"
    | "state"
    | "scope"
    | "resource",
    string
  >;
  const readParams = (src: Record<string, unknown>): AuthParams => ({
    response_type: String(src.response_type ?? ""),
    client_id: String(src.client_id ?? ""),
    redirect_uri: String(src.redirect_uri ?? ""),
    code_challenge: String(src.code_challenge ?? ""),
    code_challenge_method: String(src.code_challenge_method ?? ""),
    state: src.state == null ? "" : String(src.state),
    scope: src.scope == null ? "" : String(src.scope),
    resource: src.resource == null ? "" : String(src.resource),
  });
  const check = (ap: AuthParams): { fatal?: string; redirectError?: string; client?: ClientToken } => {
    const client = signer.verify<ClientToken>(ap.client_id, "client");
    if (!client) return { fatal: "Unknown client. Remove the connector and add it again." };
    if (!client.r.includes(ap.redirect_uri))
      return { fatal: "This redirect address is not registered for the client." };
    if (ap.response_type !== "code") return { redirectError: "unsupported_response_type", client };
    if (!ap.code_challenge || ap.code_challenge_method !== "S256") return { redirectError: "invalid_request", client };
    if (ap.resource && ap.resource !== urls.resource) return { redirectError: "invalid_target", client };
    return { client };
  };
  const redirectWith = (res: Response, uri: string, params: Record<string, string>) => {
    const u = new URL(uri);
    for (const [k, v] of Object.entries(params)) if (v) u.searchParams.set(k, v);
    res.redirect(302, u.toString());
  };
  const render = (res: Response, ap: AuthParams, client: ClientToken, status = 200, error?: string) => {
    res.setHeader("Content-Security-Policy", PAGE_CSP);
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Cache-Control", "no-store");
    res.status(status).send(
      consentPage({
        clientName: client.n,
        instanceHost,
        redirectHost: new URL(ap.redirect_uri).host,
        hidden: ap,
        passwordReady: passwordReady(config),
        minPasswordLength: MIN_PASSWORD_LENGTH,
        error,
      }),
    );
  };
  const handle = (req: Request, res: Response, submit: boolean) => {
    const ap = readParams(submit ? (req.body ?? {}) : (req.query as Record<string, unknown>));
    const chk = check(ap);
    if (chk.fatal || !chk.client) return res.status(400).send(errorPage(chk.fatal ?? "Invalid request"));
    if (chk.redirectError)
      return redirectWith(res, ap.redirect_uri, { error: chk.redirectError, state: ap.state, iss: urls.issuer });
    if (!submit) return render(res, ap, chk.client);

    const ip = (req.get("cf-connecting-ip") || req.ip || "unknown").slice(0, 64);
    if (limiter.blocked(ip)) {
      log.warn("sign-in locked", { ip });
      return render(res, ap, chk.client, 429, "Too many wrong tries. Wait 15 minutes and try again.");
    }
    const password = String((req.body as Record<string, unknown>)?.password ?? "");
    if (!passwordReady(config) || !safeEqual(password, config.loginPassword)) {
      limiter.fail(ip);
      log.warn("sign-in failed", { ip, client_name: chk.client.n });
      return render(res, ap, chk.client, 401, "That password is not right.");
    }
    const code = signer.sign({
      t: "code",
      j: newJti(),
      c: hashId(ap.client_id),
      r: ap.redirect_uri,
      ch: ap.code_challenge,
      exp: now() + CODE_TTL,
    } satisfies CodeToken);
    log.info("access granted", { client_name: chk.client.n });
    redirectWith(res, ap.redirect_uri, { code, state: ap.state, iss: urls.issuer });
  };
  router.get(`${p}/oauth/authorize`, (req, res) => handle(req, res, false));
  router.post(`${p}/oauth/authorize`, (req, res) => handle(req, res, true));

  // ---- Token ----
  const issue = (clientHash: string) => ({
    access_token: signer.sign({
      t: "at",
      c: clientHash,
      aud: urls.resource,
      j: newJti(),
      exp: now() + config.accessTokenTtl,
    } satisfies AccessToken),
    token_type: "Bearer",
    expires_in: config.accessTokenTtl,
    refresh_token: signer.sign({ t: "rt", c: clientHash, j: newJti(), exp: now() + config.refreshTokenTtl }),
    scope: "crm",
  });
  router.post(`${p}/oauth/token`, (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const b = (req.body ?? {}) as Record<string, unknown>;
    let clientId = b.client_id ? String(b.client_id) : "";
    const basic = req.get("authorization");
    if (!clientId && basic?.startsWith("Basic ")) {
      try {
        clientId = decodeURIComponent(Buffer.from(basic.slice(6), "base64").toString("utf8").split(":")[0] ?? "");
      } catch {
        clientId = "";
      }
    }
    if (!signer.verify<ClientToken>(clientId, "client")) return res.status(401).json({ error: "invalid_client" });
    const clientHash = hashId(clientId);

    if (b.grant_type === "authorization_code") {
      const code = signer.verify<CodeToken>(String(b.code ?? ""), "code");
      if (!code || code.c !== clientHash || usedCodes.has(code.j))
        return res.status(400).json({ error: "invalid_grant" });
      if (String(b.redirect_uri ?? "") !== code.r)
        return res.status(400).json({ error: "invalid_grant", error_description: "redirect_uri mismatch" });
      const verifier = String(b.code_verifier ?? "");
      const challenge = createHash("sha256").update(verifier).digest("base64url");
      if (!verifier || challenge !== code.ch)
        return res.status(400).json({ error: "invalid_grant", error_description: "PKCE check failed" });
      usedCodes.add(code.j, code.exp);
      return res.json(issue(clientHash));
    }
    if (b.grant_type === "refresh_token") {
      const rt = signer.verify(String(b.refresh_token ?? ""), "rt");
      if (!rt || rt.c !== clientHash) return res.status(400).json({ error: "invalid_grant" });
      return res.json(issue(clientHash));
    }
    return res.status(400).json({ error: "unsupported_grant_type" });
  });

  return router;
}

/** Express middleware: requires a valid access token for this resource. */
export function requireBearer(config: Config, signer: TokenSigner) {
  const urls = oauthUrls(config);
  const deny = (res: Response, desc: string) => {
    res.setHeader(
      "WWW-Authenticate",
      `Bearer realm="invoiceninja-mcp", error="invalid_token", error_description="${desc}", resource_metadata="${urls.resourceMetadata}"`,
    );
    res.status(401).json({ error: "invalid_token", error_description: desc });
  };
  return (req: Request, res: Response, next: () => void) => {
    const m = (req.get("authorization") ?? "").match(/^Bearer\s+(.+)$/i);
    if (!m?.[1]) return deny(res, "Missing bearer token");
    const at = signer.verify<AccessToken>(m[1].trim(), "at");
    if (!at || at.aud !== urls.resource) return deny(res, "Invalid or expired token");
    next();
  };
}
