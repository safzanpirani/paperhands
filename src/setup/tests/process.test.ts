import { afterEach, beforeEach, expect, test } from "bun:test";
import { type ChildProcess, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Place } from "../agents.ts";
import { commandLine, end } from "../process.ts";
import { whose } from "../../variables.ts";
import { ask, ports, stop } from "../with.ts";

// What may be ended on somebody's computer, and above all what may not.
let dir: string;
let other: ChildProcess;
let kill: typeof process.kill;
let sent: [number, unknown][];
beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "paperhands-end-"));
  writeFileSync(join(dir, "cli.js"), "setInterval(() => {}, 1000); console.log('up')");
  other = spawn("node", [join(dir, "cli.js"), "chrome", "--later"], { stdio: ["ignore", "pipe", "ignore"] });
  await new Promise((up) => other.stdout!.once("data", up));
  // No signal leaves this test, except to the program that it has started.
  kill = process.kill;
  sent = [];
  process.kill = ((pid: number, signal?: string | number) => {
    sent.push([pid, signal]);
    return pid === other.pid ? kill.call(process, pid, signal) : true;
  }) as typeof process.kill;
});
afterEach(() => {
  process.kill = kill;
  other.kill("SIGKILL");
  rmSync(dir, { recursive: true, force: true });
});

/** A program on the port that says about itself what it likes. */
async function port(pid: unknown, owner = whose(dir)): Promise<{ at: Place; server: Server }> {
  const server = createServer((request, response) => {
    // On Windows ours is asked to end; elsewhere it gets a signal.
    if (request.method === "PUT") kill.call(process, other.pid!, "SIGTERM");
    response.end(JSON.stringify({ version: "0.1.0", whose: owner, pid, clients: [], chrome: {} }));
  });
  await new Promise<void>((up) => server.listen(0, "127.0.0.1", up));
  const at: Place = { home: dir, platform: process.platform, env: { PAPERHANDS_PORT: String((server.address() as AddressInfo).port) }, cwd: dir };
  mkdirSync(join(dir, ".paperhands"));
  return { at, server };
}
const note = (at: Place, what: unknown) => writeFileSync(join(dir, `.paperhands/chrome-${at.env.PAPERHANDS_PORT}.json`), JSON.stringify(what));

test("numbers that mean many programs, and words that fit many, end nothing", () => {
  for (const pid of [-1, 0, 1, -other.pid!, Number.NaN, 1.5, undefined as never, "" as never]) expect(end(pid, [join(dir, "cli.js")])).toBe(false);
  for (const words of [[], [""], ["/"], [" "], [join(dir, "cli.js"), ""]]) expect(end(other.pid!, words)).toBe(false);
  expect(end(other.pid!, [join(dir, "else.js")])).toBe(false);
  expect(sent).toEqual([]);
  expect(commandLine(other.pid!)).toContain("chrome --later");
});

test("a stranger on the port cannot make us end anything, whatever number it gives", async () => {
  for (const pid of [-1, 0, 1, process.pid, other.pid]) {
    rmSync(join(dir, ".paperhands"), { recursive: true, force: true });
    const { at, server } = await port(pid);
    expect(await stop(at)).toBe("stays");
    for (const cli of [undefined, "", "/", "cli.js", join(dir, "gone.js")]) {
      note(at, { pid, cli });
      expect(await stop(at)).toBe("stays");
    }
    server.close();
  }
  expect(sent).toEqual([]);
}, 30_000);

test("the line that we have started and noted is ended, and only that one", async () => {
  const { at, server } = await port(other.pid);
  note(at, { pid: other.pid, cli: join(dir, "cli.js") });
  const gone = new Promise((done) => other.once("exit", done));
  const stopped = stop(at);
  await gone;
  server.close();
  server.closeAllConnections();
  expect(await stopped).toBe("ended");
  expect(sent).toEqual(process.platform === "win32" ? [] : [[other.pid!, "SIGTERM"]]);
}, 30_000);

test("the line of another person on this computer is nobody we know", async () => {
  const { at, server } = await port(other.pid, whose("/home/anna"));
  note(at, { pid: other.pid, cli: join(dir, "cli.js") });
  expect(await ask(at)).toBe("other");
  expect(await stop(at)).toBe("none");
  server.close();
});

test("undo finds the lines on every port that was used", async () => {
  const { at, server } = await port(other.pid);
  note(at, { pid: other.pid, cli: join(dir, "cli.js") });
  expect(ports({ ...at, env: {} }).map((env) => env.PAPERHANDS_PORT)).toEqual(["9333", at.env.PAPERHANDS_PORT]);
  server.close();
});
