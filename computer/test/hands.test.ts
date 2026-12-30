import { afterAll, expect, test } from "bun:test";
import { chmod, mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { checkOne } from "../src/check.ts";
import { takeBody, type Ran, type Ssh } from "../src/client.ts";
import type { HandReply } from "../src/computer.ts";
import { machand } from "../src/machand.ts";
import { connector, machines } from "../src/machines.ts";
import type { Machine } from "../src/service.ts";
import { readReply, winhand } from "../src/winhand.ts";

const dir = await mkdtemp(join(tmpdir(), "hands-test-"));
afterAll(() => rm(dir, { recursive: true, force: true }));

/** A daemon's client that answers with its request and writes a picture of it. */
async function fakeClient(path: string): Promise<void> {
  await mkdir(join(path, ".."), { recursive: true });
  await Bun.write(path, `#!/bin/sh\nop=$(cat)\nwhile [ $# -gt 0 ]; do [ "$1" = --out-body ] && printf 'JPEG \\377\\000 bytes' > "$2"; shift; done\nprintf '{"ok":true,"result":{"echo":%s}}\\n' "$op"\n`);
  await chmod(path, 0o755);
}
/** ssh, without the way to another computer. */
const near = (env: Record<string, string>, program?: string): Ssh => async (_host, command, input) => {
  const p = Bun.spawn(program ? [program, ...command.slice(1)] : command, { stdin: new Blob([input]), stdout: "pipe", stderr: "pipe", env: { ...process.env, ...env } });
  const [stdout, stderr, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  return { ok: code === 0, stdout, stderr };
};
const op = { method: "act", text: `Grüße “quoted” 'single' $HOME \`x\` 日本語 🎒\nsecond line` };
const picture = new Uint8Array([...Buffer.from("JPEG "), 0xff, 0, ...Buffer.from(" bytes")]);

test.skipIf(process.platform === "win32")("a request and a picture reach a Mac over ssh and back unchanged", async () => {
  await fakeClient(join(dir, ".local/bin/machand"));
  const { call } = machand("studio", near({ HOME: dir }));
  const said = await call(op, { wantBody: true });
  expect(said.result!.echo).toEqual(op);
  expect(said.body).toEqual(picture);
  expect((await call(op)).body).toBeUndefined();
});

// Every GitHub runner has PowerShell. winhand itself runs only on Windows.
const pwsh = Bun.which("pwsh");
test.skipIf(!pwsh || process.platform === "win32")("a request and a picture reach a Windows PC over ssh and back unchanged", async () => {
  await fakeClient(join(dir, "winhand/winhand.exe"));
  const { call } = winhand("pc", near({ ProgramData: dir }, pwsh!));
  const said = await call(op, { wantBody: true });
  expect(said.result!.echo).toEqual(op);
  expect(said.body).toEqual(picture);
  expect((await call(op)).result!.echo).toEqual(op);
  expect((await winhand("pc", near({ ProgramData: join(dir, "none") }, pwsh!)).call(op)).error!.message).toBe("winhand is not installed on this PC");
}, 30_000);

test("a missing daemon is told in one line, with the way to get it", async () => {
  const run = (stderr: string): Ssh => async (): Promise<Ran> => ({ ok: false, stdout: "", stderr });
  const mac = { ...machand("studio", run("sh: line 1: /Users/x/.local/bin/machand: No such file or directory\n")), name: "studio", autoPicture: true };
  expect(await checkOne(mac)).toEqual({ ok: false, line: "machand is not installed on this Mac. How to get it: https://github.com/safzanpirani/machand#install" });
  const pc = { ...winhand("pc", run("winhand: not found\r\n")), name: "pc", autoPicture: true };
  expect(await checkOne(pc)).toEqual({ ok: false, line: "winhand is not installed on this PC. How to get it: https://github.com/safzanpirani/winhand#install" });
  const away = { ...machand("studio", run("ssh: connect to host studio port 22: Host is down\n")), name: "studio", autoPicture: true };
  expect((await checkOne(away)).line).toBe("ssh: connect to host studio port 22: Host is down");
});

test("why winhand cannot be used", () => {
  const why = (stderr: string) => { const { message, hint } = readReply("", stderr).error!; return `${message}. ${hint}`; };
  expect(why("winhand: failed to read token file C:\\ProgramData\\winhand\\daemon.token: Zugriff verweigert (os error 5)")).toBe("only administrators may use winhand. Start the program that runs this agent as administrator");
  expect(why("winhand: failed to read token file C:\\ProgramData\\winhand\\daemon.token: (os error 2)")).toStartWith("winhand is not running");
  expect(why("winhand: failed to connect to 127.0.0.1:47935: refused (os error 10061) (is `winhand serve` running?)")).toBe("winhand is not running. Start it with: schtasks /Run /TN Winhand");
  expect(readReply("", "outcome unknown: lost").error).toEqual({ code: "no_reply", message: "outcome unknown: lost", hint: undefined });
});

test("a Mac whose permissions are off, or whose machand is old, does not pass the check", async () => {
  const mac = (version: string, may: object): Machine => ({ os: "mac", name: "studio", autoPicture: true,
    call: async (o): Promise<HandReply> => ({ ok: true, result: o.method === "ping" ? { daemon_version: version } : { ...may } }) });
  expect(await checkOne(mac("0.10.0", { accessibility: true, screen_recording: true }))).toEqual({ ok: true, line: "works, machand 0.10.0" });
  expect((await checkOne(mac("0.1.2", { accessibility: true, screen_recording: true }))).line).toContain("too old");
  expect((await checkOne(mac("0.7.0", { accessibility: false, screen_recording: true }))).line).toEndWith("under Accessibility");
});

test("which computer a request goes to", async () => {
  const here: Machine = { os: "mac", name: "desk", autoPicture: true, call: async () => ({ ok: true }) };
  const connect = connector({ mac: ["studio"], windows: ["me@pc"] }, here);
  expect(await connect(undefined, false)).toBe(here);
  expect(await connect("Desk", false)).toBe(here);
  expect((await connect("Me@PC", false)).os).toBe("windows");
  expect(connect("phone", false)).rejects.toThrow('No host "phone". Computers with this tool: desk (this one; leave host out), studio, me@pc.');
  expect(connector({}, here)("phone", false)).rejects.toThrow("Only this computer has this tool");
  expect(() => machines({ mac: ["-oProxyCommand=x"] })).toThrow("no name for ssh");
  expect(() => machines({ windows: ["Desk"] }, here)).toThrow('two computers are named "desk", and one of them is this one');
  expect(() => machines({ mac: ["pc"], windows: ["pc"] }, here)).toThrow('two computers are named "pc". Another');
});

test("a picture that broke off is not taken for one", () => {
  expect(takeBody("{}\n__HANDS_BODY__\nAAAA")).toEqual({ rest: "{}\n__HANDS_BODY__\nAAAA" });
});

test("the MCP server offers one tool, answers a call and ends with its agent", async () => {
  // A home without machand, so that nothing on the screen is touched.
  const transport = new StdioClientTransport({ command: process.execPath, args: [join(import.meta.dir, "../bin/hands.mjs"), "--windows", "pc", "mcp"], env: { ...process.env, HOME: dir, USERPROFILE: dir } as Record<string, string> });
  const client = new Client({ name: "test", version: "1" });
  await client.connect(transport);
  const { tools } = await client.listTools();
  expect(tools.map((t) => t.name)).toEqual(["computer"]);
  expect(JSON.stringify(tools[0]!.inputSchema)).toContain("Which machine: pc.");
  const said = await client.callTool({ name: "computer", arguments: { host: "phone" } });
  expect(said.isError).toBe(true);
  expect((said.content as { text: string }[])[0]!.text).toStartWith('No host "phone"');
  const pid = transport.pid!;
  await client.close();
  for (let i = 0; i < 50 && running(pid); i++) await Bun.sleep(20);
  expect(running(pid)).toBe(false);
});
const running = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
