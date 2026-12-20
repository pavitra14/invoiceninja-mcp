import type { AddressInfo } from "node:net";
import express from "express";

/**
 * A small in-memory stand-in for the Invoice Ninja v5 API, enough to exercise every tool
 * without a real instance. It checks the X-API-TOKEN header and mimics list pagination,
 * bulk actions, quote conversion, payments and PDF downloads.
 */
export const MOCK_TOKEN = "test-token";

export async function startMockInvoiceNinja() {
  const store: Record<string, Map<string, any>> = {};
  const requests: { method: string; path: string; body: any; query: any }[] = [];
  let seq = 0;
  const id = () => `id${(++seq).toString(36).padStart(4, "0")}`;
  const table = (name: string) => (store[name] ??= new Map());
  const put = (name: string, row: any) => {
    table(name).set(row.id, row);
    return row;
  };
  put("task_statuses", { id: "ts1", name: "Backlog" });
  put("task_statuses", { id: "ts2", name: "In progress" });
  put("task_statuses", { id: "ts3", name: "Done" });
  put("companies", { id: "co1", custom_fields: {}, settings: { name: "Test Co" } });

  const app = express();
  app.use(express.json({ limit: "30mb" }));
  app.use((req, res, next) => {
    requests.push({ method: req.method, path: req.path, body: req.body, query: req.query });
    if (req.get("X-API-TOKEN") !== MOCK_TOKEN) return void res.status(403).json({ message: "Invalid token" });
    next();
  });
  const r = express.Router();

  r.get(
    "/statics",
    (_q, s) => void s.json({ currencies: [{ id: "1", code: "USD" }], countries: [{ id: "356", name: "India" }] }),
  );
  r.post("/search", (q, s) => {
    const term = String(q.body?.search ?? "").toLowerCase();
    const clients = [...table("clients").values()].filter((c) => String(c.name).toLowerCase().includes(term));
    s.json({ clients });
  });
  r.post(
    "/emails",
    (q, s) =>
      void s.json({
        message: "Email queued",
        data: { entity: q.body.entity, entity_id: q.body.entity_id, template: q.body.template },
      }),
  );
  r.post("/reports/:type", (_q, s) => void s.json({ message: "Processing", hash: "h1" }));
  r.post("/reports/preview/:hash", (_q, s) => void s.json([{ "Invoice Number": "0001", Amount: 100 }]));
  r.post("/charts/:chart", (q, s) => void s.json({ chart: q.params.chart, body: q.body }));
  r.get("/activities", (_q, s) => void s.json({ data: [{ id: "a1", activity_type_id: "4" }] }));
  r.post("/payments/refund", (q, s) => {
    const pay = table("payments").get(q.body.id);
    if (!pay) return void s.status(404).json({ message: "not found" });
    pay.refunded = (pay.refunded ?? 0) + q.body.amount;
    s.json({ data: pay });
  });
  r.get("/:entity/:id/download", (_q, s) => {
    s.type("application/pdf").send(Buffer.from("%PDF-1.4 mock"));
  });
  r.post("/:entity/:id/upload", (q, s) => {
    const row = table(q.params.entity).get(q.params.id);
    if (!row) return void s.status(404).json({ message: "not found" });
    row.documents = [...(row.documents ?? []), { id: id(), name: "upload.bin", size: 4, is_public: false }];
    s.json({ data: row });
  });

  r.post("/:entity/bulk", (q, s) => {
    const { entity } = q.params as { entity: string };
    const { action, ids } = q.body as { action: string; ids: string[] };
    const rows = ids.map((i) => table(entity).get(i)).filter(Boolean);
    for (const row of rows) {
      if (action === "archive") row.archived_at = 1;
      if (action === "restore") row.archived_at = 0;
      if (action === "mark_sent" && String(row.status_id) === "1") row.status_id = "2";
      if (action === "approve") row.status_id = "3";
      if (action === "mark_paid") Object.assign(row, { status_id: "4", paid_to_date: row.amount, balance: 0 });
      if (action === "convert" && entity === "quotes") {
        const inv = put("invoices", {
          ...row,
          id: id(),
          number: `INV-${seq}`,
          status_id: "1",
          balance: row.amount,
          paid_to_date: 0,
        });
        Object.assign(row, { status_id: "4", invoice_id: inv.id });
      }
    }
    s.json({ data: rows });
  });

  r.get("/:entity", (q, s) => {
    let rows = [...table(q.params.entity).values()];
    const { client_id, project_tasks, client_status, status } = q.query as Record<string, string>;
    if (client_id) rows = rows.filter((x) => x.client_id === client_id);
    if (project_tasks) rows = rows.filter((x) => x.project_id === project_tasks);
    if (status === "active") rows = rows.filter((x) => !x.archived_at);
    if (client_status && q.params.entity === "invoices") {
      const want = client_status.split(",");
      rows = rows.filter(
        (x) =>
          (want.includes("paid") && x.status_id === "4") ||
          ((want.includes("unpaid") || want.includes("overdue")) && Number(x.balance) > 0) ||
          (want.includes("draft") && x.status_id === "1"),
      );
    }
    const per = Number(q.query.per_page ?? 20);
    const page = Number(q.query.page ?? 1);
    const total_pages = Math.max(1, Math.ceil(rows.length / per));
    s.json({
      data: rows.slice((page - 1) * per, page * per),
      meta: { pagination: { total: rows.length, current_page: page, total_pages } },
    });
  });
  r.get("/:entity/:id", (q, s) => {
    const row = table(q.params.entity).get(q.params.id);
    if (!row) return void s.status(404).json({ message: "Record not found" });
    s.json({ data: row });
  });
  r.post("/:entity", (q, s) => {
    const { entity } = q.params as { entity: string };
    const body = { ...q.body };
    if (entity === "payments") {
      for (const link of body.invoices ?? []) {
        const inv = table("invoices").get(link.invoice_id);
        if (!inv) continue;
        inv.balance = Number(inv.balance) - link.amount;
        inv.paid_to_date = Number(inv.paid_to_date ?? 0) + link.amount;
        inv.status_id = inv.balance <= 0 ? "4" : "3";
      }
      body.paymentables = (body.invoices ?? []).map((l: any) => ({ invoice_id: l.invoice_id, amount: l.amount }));
      body.status_id = "4";
    }
    if (["invoices", "quotes", "credits"].includes(entity)) {
      const amount = (body.line_items ?? []).reduce((t: number, li: any) => t + li.cost * (li.quantity ?? 1), 0);
      Object.assign(body, {
        status_id: "1",
        amount,
        balance: amount,
        paid_to_date: 0,
        number: `${entity.slice(0, 3).toUpperCase()}-${seq + 1}`,
      });
    }
    if (entity === "clients") body.display_name = body.name;
    s.json({ data: put(entity, { ...body, id: id() }) });
  });
  r.put("/:entity/:id", (q, s) => {
    const row = table(q.params.entity).get(q.params.id);
    if (!row) return void s.status(404).json({ message: "Record not found" });
    Object.assign(row, q.body);
    s.json({ data: row });
  });
  r.delete("/:entity/:id", (q, s) => {
    table(q.params.entity).delete(q.params.id);
    s.json({ data: { id: q.params.id } });
  });
  app.use("/api/v1", r);

  const server = await new Promise<import("node:http").Server>((res) => {
    const srv = app.listen(0, "127.0.0.1", () => res(srv));
  });
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { url, store, requests, close: () => new Promise<void>((res) => server.close(() => res())) };
}
