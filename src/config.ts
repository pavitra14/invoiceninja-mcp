import { createHash } from "node:crypto";
import { z } from "zod";

/**
 * Runtime configuration, read once from environment variables.
 * Every option is documented in docs/configuration.md.
 */
export interface Config {
  /** Public origin of this server, e.g. https://crm.example.com (no trailing slash). */
  publicUrl: string;
  /** Path the MCP endpoint is served on, e.g. /mcp. OAuth endpoints live under it. */
  mcpPath: string;
  /** Base URL of the Invoice Ninja instance, e.g. https://invoices.example.com. */
  invoiceNinjaUrl: string;
  /** Invoice Ninja API token. Never logged. */
  invoiceNinjaToken: string;
  /** Optional X-API-SECRET header value, for Invoice Ninja installs that set API_SECRET. */
  invoiceNinjaApiSecret: string | undefined;
  /** Password asked on the OAuth consent page. */
  loginPassword: string;
  /** HMAC key for every token this server issues. Derived from the password and the optional secret. */
  signingKey: Buffer;
  port: number;
  host: string;
  /** Redirect hosts allowed in dynamic client registration. "*" allows any https host. */
  allowedRedirectHosts: string[];
  accessTokenTtl: number;
  refreshTokenTtl: number;
  /** Tools that are not registered at all. */
  disabledTools: Set<string>;
  /** When true, only tools that read are registered. */
  readOnly: boolean;
  /** Which Invoice Ninja custom fields hold project/iteration metadata. */
  fields: FieldMapping;
  /** Choices offered for the project status field. */
  projectStatuses: string[];
  serverName: string;
  logLevel: "debug" | "info" | "warn" | "error";
  /** Trust X-Forwarded-* headers (behind a reverse proxy such as Traefik, Caddy or Cloudflare). */
  trustProxy: boolean;
  version: string;
}

export type CustomField = "custom_value1" | "custom_value2" | "custom_value3" | "custom_value4";

export interface FieldMapping {
  projectStatus: CustomField;
  projectDeployed: CustomField;
  projectDeployedUrl: CustomField;
  iterationDeployed: CustomField;
  iterationDeployedUrl: CustomField;
  quoteIteration: CustomField;
  invoiceIteration: CustomField;
}

const customField = z.enum(["custom_value1", "custom_value2", "custom_value3", "custom_value4"]);
const list = (s: string | undefined) =>
  (s ?? "")
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);

const EnvSchema = z.object({
  PUBLIC_URL: z.string().url(),
  MCP_PATH: z
    .string()
    .regex(/^\/[A-Za-z0-9/_-]*[A-Za-z0-9_-]$/, "MCP_PATH must look like /mcp")
    .default("/mcp"),
  IN_URL: z.string().url(),
  IN_API_TOKEN: z.string().default(""),
  IN_API_SECRET: z.string().optional(),
  MCP_LOGIN_PASSWORD: z.string().default(""),
  MCP_SIGNING_SECRET: z.string().optional(),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  HOST: z.string().default("0.0.0.0"),
  OAUTH_ALLOWED_REDIRECT_HOSTS: z.string().default("claude.ai,claude.com,localhost,127.0.0.1,[::1]"),
  ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().min(60).max(86_400).default(3600),
  REFRESH_TOKEN_TTL_SECONDS: z.coerce
    .number()
    .int()
    .min(3600)
    .max(60 * 60 * 24 * 365)
    .default(60 * 60 * 24 * 60),
  DISABLED_TOOLS: z.string().optional(),
  READ_ONLY: z
    .enum(["true", "false", "1", "0"])
    .default("false")
    .transform((v) => v === "true" || v === "1"),
  FIELD_PROJECT_STATUS: customField.default("custom_value1"),
  FIELD_PROJECT_DEPLOYED: customField.default("custom_value2"),
  FIELD_PROJECT_DEPLOYED_URL: customField.default("custom_value3"),
  FIELD_ITERATION_DEPLOYED: customField.default("custom_value1"),
  FIELD_ITERATION_DEPLOYED_URL: customField.default("custom_value2"),
  FIELD_QUOTE_ITERATION: customField.default("custom_value1"),
  FIELD_INVOICE_ITERATION: customField.default("custom_value1"),
  PROJECT_STATUSES: z.string().default("Lead,Quoted,In progress,In review,Live,Done,On hold"),
  SERVER_NAME: z.string().default("invoice-ninja"),
  LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),
  TRUST_PROXY: z
    .enum(["true", "false", "1", "0"])
    .default("true")
    .transform((v) => v === "true" || v === "1"),
});

export const MIN_PASSWORD_LENGTH = 12;

export function loadConfig(env: NodeJS.ProcessEnv = process.env, version = "0.0.0"): Config {
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`Invalid configuration: ${issues}`);
  }
  const e = parsed.data;
  const fields: FieldMapping = {
    projectStatus: e.FIELD_PROJECT_STATUS,
    projectDeployed: e.FIELD_PROJECT_DEPLOYED,
    projectDeployedUrl: e.FIELD_PROJECT_DEPLOYED_URL,
    iterationDeployed: e.FIELD_ITERATION_DEPLOYED,
    iterationDeployedUrl: e.FIELD_ITERATION_DEPLOYED_URL,
    quoteIteration: e.FIELD_QUOTE_ITERATION,
    invoiceIteration: e.FIELD_INVOICE_ITERATION,
  };
  const projectFields = [fields.projectStatus, fields.projectDeployed, fields.projectDeployedUrl];
  const iterationFields = [fields.iterationDeployed, fields.iterationDeployedUrl];
  if (new Set(projectFields).size !== projectFields.length)
    throw new Error("Invalid configuration: FIELD_PROJECT_* must be three different custom fields");
  if (new Set(iterationFields).size !== iterationFields.length)
    throw new Error("Invalid configuration: FIELD_ITERATION_* must be two different custom fields");

  return {
    publicUrl: e.PUBLIC_URL.replace(/\/+$/, ""),
    mcpPath: e.MCP_PATH,
    invoiceNinjaUrl: e.IN_URL.replace(/\/+$/, ""),
    invoiceNinjaToken: e.IN_API_TOKEN,
    invoiceNinjaApiSecret: e.IN_API_SECRET || undefined,
    loginPassword: e.MCP_LOGIN_PASSWORD,
    signingKey: createHash("sha256")
      // The "in-mcp-v1" label is part of the key: changing it signs every client out.
      .update(`in-mcp-v1|${e.MCP_LOGIN_PASSWORD}|${e.MCP_SIGNING_SECRET ?? ""}`)
      .digest(),
    port: e.PORT,
    host: e.HOST,
    allowedRedirectHosts: list(e.OAUTH_ALLOWED_REDIRECT_HOSTS).map((h) => h.toLowerCase()),
    accessTokenTtl: e.ACCESS_TOKEN_TTL_SECONDS,
    refreshTokenTtl: e.REFRESH_TOKEN_TTL_SECONDS,
    disabledTools: new Set(list(e.DISABLED_TOOLS)),
    readOnly: e.READ_ONLY,
    fields,
    projectStatuses: list(e.PROJECT_STATUSES),
    serverName: e.SERVER_NAME,
    logLevel: e.LOG_LEVEL,
    trustProxy: e.TRUST_PROXY,
    version,
  };
}

export const passwordReady = (c: Config) => c.loginPassword.length >= MIN_PASSWORD_LENGTH;
