import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { KNOWN, type Place } from "../agents.ts";
import { wrap } from "../config.ts";
import { sections } from "../guide.ts";
import { clean } from "../report.ts";
import { type Plan, words } from "../setup.ts";
import { aim } from "../with.ts";

const root = join(import.meta.dir, "../../..");
const url = "http://127.0.0.1:9333";

test("a tool is sent to our Chrome, whatever browser it was set to before", () => {
  const of = (...command: string[]) => aim(command, {}).command.join(" ");
  expect(of("npx", "@playwright/mcp@latest", "--headless", "--browser", "firefox", "--viewport-size=1280,800")).toBe("npx @playwright/mcp@latest --viewport-size=1280,800");
  expect(of("npx", "chrome-devtools-mcp@latest", "--isolated", "--channel=beta", "--logFile", "x")).toBe(`npx chrome-devtools-mcp@latest --logFile x --browserUrl ${url}`);
  expect(of("agent-browser", "open", "https://example.com")).toBe(`npx -y agent-browser@0 --cdp ${url} open https://example.com`);
  expect(of("npx", "agent-browser", "--cdp", "9222", "fill", "@e1", "a b")).toBe(`npx agent-browser --cdp ${url} fill @e1 a b`);
  // What an agent types may name another tool.
  expect(of("agent-browser", "fill", "@e2", "chrome-devtools-mcp")).toBe(`npx -y agent-browser@0 --cdp ${url} fill @e2 chrome-devtools-mcp`);
  expect(aim(["uvx", "browser-use", "--mcp"], { PAPERHANDS_PORT: "9555" }).env.BU_CDP_URL).toBe("http://127.0.0.1:9555");
});

test("on Windows npx starts through cmd, and an npx with a full path keeps it", () => {
  expect(wrap(["node", "x.js"], "win32").slice(0, 3)).toEqual(["cmd", "/c", "npx"]);
  expect(wrap(["/opt/node/bin/npx", "agent-browser"], "darwin")[0]).toBe("/opt/node/bin/npx");
  expect(wrap(["cmd", "/c", "D:\\node\\npx.cmd", "x"], "win32").slice(0, 3)).toEqual(["cmd", "/c", "D:\\node\\npx.cmd"]);
  expect(wrap(["cmd", "/c", "C:\\Program Files\\nodejs\\npx.cmd", "x"], "win32").slice(0, 3)).toEqual(["cmd", "/c", "npx"]);
});

test("a command that is one text keeps its paths with spaces whole", () => {
  expect(wrap(['"C:\\Program Files\\nodejs\\npx.cmd" @playwright/mcp@latest --output-dir="/my shots" \'a b\''], "win32").filter((_, i) => i !== 1 && i !== 2 && i !== 3)).toEqual(["C:\\Program Files\\nodejs\\npx.cmd", "C:\\Program Files\\nodejs\\npx.cmd", "@playwright/mcp@latest", "--output-dir=/my shots", "a b"]);
});

test("what setup prints fits on a screen for every agent", () => {
  const at: Place = { home: "/home/sam", platform: "linux", env: {}, cwd: "/home/sam" };
  for (const { files: _, ...known } of KNOWN) {
    const me = { ...known, settings: [], broken: [] };
    const settings = { file: "/home/sam/x.json", under: known.under };
    const tools = [{ agent: me, settings, server: { name: "playwright", command: ["npx", "@playwright/mcp"] }, tool: "Playwright MCP", done: false }];
    const p: Plan = { machine: { system: "Linux", desktop: "X11", node: "24.0.0", chrome: "/usr/bin/chrome" }, me, others: [], tools };
    expect(words(p, at).split("\n").length).toBeLessThanOrEqual(24);
  }
});

test("a report says nothing about the person", () => {
  const me = { home: "/Users/sam.doe", user: "sam.doe", host: "Sams-Laptop.local" };
  const text = clean(
    `at /Users/sam.doe/x.js, C:\\Users\\Other\\y, sams-laptop: https://bank.example/account?id=7 http://127.0.0.1:9333/devtools/page/AB12 data:text/html,secret mail sam@doe.example 192.168.1.7 {"title":"My bank","x":1} button 'Pay 300 euros'`,
    me,
  );
  for (const private_ of ["sam", "doe", "Other", "bank", "AB12", "secret", "192", "300", "Pay"]) expect(text.toLowerCase()).not.toContain(private_.toLowerCase());
  expect(text).toContain("http://127.0.0.1:9333");
  // Windows writes a folder in any way, and names have spaces.
  expect(clean("c:\\users\\SAM doe\\x, C:\\Users\\Anna Other\\y", { home: "C:\\Users\\Sam Doe", user: "Sam Doe", host: "pc" })).toBe("~\\x, C:\\Users\\someone\\y");
  for (const [said, wanted] of [
    [`Couldn't open "My Bank" or click "Continue"`, `Couldn't open "…" or click "…"`],
    [`title "My bank account is`, `title "…"`],
    ["at http://localhost.example.com:9222/page/AB12 and http://LOCALHOST:9333/devtools/page/AB12?token=1", "at <address> and http://LOCALHOST:9333/…"],
    ["http://localhost:9333?token=abc, ws://127.0.0.1:9333", "http://localhost:9333/… ws://127.0.0.1:9333"],
    ['--user-data-dir="C:\\\\Users\\\\Anna Other"', '--user-data-dir="…"'],
  ] as const) expect(clean(said, me)).toBe(wanted);
  expect(clean('"playwright" of Claude Code, "chrome-devtools" of Codex, "My bank"', me)).toBe('"playwright" of Claude Code, "chrome-devtools" of Codex, "…"');
  expect(clean("npx -y paperhands@0.1.0 with, sam@mail.doe.co.uk", me)).toBe("npx -y paperhands@0.1.0 with, <mail>");
});

test("every code that the doctor can print has its section in the guide", () => {
  const codes = new Set(readFileSync(join(root, "src/setup/doctor.ts"), "utf8").match(/PH\d\d/g));
  const known = sections(readFileSync(join(root, "GUIDE.md"), "utf8")).flatMap((s) => s.codes);
  expect([...codes].filter((c) => !known.includes(c))).toEqual([]);
});
