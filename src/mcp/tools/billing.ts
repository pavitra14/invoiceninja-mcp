import { z } from "zod";
import { QUOTE_STATUS } from "../../invoiceninja/constants.js";
import { fmtInvoice, fmtPayment, fmtQuote } from "../../invoiceninja/format.js";
import { compact, defineTool, hashedId, isoDate, jsonResult, lineItem, today, toLineItems } from "../tool.js";

const archived = (include: boolean) => (include ? "active,archived" : "active");

export const quoteTools = [
  defineTool({
    name: "list_quotes",
    title: "List quotes",
    category: "Quotes",
    description:
      "List quotes. Filter by client, project, iteration or status (draft, sent, approved, converted, expired, or open for the first three).",
    readOnly: true,
    input: {
      client_id: z.string().optional(),
      project_id: z.string().optional(),
      iteration_id: z.string().optional(),
      status: z.enum(["draft", "sent", "approved", "converted", "expired", "open"]).optional(),
      include_archived: z.boolean().default(false),
    },
    async handler({ client_id, project_id, iteration_id, status, include_archived }, { client, config }) {
      const cs = status === "open" ? "draft,sent,approved" : status;
      let qs = (await client.list("quotes", { client_id, client_status: cs, status: archived(include_archived) })).map(
        (q) => fmtQuote(q, config.fields),
      );
      if (client_id) qs = qs.filter((q) => q.client_id === client_id);
      if (project_id) qs = qs.filter((q) => q.project_id === project_id);
      if (iteration_id) qs = qs.filter((q) => q.iteration_id === iteration_id);
      return jsonResult(qs);
    },
  }),
  defineTool({
    name: "get_quote",
    title: "Get a quote",
    category: "Quotes",
    description: "Get one quote with its line items.",
    readOnly: true,
    input: { id: hashedId },
    async handler({ id }, { client, config }) {
      return jsonResult(fmtQuote(await client.one(`quotes/${id}`), config.fields));
    },
  }),
  defineTool({
    name: "create_quote",
    title: "Create a quote",
    category: "Quotes",
    description: "Create a draft quote for a client, optionally tied to a project and an iteration. It is not emailed.",
    input: {
      client_id: hashedId,
      project_id: hashedId.optional(),
      iteration_id: hashedId.optional().describe("The iteration (task) this quote prices"),
      items: z.array(lineItem).min(1),
      valid_until: isoDate.optional(),
      public_notes: z.string().optional(),
      terms: z.string().optional(),
    },
    async handler(a, { client, config }) {
      const body = {
        client_id: a.client_id,
        project_id: a.project_id,
        line_items: toLineItems(a.items),
        due_date: a.valid_until,
        public_notes: a.public_notes,
        terms: a.terms,
        [config.fields.quoteIteration]: a.iteration_id ?? "",
      };
      return jsonResult(fmtQuote((await client.json("POST", "quotes", { body })).data, config.fields));
    },
  }),
  defineTool({
    name: "update_quote",
    title: "Update a quote",
    category: "Quotes",
    description: "Replace a quote's line items, notes, validity date, project or iteration.",
    input: {
      id: hashedId,
      items: z.array(lineItem).optional(),
      valid_until: isoDate.optional(),
      public_notes: z.string().optional(),
      project_id: hashedId.optional(),
      iteration_id: hashedId.optional(),
    },
    async handler(a, { client, config }) {
      const body = { ...(await client.one(`quotes/${a.id}`)) };
      if (a.items) body.line_items = toLineItems(a.items);
      if (a.valid_until !== undefined) body.due_date = a.valid_until;
      if (a.public_notes !== undefined) body.public_notes = a.public_notes;
      if (a.project_id !== undefined) body.project_id = a.project_id;
      if (a.iteration_id !== undefined) body[config.fields.quoteIteration] = a.iteration_id;
      return jsonResult(fmtQuote((await client.json("PUT", `quotes/${a.id}`, { body })).data, config.fields));
    },
  }),
  defineTool({
    name: "mark_quote_sent",
    title: "Mark a quote sent",
    category: "Quotes",
    description: "Mark a quote as sent. No email is sent.",
    input: { id: hashedId },
    async handler({ id }, { client, config }) {
      await client.json("POST", "quotes/bulk", { body: { action: "mark_sent", ids: [id] } });
      return jsonResult(fmtQuote(await client.one(`quotes/${id}`), config.fields));
    },
  }),
  defineTool({
    name: "approve_quote",
    title: "Approve a quote",
    category: "Quotes",
    description: "Mark a quote as approved by the client.",
    input: { id: hashedId },
    async handler({ id }, { client, config }) {
      await client.json("POST", "quotes/bulk", { body: { action: "approve", ids: [id] } });
      return jsonResult(fmtQuote(await client.one(`quotes/${id}`), config.fields));
    },
  }),
  defineTool({
    name: "convert_quote_to_invoice",
    title: "Convert a quote to an invoice",
    category: "Quotes",
    description: "Convert a quote into a draft invoice and return both.",
    input: { id: hashedId },
    async handler({ id }, { client, config }) {
      await client.json("POST", "quotes/bulk", { body: { action: "convert", ids: [id] } });
      const q = await client.one(`quotes/${id}`);
      if (!q.invoice_id)
        return jsonResult({
          quote: fmtQuote(q, config.fields),
          note: `Quote status is now ${QUOTE_STATUS[String(q.status_id)]}; no invoice id came back yet. Check list_invoices.`,
        });
      return jsonResult({
        quote: fmtQuote(q, config.fields),
        invoice: fmtInvoice(await client.one(`invoices/${q.invoice_id}`), config.fields),
      });
    },
  }),
];

export const invoiceTools = [
  defineTool({
    name: "list_invoices",
    title: "List invoices",
    category: "Invoices & payments",
    description:
      "List invoices with paid state, balance due and whether they're overdue. Filter by client, project, or status: unpaid, overdue, paid, draft, all.",
    readOnly: true,
    input: {
      client_id: z.string().optional(),
      project_id: z.string().optional(),
      status: z.enum(["unpaid", "overdue", "paid", "draft", "all"]).default("all"),
      include_archived: z.boolean().default(false),
    },
    async handler({ client_id, project_id, status, include_archived }, { client, config }) {
      const cs = status === "all" ? undefined : status;
      let is = (
        await client.list("invoices", { client_id, client_status: cs, status: archived(include_archived) })
      ).map((i) => fmtInvoice(i, config.fields));
      if (client_id) is = is.filter((i) => i.client_id === client_id);
      if (project_id) is = is.filter((i) => i.project_id === project_id);
      return jsonResult(is);
    },
  }),
  defineTool({
    name: "get_invoice",
    title: "Get an invoice",
    category: "Invoices & payments",
    description: "Get one invoice with its line items and payment state.",
    readOnly: true,
    input: { id: hashedId },
    async handler({ id }, { client, config }) {
      return jsonResult(fmtInvoice(await client.one(`invoices/${id}`), config.fields));
    },
  }),
  defineTool({
    name: "create_invoice",
    title: "Create an invoice",
    category: "Invoices & payments",
    description:
      "Create a draft invoice for a client, optionally tied to a project and an iteration. It is not emailed.",
    input: {
      client_id: hashedId,
      project_id: hashedId.optional(),
      iteration_id: hashedId.optional(),
      items: z.array(lineItem).min(1),
      due_date: isoDate.optional(),
      public_notes: z.string().optional(),
      po_number: z.string().optional(),
    },
    async handler(a, { client, config }) {
      const body = {
        client_id: a.client_id,
        project_id: a.project_id,
        line_items: toLineItems(a.items),
        due_date: a.due_date,
        public_notes: a.public_notes,
        po_number: a.po_number,
        [config.fields.invoiceIteration]: a.iteration_id ?? "",
      };
      return jsonResult(fmtInvoice((await client.json("POST", "invoices", { body })).data, config.fields));
    },
  }),
  defineTool({
    name: "mark_invoice_sent",
    title: "Mark an invoice sent",
    category: "Invoices & payments",
    description: "Mark an invoice as sent. No email is sent.",
    input: { id: hashedId },
    async handler({ id }, { client, config }) {
      await client.json("POST", "invoices/bulk", { body: { action: "mark_sent", ids: [id] } });
      return jsonResult(fmtInvoice(await client.one(`invoices/${id}`), config.fields));
    },
  }),
  defineTool({
    name: "record_payment",
    title: "Record a payment",
    category: "Invoices & payments",
    description:
      "Record a payment you received against an invoice. Bookkeeping only: it does not charge anyone. Amount defaults to the invoice's balance due.",
    input: {
      invoice_id: hashedId,
      amount: z.number().positive().optional(),
      date: isoDate.optional().describe("Default today"),
      reference: z.string().optional().describe("e.g. bank or UPI reference"),
      type_id: z.string().optional().describe("Payment type id, see statics section payment_types"),
    },
    async handler({ invoice_id, amount, date, reference, type_id }, { client, config }) {
      const inv = await client.one(`invoices/${invoice_id}`);
      if (String(inv.status_id) === "1")
        await client.json("POST", "invoices/bulk", { body: { action: "mark_sent", ids: [invoice_id] } });
      const amt = amount ?? Number(inv.balance);
      const body = {
        client_id: inv.client_id,
        amount: amt,
        date: date ?? today(),
        transaction_reference: reference ?? "",
        type_id,
        invoices: [{ invoice_id, amount: amt }],
      };
      const pay = (await client.json("POST", "payments", { body })).data;
      return jsonResult({
        payment: fmtPayment(pay),
        invoice: fmtInvoice(await client.one(`invoices/${invoice_id}`), config.fields),
      });
    },
  }),
  defineTool({
    name: "list_payments",
    title: "List payments",
    category: "Invoices & payments",
    description: "List payments received, optionally for one client.",
    readOnly: true,
    input: { client_id: z.string().optional() },
    async handler({ client_id }, { client }) {
      let ps = (await client.list("payments", { client_id })).map(fmtPayment);
      if (client_id) ps = ps.filter((p) => p.client_id === client_id);
      return jsonResult(ps);
    },
  }),
  defineTool({
    name: "refund_payment",
    title: "Refund a payment",
    category: "Invoices & payments",
    description:
      "Refund all or part of a recorded payment. With gateway_refund false (the default) it only records the refund in Invoice Ninja. gateway_refund true sends real money back through the payment gateway: only use it after the user has approved that exact refund.",
    destructive: true,
    external: true,
    input: {
      payment_id: hashedId,
      amount: z.number().positive(),
      invoices: z
        .array(z.object({ invoice_id: hashedId, amount: z.number().positive() }))
        .optional()
        .describe("Which invoices the refund applies to"),
      date: isoDate.optional(),
      gateway_refund: z.boolean().default(false),
      email_receipt: z.boolean().default(false).describe("Email the client a refund receipt"),
    },
    async handler(a, { client }) {
      const body = {
        id: a.payment_id,
        amount: a.amount,
        invoices: a.invoices ?? [],
        date: a.date ?? today(),
        gateway_refund: a.gateway_refund,
        send_email: a.email_receipt,
      };
      return jsonResult(compact((await client.json("POST", "payments/refund", { body })).data));
    },
  }),
];
