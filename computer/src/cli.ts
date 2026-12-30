import { parseArgs } from "node:util";
import { version } from "../package.json" with { type: "json" };
import { check } from "./check.ts";
import { connector, machines, thisMachine, type Hosts } from "./machines.ts";
import { serve } from "./mcp.ts";
import { tidyRecord } from "./service.ts";

const HELP = `hands ${version}: one tool that lets an agent use the apps of a Mac or a Windows PC

  hands mcp      the MCP server, for an agent to start
  hands check    says whether the tool works on this computer, and what is missing

  --mac NAME       also use the Mac that "ssh NAME" reaches
  --windows NAME   also use the Windows PC that "ssh NAME" reaches
                   Both can be given several times, for mcp and for check.

https://github.com/safzanpirani/hands`;

async function main(): Promise<number | undefined> {
  const { values, positionals: [command, file, ...more] } = parseArgs({ allowPositionals: true, options: {
    mac: { type: "string", multiple: true }, windows: { type: "string", multiple: true },
    help: { type: "boolean", short: "h" }, version: { type: "boolean", short: "v" },
  } });
  const hosts: Hosts = { mac: values.mac, windows: values.windows };
  if (values.version) { console.log(version); return 0; }
  if (values.help || !command) { console.log(HELP); return 0; }
  if (command === "mcp" && !file) return void serve(hosts);
  if (command === "check" && !file) { const here = thisMachine(); return check(machines(hosts, here), here); }
  // For the watcher that a session leaves beside itself.
  if (command === "__tidy" && file && !more.length) { await tidyRecord(file, connector(hosts)); return 0; }
  throw new Error(`unknown command ${[command, file, ...more].filter(Boolean).join(" ")}; see hands --help`);
}

try {
  const code = await main();
  if (code !== undefined) process.exit(code);
} catch (error) {
  console.error(`hands: ${(error as Error).message}`);
  process.exit(2);
}
