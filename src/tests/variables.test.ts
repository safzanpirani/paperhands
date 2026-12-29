import { afterAll, beforeAll, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { chrome } from "../setup/look.ts";
import { free } from "../tap/tests/agent.ts";
import { isSet, port } from "../variables.ts";

// Every variable of a person goes through every command that starts or looks for something, with the built program.
const CLI = join(import.meta.dir, "../../dist/cli.js");
let dir: string;
let a: number;
let env: Record<string, string>;
beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "ph-var-"));
  a = await free();
  const real = chrome({ home: homedir(), platform: process.platform, env: process.env, cwd: dir })!;
  // A browser that only the variable can lead to. It writes down how it was started, and has no window: the desktop
  // that the doctor hears of is made up.
  const browser = join(dir, "browser");
  writeFileSync(browser, `#!/bin/bash\nset -u\nunset DISPLAY\necho "$*" >>'${dir}/started'\nexec '${real}' --headless=new --use-mock-keychain "$@"\n`);
  chmodSync(browser, 0o755);
  env = {
    PATH: process.env.PATH!,
    HOME: dir,
    DISPLAY: ":0",
    PAPERHANDS_PORT: String(a),
    PAPERHANDS_BROWSER: browser,
    PAPERHANDS_PROFILE: join(dir, "profile"),
    PAPERHANDS_FAST: "1",
    PAPERHANDS_IN_PAGE: "yes",
    PAPERHANDS_SOCKET: join(dir, "sock"),
  };
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const start = (args: string[], more = {}) => Bun.spawn(["node", CLI, ...args], { env: { ...env, ...more }, cwd: dir, stdout: "pipe", stderr: "pipe" });
async function said(args: string[], more = {}) {
  const child = start(args, more);
  const [out, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
  return { out, err, code };
}
const answers = (at: number) => new Promise<boolean>((resolve) => {
  const line = connect(at, "127.0.0.1", () => (line.destroy(), resolve(true)));
  line.once("error", () => resolve(false));
});
const state = async (at: number) => (await (await fetch(`http://127.0.0.1:${at}/paperhands`)).json()) as { pid: number; drawn: string; fast: boolean };

// The browser here is a shell script. On Windows rigs/smoke.mjs goes the same way.
test.skipIf(process.platform === "win32")("with, setup, doctor and undo", async () => {
  expect((await said(["with"])).out).toStartWith(`http://127.0.0.1:${a}\n`);
  expect(await state(a)).toMatchObject({ drawn: "in the page", fast: true });
  expect(readFileSync(join(dir, "started"), "utf8")).toContain(`--user-data-dir=${env.PAPERHANDS_PROFILE}`);
  expect(existsSync(join(env.PAPERHANDS_PROFILE!, "DevToolsActivePort"))).toBe(true);
  expect(JSON.parse((await said(["setup", "--json"])).out)).toMatchObject({ address: `http://127.0.0.1:${a}`, machine: { chrome: env.PAPERHANDS_BROWSER } });

  const checks = JSON.parse((await said(["doctor", "--json"])).out) as { code: string; ok?: boolean; say: string }[];
  const of = (code: string) => checks.find((c) => c.code === code);
  expect(of("PH02")).toMatchObject({ ok: true, say: env.PAPERHANDS_BROWSER });
  expect(of("PH04")!.say).toContain("PAPERHANDS_IN_PAGE");
  expect(of("PH05")).toMatchObject({ ok: true, say: `http://127.0.0.1:${a}` });
  expect(of("PH07")).toMatchObject({ ok: true });

  expect((await said(["undo"])).out).toContain("Paperhands has stopped");
  expect(await answers(a)).toBe(false);
}, 90_000);

test("chrome, which names the port that it really has in every line; --port wins", async () => {
  const b = await free();
  for (const [flags, at] of [[[], a], [["--port", String(b)], b]] as const) {
    const child = start(["chrome", "--later", ...flags]);
    let text = "";
    for await (const part of child.stdout.pipeThrough(new TextDecoderStream())) if ((text += part).includes("connectOverCDP")) break;
    expect(await state(at)).toMatchObject({ pid: child.pid, drawn: "in the page", fast: true });
    // The line for each tool, and the address itself, twice.
    expect(text.split(String(at)).length - 1).toBe(7);
    expect(text).not.toMatch(new RegExp(`127\\.0\\.0\\.1:(?!${at}\\b)`));
    child.kill();
    await child.exited;
  }
}, 30_000);

test("a port that is none is named and nothing starts, in every command; a browser that is not there is not replaced", async () => {
  for (const args of [["chrome", "--later"], ["with"], ["with", "agent-browser", "open", "x"], ["setup"]]) {
    const { out, err, code } = await said(args, { PAPERHANDS_PORT: "none" });
    expect([args[0], code]).toEqual([args[0], 1]);
    expect(out + err).toContain("PAPERHANDS_PORT=none is no port");
  }
  const { out } = await said(["doctor"], { PAPERHANDS_BROWSER: join(dir, "gone") });
  expect(out).toContain(`PAPERHANDS_BROWSER names ${join(dir, "gone")}, and nothing is there`);
}, 30_000);

test("what counts as set, and as a port", () => {
  for (const [value, set] of [["1", true], ["true", true], ["Yes", true], ["0", false], ["false", false], ["", false], [undefined, false]] as const) expect(isSet("PAPERHANDS_FAST", { PAPERHANDS_FAST: value })).toBe(set);
  expect([port({}), port({ PAPERHANDS_PORT: "" }), port({ PAPERHANDS_PORT: "9444" }), port({ PAPERHANDS_PORT: "9444" }, "9555")]).toEqual([9333, 9333, 9444, 9555]);
  for (const wrong of ["0", "-1", "65535", "9e3", "a"]) expect(() => port({ PAPERHANDS_PORT: wrong })).toThrow("no port");
});
