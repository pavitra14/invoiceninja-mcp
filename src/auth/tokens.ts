import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto";

/**
 * Stateless signed tokens: base64url(JSON payload) + "." + base64url(HMAC-SHA256).
 * Every artifact this server issues (client ids, auth codes, access and refresh tokens)
 * is one of these, so no database is needed. Rotating the signing key (by changing
 * MCP_LOGIN_PASSWORD or MCP_SIGNING_SECRET) revokes all of them at once.
 */
export type TokenType = "client" | "code" | "at" | "rt";

export interface TokenPayload {
  t: TokenType;
  exp: number;
  [k: string]: unknown;
}

export const now = () => Math.floor(Date.now() / 1000);
export const sha256 = (s: string) => createHash("sha256").update(s).digest();
export const hashId = (s: string) => sha256(s).toString("base64url");

export class TokenSigner {
  constructor(private readonly key: Buffer) {}

  sign(payload: TokenPayload): string {
    const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
    return `${body}.${this.mac(body)}`;
  }

  verify<T extends TokenPayload = TokenPayload>(token: unknown, type: TokenType): T | null {
    if (typeof token !== "string" || token.length > 8192) return null;
    const dot = token.indexOf(".");
    if (dot <= 0 || dot !== token.lastIndexOf(".")) return null;
    const body = token.slice(0, dot);
    const mac = Buffer.from(token.slice(dot + 1));
    const want = Buffer.from(this.mac(body));
    if (mac.length !== want.length || !timingSafeEqual(mac, want)) return null;
    let p: T;
    try {
      p = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as T;
    } catch {
      return null;
    }
    if (!p || p.t !== type || typeof p.exp !== "number" || p.exp < now()) return null;
    return p;
  }

  private mac(body: string) {
    return createHmac("sha256", this.key).update(body).digest("base64url");
  }
}

export const newJti = () => randomUUID();

/** Constant-time password comparison (hashes first so lengths never leak). */
export function safeEqual(given: string, expected: string): boolean {
  return timingSafeEqual(sha256(given), sha256(expected));
}
