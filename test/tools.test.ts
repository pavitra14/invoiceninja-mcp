import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ALL_TOOLS } from "../src/mcp/server.js";
import { callTool, oauthLogin, rpc, startApp } from "./helpers/harness.js";
import { MOCK_TOKEN, startMockInvoiceNinja } from "./helpers/mockInvoiceNinja.js";

let mock: Awaited<ReturnType<typeof startMockInvoiceNinja>>;
let app: Awaited<ReturnType<typeof startApp>>;
let token: string;
const call = (name: string, args: Record<string, unknown> = {}) => callTool(app.base, token, name, args);

beforeAll(async () => {
  mock = await startMockInvoiceNinja();
  app = await startApp({ IN_URL: mock.url, IN_API_TOKEN: MOCK_TOKEN });
  token = (await oauthLogin(app.base)).access_token!;
});
afterAll(async () => {
  await app.close();
  await mock.close();
});

describe("tool listing", () => {
  it("lists every tool with annotations", async () => {
    const r = await rpc(app.base, token, "tools/list");
    const names = r.result.tools.map((t: any) => t.name);
    expect(names).toEqual(ALL_TOOLS.map((t) => t.name));
    const send = r.result.tools.find((t: any) => t.name === "send_email");
    expect(send.annotations.openWorldHint).toBe(true);
    expect(r.result.tools.find((t: any) => t.name === "dashboard").annotations.readOnlyHint).toBe(true);
  });

  it("publishes a JSON schema with fields and required lists for each tool", async () => {
    const r = await rpc(app.base, token, "tools/list");
    const create = r.result.tools.find((t: any) => t.name === "create_client");
    expect(create.inputSchema.type).toBe("object");
    expect(Object.keys(create.inputSchema.properties)).toContain("name");
    expect(create.inputSchema.required).toContain("name");
    const record = r.result.tools.find((t: any) => t.name === "create_record");
    expect(record.inputSchema.properties.data.type).toBe("object");
  });
});

describe("freelance workflow", () => {
  it("runs client -> project -> iteration -> quote -> invoice -> payment", async () => {
    const client = (await call("create_client", { name: "Acme", email: "ops@acme.test", contact_first_name: "Ada" }))
      .data;
    expect(client.name).toBe("Acme");

    const project = (
      await call("create_project", { client_id: client.id, name: "Website", status: "Quoted", deployed: false })
    ).data;
    expect(project).toMatchObject({ name: "Website", status: "Quoted", deployed: false });

    const it1 = (
      await call("create_iteration", { project_id: project.id, description: "Round 1", status: "In progress" })
    ).data;
    expect(it1).toMatchObject({ status: "In progress", deployed: false, project_id: project.id });

    const logged = (await call("log_time", { id: it1.id, hours: 2.5, date: "2026-12-01" })).data;
    expect(logged.hours).toBe(2.5);

    const quote = (
      await call("create_quote", {
        client_id: client.id,
        project_id: project.id,
        iteration_id: it1.id,
        items: [{ description: "Design", cost: 500, quantity: 2 }],
      })
    ).data;
    expect(quote).toMatchObject({ amount: 1000, status: "draft", iteration_id: it1.id });

    expect((await call("approve_quote", { id: quote.id })).data.status).toBe("approved");
    const converted = (await call("convert_quote_to_invoice", { id: quote.id })).data;
    expect(converted.invoice.amount).toBe(1000);

    const paid = (await call("record_payment", { invoice_id: converted.invoice.id, reference: "UPI-1" })).data;
    expect(paid.invoice).toMatchObject({ paid: true, balance_due: 0 });

    const done = (
      await call("update_iteration", { id: it1.id, status: "Done", deployed: true, deployed_url: "https://acme.test" })
    ).data;
    expect(done).toMatchObject({ status: "Done", deployed: true, deployed_url: "https://acme.test" });

    const summary = (await call("project_summary", { id: project.id })).data;
    expect(summary.totals).toMatchObject({ invoiced: 1000, paid: 1000, outstanding: 0 });
    expect(summary.iterations).toHaveLength(1);

    const dash = (await call("dashboard")).data;
    expect(dash.total_outstanding).toBe(0);
    expect(dash.projects[0].client).toBe("Acme");
  });

  it("rejects unknown iteration statuses with the known list", async () => {
    const r = await call("list_iterations");
    expect(r.isError).toBe(false);
    const p = (await call("create_project", { client_id: "id0001", name: "P2" })).data;
    const bad = await call("create_iteration", { project_id: p.id, description: "x", status: "Nope" });
    expect(bad.isError).toBe(true);
    expect(bad.text).toContain("Backlog");
  });

  it("labels custom fields", async () => {
    const r = (await call("setup_custom_fields")).data;
    expect(r.custom_fields.project1).toMatch(/^Status\|Lead/);
    expect(r.custom_fields.task2).toBe("Deployed URL");
  });
});

describe("generic record tools", () => {
  it("creates, updates, lists and archives any entity", async () => {
    const prod = (
      await call("create_record", { entity: "products", data: { product_key: "HOUR", cost: 50, notes: "Hourly" } })
    ).data;
    const upd = (await call("update_record", { entity: "products", id: prod.id, data: { cost: 60 } })).data;
    expect(upd).toMatchObject({ product_key: "HOUR", cost: 60 });
    const list = await call("list_records", { entity: "products" });
    expect(list.text).toMatch(/1 in total/);
    await call("bulk_action", { entity: "products", action: "archive", ids: [prod.id] });
    expect((await call("get_record", { entity: "products", id: prod.id })).data.archived_at).toBe(1);
  });
  it("returns field references", async () => {
    const f = (await call("entity_fields", { entity: "invoices" })).data;
    expect(f.line_items).toBeTruthy();
  });
});

describe("other tools", () => {
  it("returns PDFs as embedded resources", async () => {
    const inv = (await call("create_invoice", { client_id: "id0001", items: [{ description: "x", cost: 1 }] })).data;
    const r = await call("get_pdf", { entity: "invoices", id: inv.id });
    const res = r.content.find((c: any) => c.type === "resource");
    expect(res.resource.mimeType).toBe("application/pdf");
    expect(Buffer.from(res.resource.blob, "base64").toString()).toContain("%PDF");
  });
  it("sends email through the emails endpoint with the default template", async () => {
    const r = await call("send_email", { entity: "invoice", id: "id0001" });
    expect(r.data.template).toBe("email_template_invoice");
  });
  it("runs reports through the preview hash", async () => {
    const r = await call("run_report", { report: "invoices" });
    expect(r.data[0]["Invoice Number"]).toBe("0001");
  }, 20_000);
  it("searches, reads statics and charts", async () => {
    expect((await call("search", { query: "acme" })).data.clients[0].name).toBe("Acme");
    expect((await call("statics")).data).toContain("currencies");
    expect((await call("chart_data", { chart: "totals" })).data.chart).toBe("totals");
    expect((await call("chart_data", { chart: "project_burnup" })).isError).toBe(true);
  });
  it("uploads documents", async () => {
    const r = await call("upload_document", {
      entity: "clients",
      id: "id0001",
      filename: "a.txt",
      content_base64: Buffer.from("hey!").toString("base64"),
    });
    expect(r.isError).toBe(false);
    expect(r.data[0].name).toBe("upload.bin");
  });
  it("refunds payments without the gateway by default", async () => {
    const pay = [...mock.store.payments!.values()][0];
    const r = await call("refund_payment", { payment_id: pay.id, amount: 10 });
    expect(r.data.refunded).toBe(10);
    const sent = mock.requests.find((q) => q.path.endsWith("/payments/refund"));
    expect(sent?.body.gateway_refund).toBe(false);
  });
  it("api_request passes through and refuses blocked paths", async () => {
    expect((await call("api_request", { method: "GET", path: "clients" })).isError).toBe(false);
    const blocked = await call("api_request", { method: "GET", path: "tokens" });
    expect(blocked.isError).toBe(true);
  });
  it("surfaces Invoice Ninja errors as tool errors", async () => {
    const r = await call("get_record", { entity: "clients", id: "doesnotexist" });
    expect(r.isError).toBe(true);
    expect(r.text).toContain("404");
  });
});

describe("read-only mode", () => {
  it("only exposes read tools", async () => {
    const ro = await startApp({ IN_URL: mock.url, IN_API_TOKEN: MOCK_TOKEN, READ_ONLY: "true" });
    const t = (await oauthLogin(ro.base)).access_token!;
    const r = await rpc(ro.base, t, "tools/list");
    const names: string[] = r.result.tools.map((x: any) => x.name);
    expect(names).toContain("dashboard");
    expect(names).not.toContain("create_invoice");
    expect(names).not.toContain("api_request");
    await ro.close();
  });
});
