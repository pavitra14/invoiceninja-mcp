/**
 * Thin client for the Invoice Ninja v5 REST API (https://api-docs.invoicing.co).
 * Handles auth headers, JSON and multipart bodies, binary downloads, timeouts and errors.
 */
export interface RequestOptions {
  query?: Record<string, string | number | boolean | undefined | null>;
  body?: unknown;
  form?: FormData;
  /** HTTP statuses to return instead of throwing. */
  okStatuses?: number[];
}

export type RawResponse =
  | { status: number; isFile: true; buf: Buffer; mime: string; ext: string }
  | { status: number; isFile: false; json: any; text?: string };

export class InvoiceNinjaError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = "InvoiceNinjaError";
  }
}

const FILE_MIME = /^(application\/(pdf|zip|octet-stream|vnd\.[\w.+-]+)|image\/[\w.+-]+|text\/csv)$/;
const EXT: Record<string, string> = { "application/pdf": "pdf", "application/zip": "zip", "text/csv": "csv" };

export interface InvoiceNinjaClientOptions {
  baseUrl: string;
  token: string;
  apiSecret?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export class InvoiceNinjaClient {
  private readonly fetchImpl: typeof fetch;
  constructor(private readonly opts: InvoiceNinjaClientOptions) {
    this.fetchImpl = opts.fetchImpl ?? fetch;
  }

  get configured(): boolean {
    return Boolean(this.opts.token);
  }

  /** Any request; returns parsed JSON or a file buffer. */
  async raw(
    method: string,
    path: string,
    { query, body, form, okStatuses = [] }: RequestOptions = {},
  ): Promise<RawResponse> {
    if (!this.opts.token) throw new InvoiceNinjaError("IN_API_TOKEN is not set on the MCP server.", 0);
    const url = new URL(`${this.opts.baseUrl}/api/v1/${path.replace(/^\/+/, "")}`);
    for (const [k, v] of Object.entries(query ?? {}))
      if (v !== undefined && v !== null && v !== "") url.searchParams.set(k, String(v));
    const hasBody = body !== undefined && body !== null && method !== "GET";
    const headers: Record<string, string> = {
      "X-API-TOKEN": this.opts.token,
      "X-Requested-With": "XMLHttpRequest",
      Accept: "application/json",
    };
    if (this.opts.apiSecret) headers["X-API-SECRET"] = this.opts.apiSecret;
    if (hasBody && !form) headers["Content-Type"] = "application/json";

    let r: Response;
    try {
      r = await this.fetchImpl(url, {
        method,
        headers,
        body: form ?? (hasBody ? JSON.stringify(body) : undefined),
        signal: AbortSignal.timeout(this.opts.timeoutMs ?? 60_000),
      });
    } catch (e) {
      throw new InvoiceNinjaError(`Could not reach Invoice Ninja (${(e as Error).message})`, 0);
    }
    const mime = (r.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
    if (r.ok && FILE_MIME.test(mime)) {
      const buf = Buffer.from(await r.arrayBuffer());
      return { status: r.status, isFile: true, buf, mime, ext: EXT[mime] ?? mime.split("/")[1] ?? "bin" };
    }
    const text = await r.text();
    let json: any;
    try {
      json = text ? JSON.parse(text) : {};
    } catch {
      json = undefined;
    }
    if (!r.ok && !okStatuses.includes(r.status)) {
      const msg = json?.message ?? (text.slice(0, 300) || r.statusText);
      const errs = json?.errors ? ` ${JSON.stringify(json.errors)}` : "";
      throw new InvoiceNinjaError(
        `Invoice Ninja ${method} ${path} failed (${r.status}): ${msg}${errs}`,
        r.status,
        json?.errors,
      );
    }
    return json === undefined
      ? { status: r.status, isFile: false, json: undefined, text: text.slice(0, 90_000) }
      : { status: r.status, isFile: false, json };
  }

  /** A request that must return JSON. */
  async json<T = any>(method: string, path: string, opts?: RequestOptions): Promise<T> {
    const r = await this.raw(method, path, opts);
    if (r.isFile) throw new InvoiceNinjaError(`Invoice Ninja ${method} ${path} returned a file`, r.status);
    return (r.json ?? { raw: r.text }) as T;
  }

  get<T = any>(path: string, query?: RequestOptions["query"]) {
    return this.json<T>("GET", path, { query });
  }

  /** The `data` of a single entity. */
  async one<T = any>(path: string, query?: RequestOptions["query"]): Promise<T> {
    return (await this.get<{ data: T }>(path, query)).data;
  }

  /** All rows of a list endpoint, following pagination up to `max` rows. */
  async list<T = any>(path: string, query: RequestOptions["query"] = {}, max = 1000): Promise<T[]> {
    const out: T[] = [];
    for (let page = 1; out.length < max; page++) {
      const r = await this.get<{ data: T[]; meta?: { pagination?: { total_pages?: number } } }>(path, {
        per_page: 100,
        ...query,
        page,
      });
      out.push(...(r.data ?? []));
      const total = r.meta?.pagination?.total_pages ?? 1;
      if (page >= total || !(r.data ?? []).length) break;
    }
    return out.slice(0, max);
  }
}
