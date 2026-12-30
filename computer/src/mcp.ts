// The tool over MCP, for every agent that starts a server on stdio.

import { McpServer } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { version } from "../package.json" with { type: "json" };
import { COMPUTER_DESCRIPTION, computerSchema } from "./computer.ts";
import { connector, type Hosts } from "./machines.ts";
import { computerService, tidyCommand, type ComputerService } from "./service.ts";

export function mcpServer(computer: ComputerService, { mac = [], windows = [] }: Hosts = {}): McpServer {
  const server = new McpServer({ name: "hands", version });
  const names = [...mac, ...windows];
  // An agent cannot know the names of the other computers.
  const inputSchema = names.length ? computerSchema.extend({ host: computerSchema.shape.host.describe(`Which machine: ${names.join(", ")}. Leave out for the machine this runs on.`) }) : computerSchema;
  server.registerTool("computer", { description: COMPUTER_DESCRIPTION, inputSchema }, async (args) => {
    const { text, failed, jpeg } = await computer(args);
    const image = jpeg ? [{ type: "image" as const, mimeType: "image/jpeg", data: Buffer.from(jpeg).toString("base64") }] : [];
    return { content: [{ type: "text" as const, text }, ...image], isError: failed };
  });
  return server;
}

/** Serves until the agent hangs up or ends it, then closes what the agent opened. */
export function serve(hosts: Hosts): void {
  const computer = computerService(connector(hosts), { tidy: tidyCommand(hosts, process.execPath) });
  serveStdio(() => mcpServer(computer, hosts));
  let ending = false;
  const end = async () => {
    if (ending) return;
    ending = true;
    await computer.end().catch(() => undefined);
    process.exit(0);
  };
  process.stdin.once("end", end).once("close", end);
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(signal, end);
}
