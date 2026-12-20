import { z } from "zod";
import { compact, defineTool, fileResult, hashedId, isoDate, jsonResult } from "../tool.js";

const UPLOADABLE = [
  "clients",
  "invoices",
  "quotes",
  "credits",
  "payments",
  "projects",
  "tasks",
  "expenses",
  "recurring_expenses",
  "vendors",
  "purchase_orders",
  "products",
  "recurring_invoices",
  "companies",
  "group_settings",
  "locations",
] as const;
const MAX_UPLOAD = 20 * 1024 * 1024;

export const fileTools = [
  defineTool({
    name: "get_pdf",
    title: "Get a PDF",
    category: "Files & documents",
    description: "Get the PDF of an invoice, quote, credit or purchase order, or an invoice's delivery note.",
    readOnly: true,
    input: {
      entity: z.enum(["invoices", "quotes", "credits", "purchase_orders"]),
      id: hashedId,
      delivery_note: z.boolean().default(false),
    },
    async handler({ entity: e, id, delivery_note }, { client }) {
      const r = await client.raw(
        "GET",
        `${e}/${id}/${delivery_note && e === "invoices" ? "delivery_note" : "download"}`,
      );
      if (!r.isFile)
        throw new Error(`Expected a PDF from Invoice Ninja, got: ${JSON.stringify(r.json ?? r.text).slice(0, 300)}`);
      return fileResult(r.buf, r.mime, `${e.slice(0, -1)}-${id}${delivery_note ? "-delivery-note" : ""}.pdf`, "PDF");
    },
  }),
  defineTool({
    name: "client_statement",
    title: "Client statement",
    category: "Files & documents",
    description:
      "Make a client statement PDF for a date range. email_to_client also emails it to the client: only with the user's approval.",
    external: true,
    input: {
      client_id: hashedId,
      start_date: isoDate,
      end_date: isoDate,
      show_payments_table: z.boolean().default(true),
      show_aging_table: z.boolean().default(true),
      show_credits_table: z.boolean().default(true),
      status: z.enum(["all", "paid", "unpaid"]).default("all"),
      email_to_client: z.boolean().default(false),
    },
    async handler({ email_to_client, ...body }, { client }) {
      const r = await client.raw("POST", "client_statement", {
        body,
        query: email_to_client ? { send_email: "true" } : undefined,
      });
      if (!r.isFile) return jsonResult(r.json ?? r.text);
      return fileResult(
        r.buf,
        r.mime,
        `statement-${body.client_id}-${body.start_date}-${body.end_date}.pdf`,
        "Statement",
      );
    },
  }),
  defineTool({
    name: "upload_document",
    title: "Attach a file",
    category: "Files & documents",
    description:
      "Attach a file (base64, up to 20 MB) to a client, invoice, quote, credit, payment, project, task, expense, vendor, purchase order, product and more.",
    input: {
      entity: z.enum(UPLOADABLE),
      id: hashedId,
      filename: z.string().regex(/^[^/\\\0]{1,200}$/),
      content_base64: z.string().min(1),
      is_public: z.boolean().default(false).describe("Visible to the client in the client portal"),
    },
    async handler(a, { client }) {
      const buf = Buffer.from(a.content_base64, "base64");
      if (!buf.length || buf.length > MAX_UPLOAD) throw new Error("The file must be between 1 byte and 20 MB.");
      const form = (spoofPut: boolean) => {
        const f = new FormData();
        f.append("documents[]", new Blob([new Uint8Array(buf)]), a.filename);
        f.append("is_public", a.is_public ? "1" : "0");
        if (spoofPut) f.append("_method", "PUT");
        return f;
      };
      // Invoice Ninja's own web app posts uploads with _method=PUT; try a plain POST first.
      let r = await client.raw("POST", `${a.entity}/${a.id}/upload`, { form: form(false), okStatuses: [405] });
      if (r.status === 405) r = await client.raw("POST", `${a.entity}/${a.id}/upload`, { form: form(true) });
      const docs: any[] = (!r.isFile && r.json?.data?.documents) || [];
      return jsonResult(
        compact(
          docs.length
            ? docs.map((d) => ({ id: d.id, name: d.name, size: d.size, is_public: d.is_public }))
            : r.isFile
              ? "ok"
              : r.json,
        ),
        "Uploaded",
      );
    },
  }),
  defineTool({
    name: "download_document",
    title: "Download an attached file",
    category: "Files & documents",
    description:
      "Download a document attached to any record, by document id (see list_records with entity documents, or include=documents).",
    readOnly: true,
    input: { id: hashedId },
    async handler({ id }, { client }) {
      const meta = await client.one(`documents/${id}`);
      const r = await client.raw("GET", `documents/${id}/download`);
      if (!r.isFile) return jsonResult(r.json ?? r.text);
      return fileResult(r.buf, r.mime, meta?.name ?? `document-${id}`, "Document");
    },
  }),
];
