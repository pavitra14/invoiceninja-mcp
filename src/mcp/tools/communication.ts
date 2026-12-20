import { z } from "zod";
import { EMAIL_TEMPLATES } from "../../invoiceninja/constants.js";
import { compact, defineTool, hashedId, jsonResult } from "../tool.js";

export const communicationTools = [
  defineTool({
    name: "send_email",
    title: "Email a document to the client",
    category: "Email",
    description:
      "Email an invoice, quote, credit, purchase order or payment receipt to the client (or vendor) with an Invoice Ninja template. This contacts someone outside: only call it after the user approved this exact email.",
    external: true,
    input: {
      entity: z.enum(["invoice", "quote", "credit", "purchase_order", "payment"]),
      id: hashedId,
      template: z.enum(EMAIL_TEMPLATES).optional().describe("Defaults to the entity's own template"),
      subject: z.string().optional(),
      body: z.string().optional(),
      cc_email: z.string().email().optional(),
    },
    async handler(a, { client }) {
      const template =
        a.template ?? (a.entity === "purchase_order" ? "email_template_purchase_order" : `email_template_${a.entity}`);
      const r = await client.json("POST", "emails", {
        body: { entity: a.entity, entity_id: a.id, template, subject: a.subject, body: a.body, cc_email: a.cc_email },
      });
      return jsonResult(compact(r.data ?? r), "Email queued");
    },
  }),
  defineTool({
    name: "email_history",
    title: "Email history",
    category: "Email",
    description:
      "Email history (sent, delivered, opened, bounced) for one invoice, quote, credit, recurring invoice or purchase order, or for a whole client.",
    readOnly: true,
    input: {
      entity: z.enum(["invoice", "quote", "credit", "recurring_invoice", "purchase_order", "client"]),
      id: hashedId,
    },
    async handler({ entity: e, id }, { client }) {
      const r =
        e === "client"
          ? await client.json("POST", `emails/clientHistory/${id}`)
          : await client.json("POST", "emails/entityHistory", { body: { entity: e, entity_id: id } });
      return jsonResult(compact(r.data ?? r));
    },
  }),
];
