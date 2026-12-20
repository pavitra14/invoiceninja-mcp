import { z } from "zod";
import { fmtClient } from "../../invoiceninja/format.js";
import { defineTool, hashedId, jsonResult } from "../tool.js";

export const clientTools = [
  defineTool({
    name: "list_clients",
    title: "List clients",
    category: "Clients",
    description: "List clients with their contacts, balance and amount paid. Optionally search by name.",
    readOnly: true,
    input: { search: z.string().optional(), include_archived: z.boolean().default(false) },
    async handler({ search, include_archived }, { client }) {
      const rows = await client.list("clients", {
        filter: search,
        status: include_archived ? "active,archived" : "active",
      });
      return jsonResult(rows.map(fmtClient));
    },
  }),
  defineTool({
    name: "get_client",
    title: "Get a client",
    category: "Clients",
    description: "Get one client by id.",
    readOnly: true,
    input: { id: hashedId },
    async handler({ id }, { client }) {
      return jsonResult(fmtClient(await client.one(`clients/${id}`)));
    },
  }),
  defineTool({
    name: "create_client",
    title: "Create a client",
    category: "Clients",
    description:
      "Create a client (company or person) with one primary contact. For every other client field use create_record.",
    input: {
      name: z.string().min(1),
      contact_first_name: z.string().optional(),
      contact_last_name: z.string().optional(),
      email: z.string().email().optional(),
      phone: z.string().optional(),
      website: z.string().optional(),
      address: z.string().optional(),
      city: z.string().optional(),
      state: z.string().optional(),
      postal_code: z.string().optional(),
      country_id: z.string().optional().describe("Numeric country id, see statics section countries"),
      currency_id: z.string().optional().describe("Numeric currency id, see statics section currencies"),
      notes: z.string().optional().describe("Private notes"),
    },
    async handler(a, { client }) {
      const body: Record<string, unknown> = {
        name: a.name,
        website: a.website,
        address1: a.address,
        city: a.city,
        state: a.state,
        postal_code: a.postal_code,
        country_id: a.country_id,
        private_notes: a.notes,
        contacts: [
          {
            first_name: a.contact_first_name ?? "",
            last_name: a.contact_last_name ?? "",
            email: a.email ?? "",
            phone: a.phone ?? "",
            send_email: true,
            is_primary: true,
          },
        ],
      };
      if (a.currency_id) body.settings = { currency_id: a.currency_id };
      return jsonResult(fmtClient((await client.json("POST", "clients", { body })).data));
    },
  }),
  defineTool({
    name: "update_client",
    title: "Update a client",
    category: "Clients",
    description: "Update a client's name, website, phone or private notes. For any other field use update_record.",
    input: {
      id: hashedId,
      name: z.string().optional(),
      website: z.string().optional(),
      phone: z.string().optional(),
      notes: z.string().optional(),
    },
    async handler({ id, notes, ...rest }, { client }) {
      const cur = await client.one(`clients/${id}`);
      const body = { ...cur, ...Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined)) };
      if (notes !== undefined) body.private_notes = notes;
      return jsonResult(fmtClient((await client.json("PUT", `clients/${id}`, { body })).data));
    },
  }),
];
