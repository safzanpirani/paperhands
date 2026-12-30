// A minimal MCP server over stdio: gives tools to the client as they are.
export type Content = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };
export interface Tool { name: string; description: string; inputSchema: unknown; run(args: any): Promise<{ content: Content[]; isError?: boolean }> }

export async function serve(name: string, version: string, tools: Tool[], instructions?: string, end?: () => Promise<void>) {
  const send = (m: object) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...m }) + "\n");
  for await (const line of console) {
    if (!line.trim()) continue;
    const { id, method, params } = JSON.parse(line);
    if (id === undefined) continue;
    if (method === "initialize") send({ id, result: { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name, version }, instructions } });
    else if (method === "tools/list") send({ id, result: { tools: tools.map(({ run, ...t }) => t) } });
    else if (method === "tools/call") {
      const tool = tools.find((t) => t.name === params.name);
      try { send({ id, result: await tool!.run(params.arguments ?? {}) }); }
      catch (e) { send({ id, result: { content: [{ type: "text", text: String((e as Error).message ?? e) }], isError: true } }); }
    } else if (method === "ping") send({ id, result: {} });
    else send({ id, error: { code: -32601, message: `no ${method}` } });
  }
  await end?.();
}
