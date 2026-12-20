import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { Config } from "../config.js";
import { errorResult, type ToolContext, type ToolDefinition } from "./tool.js";
import { advancedTools } from "./tools/advanced.js";
import { invoiceTools, quoteTools } from "./tools/billing.js";
import { clientTools } from "./tools/clients.js";
import { communicationTools } from "./tools/communication.js";
import { fileTools } from "./tools/files.js";
import { insightTools } from "./tools/insights.js";
import { overviewTools } from "./tools/overview.js";
import { projectTools } from "./tools/projects.js";
import { recordTools } from "./tools/records.js";

/** Every tool, in the order they are listed to clients and in docs/tools.md. */
export const ALL_TOOLS: ToolDefinition<any>[] = [
  ...overviewTools,
  ...clientTools,
  ...projectTools,
  ...quoteTools,
  ...invoiceTools,
  ...recordTools,
  ...communicationTools,
  ...fileTools,
  ...insightTools,
  ...advancedTools,
];

/** Tools enabled under the given configuration (READ_ONLY and DISABLED_TOOLS). */
export function enabledTools(config: Pick<Config, "readOnly" | "disabledTools">): ToolDefinition<any>[] {
  return ALL_TOOLS.filter((t) => !config.disabledTools.has(t.name) && (!config.readOnly || t.readOnly));
}

export function instructions(config: Config): string {
  const f = config.fields;
  return [
    `Tools for an Invoice Ninja v5 instance (${new URL(config.invoiceNinjaUrl).host}).`,
    "Model: client -> project -> iterations (Invoice Ninja tasks) -> quotes per iteration -> invoices -> payments.",
    `Project status, deployed flag and deployed URL live in project ${f.projectStatus}, ${f.projectDeployed} and ${f.projectDeployedUrl};`,
    `iteration deployed flag and URL in task ${f.iterationDeployed} and ${f.iterationDeployedUrl}; the iteration a quote or invoice belongs to in ${f.quoteIteration} / ${f.invoiceIteration}.`,
    "IDs are Invoice Ninja hashed ids. Start with the workflow tools; use list_records/get_record/create_record/update_record/bulk_action (with entity_fields for field names) for any other entity, and api_request for anything else.",
    "Creating quotes and invoices never emails anyone. send_email, email actions in bulk_action, auto_bill, gateway refunds and statements with email_to_client reach the client or move money: use them only when the user asked for that exact step.",
    config.readOnly ? "This server is in read-only mode." : "",
  ]
    .filter(Boolean)
    .join(" ");
}

export function buildMcpServer(ctx: ToolContext): McpServer {
  const server = new McpServer(
    { name: ctx.config.serverName, version: ctx.config.version },
    { instructions: instructions(ctx.config) },
  );
  for (const tool of enabledTools(ctx.config)) {
    server.registerTool(
      tool.name,
      {
        title: tool.title,
        description: tool.description,
        inputSchema: tool.input,
        annotations: {
          title: tool.title,
          readOnlyHint: Boolean(tool.readOnly),
          destructiveHint: Boolean(tool.destructive),
          openWorldHint: Boolean(tool.external),
          idempotentHint: Boolean(tool.readOnly),
        },
      },
      async (args: any) => {
        try {
          return await tool.handler(args, ctx);
        } catch (e) {
          return errorResult(e);
        }
      },
    );
  }
  return server;
}
