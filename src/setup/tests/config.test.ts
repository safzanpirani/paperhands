import { afterEach, beforeEach, expect, test } from "bun:test";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { agents, caller, type Place, servers, tool } from "../agents.ts";
import { changes, make, undo, wrapped, write } from "../config.ts";
import { pack } from "../me.ts";
import { plan, setup } from "../setup.ts";
import { links } from "./can-link.ts";

const PACK = pack();

// A home folder with the settings of ten agents, each in the form that its own documents show.
let at: Place;
beforeEach(() => {
  const home = mkdtempSync(join(tmpdir(), "paperhands-"));
  cpSync(join(import.meta.dir, "home"), home, { recursive: true });
  at = { home, platform: "linux", env: { PATH: "" }, cwd: join(home, "nowhere") };
});
afterEach(() => rmSync(at.home, { recursive: true, force: true }));

const COMMANDS: Record<string, string[][]> = {
  claude: [["npx", "-y", PACK, "with", "npx", "@playwright/mcp@latest"]],
  codex: [
    ["npx", "-y", PACK, "with", "npx", "@playwright/mcp@latest", "--viewport-size", "1280,800"],
    ["npx", "-y", PACK, "with", "npx", "-y", "chrome-devtools-mcp@latest"],
  ],
  cursor: [["npx", "-y", PACK, "with", "npx", "@playwright/mcp@latest"]],
  gemini: [["npx", "-y", PACK, "with", "npx", "chrome-devtools-mcp@latest"]],
  omp: [["npx", "-y", PACK, "with", "bunx", "@playwright/mcp@latest"]],
  opencode: [["npx", "-y", PACK, "with", "npx", "-y", "@playwright/mcp@latest"]],
  droid: [["npx", "-y", PACK, "with", "npx", "-y", "@playwright/mcp@latest"]],
  vscode: [["npx", "-y", PACK, "with", "npx", "@playwright/mcp@latest"]],
  devin: [["npx", "-y", PACK, "with", "/home/sam/.local/bin/uvx", "--from", "browser-use[cli]", "browser-use", "--mcp"]],
  desktop: [["cmd", "/c", "npx", "-y", PACK, "with", "npx", "@playwright/mcp@latest"]],
};

test("the browser tool of every agent gets the words in front, and undo brings back the same bytes", () => {
  const before = new Map<string, string>();
  for (const { agent, settings, server } of plan(at).tools) {
    if (!before.has(settings.file)) before.set(settings.file, readFileSync(settings.file, "utf8"));
    write(at, settings, server);
    void agent;
  }
  const now = Object.fromEntries(agents(at).map((a) => [a.id, a.settings.flatMap((s) => s.servers.filter((x) => tool(x.command)).map((x) => x.command))]));
  expect(now).toEqual(COMMANDS);
  expect(plan(at).tools.every((t) => t.done)).toBe(true);
  undo(at);
  for (const [file, text] of before) expect(readFileSync(file, "utf8")).toBe(text);
  expect(changes(at)).toEqual([]);
  expect(existsSync(join(at.home, ".paperhands/backup"))).toBe(false);
});

test("the newer forms: OpenCode 2 has its servers one step deeper, Devin and Antigravity have files of their own", () => {
  rmSync(at.home, { recursive: true });
  mkdirSync(at.home);
  cpSync(join(import.meta.dir, "home2"), at.home, { recursive: true });
  const before = new Map(plan(at).tools.map((t) => [t.settings.file, readFileSync(t.settings.file, "utf8")]));
  expect(before.size).toBe(3);
  for (const { settings, server } of plan(at).tools) write(at, settings, server);
  const opencode = JSON.parse(readFileSync(join(at.home, ".config/opencode/opencode.json"), "utf8"));
  expect(opencode.mcp).toEqual({ servers: { playwright: { type: "local", command: ["npx", "-y", PACK, "with", "npx", "-y", "@playwright/mcp@latest"] } } });
  expect(plan(at).tools.map((t) => t.done)).toEqual([true, true, true]);
  undo(at);
  for (const [file, text] of before) expect(readFileSync(file, "utf8")).toBe(text);
});

test("nothing else in a file changes, down to the remarks", () => {
  for (const { settings, server } of plan(at).tools) write(at, settings, server);
  const toml = readFileSync(join(at.home, ".codex/config.toml"), "utf8");
  for (const kept of ['model = "gpt-6-luna"   # the fast one', "# clicks through the shop", "startup_timeout_sec = 30", '[mcp_servers.playwright.env]\nDEBUG = "pw:mcp"', 'url = "https://example.com/mcp?a=[1]"']) expect(toml).toContain(kept);
  const jsonc = readFileSync(join(at.home, ".config/opencode/opencode.jsonc"), "utf8");
  for (const kept of ["// the browser", '"enabled": true, // on since May', '"command": ["npx", "chrome-devtools-mcp"], "enabled": false']) expect(jsonc).toContain(kept);
  expect(readFileSync(join(at.home, ".config/Claude/claude_desktop_config.json"), "utf8").replaceAll("\r\n", "")).not.toContain("\n");
});

test("what somebody else changes in the meantime stays after undo", () => {
  const file = join(at.home, ".claude.json");
  const found = plan(at, "claude").tools[0]!;
  write(at, found.settings, found.server);
  writeFileSync(file, readFileSync(file, "utf8").replace('"numStartups": 41', '"numStartups": 42'));
  undo(at);
  const text = readFileSync(file, "utf8");
  expect(text).toContain('"numStartups": 42');
  expect(servers(text, { under: "mcpServers" })).toEqual([{ name: "playwright", command: ["npx", "@playwright/mcp@latest"] }]);
});

test("a server that the person has changed or removed since is left alone", () => {
  const file = join(at.home, ".omp/agent/mcp.json");
  const found = plan(at, "omp").tools[0]!;
  write(at, found.settings, found.server);
  writeFileSync(file, '{ "mcpServers": {} }');
  expect(undo(at).join()).toContain("stays");
  expect(readFileSync(file, "utf8")).toBe('{ "mcpServers": {} }');
});

// Windows has no such rights.
test.skipIf(process.platform === "win32")("the file keeps its rights, and only the owner may read the copy", () => {
  const file = join(at.home, ".claude.json");
  chmodSync(file, 0o600);
  const found = plan(at, "claude").tools[0]!;
  const change = write(at, found.settings, found.server);
  expect(statSync(file).mode & 0o777).toBe(0o600);
  expect(statSync(join(at.home, ".paperhands/backup")).mode & 0o777).toBe(0o700);
  expect("backup" in change && statSync(change.backup).mode & 0o777).toBe(0o600);
});

test("settings that are not valid are named and never written", () => {
  const file = join(at.home, ".cursor/mcp.json");
  writeFileSync(file, '{ "mcpServers": { "playwright": ');
  const cursor = agents(at).find((a) => a.id === "cursor")!;
  expect(cursor.settings).toEqual([]);
  expect(cursor.broken[0]).toContain("not valid JSON");
});

test("a skill of the person is not overwritten, and ours goes with undo unless it was changed", () => {
  const file = join(at.home, ".claude/skills/paperhands/SKILL.md");
  expect(make(at, file, "ours")).toBe(true);
  expect(make(at, file, "ours, newer")).toBe(true);
  undo(at);
  // The folder with our name goes too, and no other.
  expect(existsSync(dirname(file))).toBe(false);
  expect(existsSync(dirname(dirname(file)))).toBe(true);
  mkdirSync(dirname(file));
  writeFileSync(file, "theirs");
  expect(make(at, file, "ours")).toBe(false);
  expect(readFileSync(file, "utf8")).toBe("theirs");
});

test("what the agent writes into its settings at the same moment is not lost", () => {
  const [found] = plan(at, "cursor").tools;
  const { file } = found!.settings;
  let once = false;
  // Between our reading and our writing.
  const settings = {
    ...found!.settings,
    get under() {
      if (!once) writeFileSync(file, readFileSync(file, "utf8").replace("{", '{\n\t"numStartups": 7,'));
      once = true;
      return "mcpServers" as const;
    },
  };
  write(at, settings, found!.server);
  const now = JSON.parse(readFileSync(file, "utf8"));
  expect(now.numStartups).toBe(7);
  expect(now.mcpServers.Playwright.args).toContain(PACK);
  expect(changes(at)).toHaveLength(1);
  undo(at);
  expect(JSON.parse(readFileSync(file, "utf8"))).toMatchObject({ numStartups: 7, mcpServers: { Playwright: { command: "npx @playwright/mcp@latest" } } });
});

test("a browser command changed during setup is not replaced by the old plan", () => {
  const [found] = plan(at, "cursor").tools;
  const { file } = found!.settings;
  const edited = readFileSync(file, "utf8").replace("@playwright/mcp@latest", "@playwright/mcp@latest --viewport-size=1440,900");
  let once = false;
  const settings = {
    ...found!.settings,
    get under() {
      if (!once) writeFileSync(file, edited);
      once = true;
      return "mcpServers" as const;
    },
  };
  expect(() => write(at, settings, found!.server)).toThrow("changed");
  expect(readFileSync(file, "utf8")).toBe(edited);
  expect(changes(at)).toEqual([]);
});

test("a second setup does not put the words in front twice", () => {
  const first = plan(at, "claude").tools[0]!;
  write(at, first.settings, first.server);
  const again = plan(at, "claude").tools[0]!;
  expect(again.done).toBe(true);
  expect(wrapped(again.server.command)).toBe(true);
});

test("a table in a form that cannot be changed safely stays, and the person is told", async () => {
  const file = join(at.home, ".codex/config.toml");
  const text = 'mcp_servers = { playwright = { command = "npx", args = ["@playwright/mcp@latest"] } }\n';
  writeFileSync(file, text);
  const found = plan(at, "codex").tools[0]!;
  expect(found.tool).toBe("Playwright MCP");
  expect(() => write(at, found.settings, found.server)).toThrow("cannot change");
  expect(readFileSync(file, "utf8")).toBe(text);
  expect(changes(at)).toEqual([]);
});

test("Claude Code with a folder of its own gets the skill there and not into the home folder", async () => {
  const own = join(at.home, "elsewhere");
  at.env.CLAUDE_CONFIG_DIR = own;
  mkdirSync(own);
  cpSync(join(at.home, ".claude.json"), join(own, ".claude.json"));
  const before = console.log;
  console.log = () => {};
  try {
    await setup(["--write", "--agent", "claude"], at);
  } finally {
    console.log = before;
  }
  expect(existsSync(join(own, "skills/paperhands/SKILL.md"))).toBe(true);
  expect(existsSync(join(at.home, ".claude/skills"))).toBe(false);
  expect(wrapped(plan(at, "claude").tools[0]!.server.command)).toBe(true);
});

test("a server that Claude Code keeps for one project is found there and nowhere else", () => {
  const file = join(at.home, ".claude.json");
  const work = join(at.home, "work");
  const server = { type: "stdio", command: "npx", args: ["@playwright/mcp@latest"], env: {} };
  const text = JSON.stringify({ mcpServers: {}, projects: { [work]: { mcpServers: { playwright: server } }, [join(at.home, "other")]: { mcpServers: { playwright: server } } } }, null, 2);
  writeFileSync(file, text);
  const there = { ...at, cwd: join(work, "deep") };
  const [found, ...more] = plan(there, "claude").tools;
  expect(more).toEqual([]);
  write(there, found!.settings, found!.server);
  const now = JSON.parse(readFileSync(file, "utf8")).projects;
  expect(now[work].mcpServers.playwright).toEqual({ ...server, args: ["-y", PACK, "with", "npx", "@playwright/mcp@latest"] });
  expect(now[join(at.home, "other")].mcpServers.playwright).toEqual(server);
  // Claude Code writes its own numbers into this file all day.
  writeFileSync(file, readFileSync(file, "utf8").replace("{", '{\n  "numStartups": 43,'));
  undo(there);
  expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ numStartups: 43, ...JSON.parse(text) });
});

test("a file of ours that the person has changed is not written over", () => {
  const file = join(at.home, "SKILL.md");
  expect(make(at, file, "one")).toBe(true);
  expect(make(at, file, "two")).toBe(true);
  writeFileSync(file, "two, and a line of my own");
  expect(make(at, file, "three")).toBe(false);
  expect(readFileSync(file, "utf8")).toBe("two, and a line of my own");
});

test("an agent that asks and has no settings yet is the only one that is changed", async () => {
  const before = readFileSync(join(at.home, ".codex/config.toml"), "utf8");
  rmSync(join(at.home, ".cursor"), { recursive: true });
  const log = console.log;
  console.log = () => {};
  try {
    await setup(["--write"], { ...at, env: { PATH: "", CURSOR_AGENT: "1" } });
  } finally {
    console.log = log;
  }
  expect(readFileSync(join(at.home, ".codex/config.toml"), "utf8")).toBe(before);
  expect(changes(at).map((c) => c.file)).toEqual([join(at.home, ".cursor/skills/paperhands/SKILL.md")]);
  // Whatever runs in Cursor's terminal has this variable.
  expect(caller({ CURSOR_TRACE_ID: "1", CLAUDECODE: "1" })).toBe("claude");
});

test("with --all every agent hears of the hands, also one without a browser tool", async () => {
  rmSync(join(at.home, ".codex/config.toml"));
  writeFileSync(join(at.home, ".codex/config.toml"), 'model = "x"\n');
  const log = console.log;
  console.log = () => {};
  try {
    await setup(["--write", "--all"], at);
  } finally {
    console.log = log;
  }
  expect(existsSync(join(at.home, ".agents/skills/paperhands/SKILL.md"))).toBe(true);
});

test("undo takes our words out of a server that the person has changed or switched off since", () => {
  const file = join(at.home, ".codex/config.toml");
  writeFileSync(file, '[mcp_servers.playwright]\ncommand = "npx"\nargs = ["@playwright/mcp@latest"]\n');
  const [found] = plan(at, "codex").tools;
  write(at, found!.settings, found!.server);
  writeFileSync(file, `${readFileSync(file, "utf8").replace('@latest"]', '@latest", "--caps=vision"]')}enabled = false\n`);
  undo(at);
  expect(readFileSync(file, "utf8")).toBe('[mcp_servers.playwright]\ncommand = "npx"\nargs = ["@playwright/mcp@latest", "--caps=vision"]\nenabled = false\n');
});

test("a newer version takes the place of the one in the settings, and undo still finds the way back", () => {
  const file = join(at.home, ".cursor/mcp.json");
  const text = readFileSync(file, "utf8");
  const [first] = plan(at, "cursor").tools;
  write(at, first!.settings, first!.server);
  // As an older one had written it.
  for (const each of [file, join(at.home, ".paperhands/undo.json")]) writeFileSync(each, readFileSync(each, "utf8").replace(PACK, "paperhands@0.0.1"));
  const [old] = plan(at, "cursor").tools;
  expect(old!.done).toBe(true);
  write(at, old!.settings, old!.server);
  expect(plan(at, "cursor").tools[0]!.server.command).toEqual(COMMANDS.cursor![0]!);
  undo(at);
  expect(JSON.parse(readFileSync(file, "utf8"))).toEqual(JSON.parse(text));
});

test("undo after two versions and a change by the person gives back a command that starts", () => {
  const file = join(at.home, ".cursor/mcp.json");
  const there: Place = { ...at, platform: "win32", env: { ...at.env, USERPROFILE: at.home } };
  const args = () => JSON.parse(readFileSync(file, "utf8")).mcpServers.playwright;
  for (const own of [["uvx", "browser-use", "--mcp"], ["cmd", "/d", "/c", "npx", "@playwright/mcp@latest"]]) {
    writeFileSync(file, JSON.stringify({ mcpServers: { playwright: { command: own[0], args: own.slice(1) } } }, null, 2));
    const [first] = plan(there, "cursor").tools;
    write(there, first!.settings, first!.server);
    for (const each of [file, join(at.home, ".paperhands/undo.json")]) writeFileSync(each, readFileSync(each, "utf8").replaceAll(PACK, "paperhands@0.0.1"));
    const [old] = plan(there, "cursor").tools;
    write(there, old!.settings, old!.server);
    const newer = args();
    writeFileSync(file, JSON.stringify({ mcpServers: { playwright: { ...newer, args: [...newer.args, "--between"] } } }, null, 2));
    for (const each of [file, join(at.home, ".paperhands/undo.json")]) writeFileSync(each, readFileSync(each, "utf8").replaceAll(PACK, "paperhands@0.0.2"));
    const [second] = plan(there, "cursor").tools;
    write(there, second!.settings, second!.server);
    const mine = args();
    writeFileSync(file, JSON.stringify({ mcpServers: { playwright: { ...mine, args: [...mine.args, "--more"] } } }, null, 2));
    undo(there);
    expect(args()).toEqual({ command: own[0], args: [...own.slice(1), "--between", "--more"] });
  }
});

test("undo writes a short name out, because only we know it", () => {
  const file = join(at.home, ".cursor/mcp.json");
  const [found] = plan(at, "cursor").tools;
  write(at, found!.settings, found!.server);
  writeFileSync(file, JSON.stringify({ mcpServers: { Playwright: { command: "/opt/node", args: ["/opt/npx", "-y", "paperhands", "with", "playwright-mcp"] } } }));
  undo(at);
  expect(JSON.parse(readFileSync(file, "utf8")).mcpServers.Playwright).toEqual({ command: "npx", args: ["-y", "@playwright/mcp@latest"] });
});

test("a settings file that cannot be read any more does not keep undo from the others", () => {
  const texts = new Map<string, string>();
  for (const id of ["codex", "cursor"]) {
    const [found] = plan(at, id).tools;
    texts.set(found!.settings.file, readFileSync(found!.settings.file, "utf8"));
    write(at, found!.settings, found!.server);
  }
  const [codex, cursor] = [...texts.keys()] as [string, string];
  rmSync(cursor);
  mkdirSync(cursor);
  expect(undo(at).join("\n")).toContain("could not be changed back");
  expect(readFileSync(codex, "utf8")).toBe(texts.get(codex)!);
  expect(changes(at).map((c) => c.file)).toEqual([cursor]);
});

test.skipIf(!links)("a project of Claude Code is found through a link and, where capitals do not count, in any writing", () => {
  const work = join(at.home, "work");
  mkdirSync(work);
  symlinkSync(work, join(at.home, "short"));
  const server = { command: "npx", args: ["@playwright/mcp@latest"] };
  const file = join(at.home, ".claude.json");
  const found = (folder: string, there: Partial<Place>) => {
    writeFileSync(file, JSON.stringify({ projects: { [folder]: { mcpServers: { playwright: server } } } }));
    return plan({ ...at, ...there }, "claude").tools.length;
  };
  expect(found(work, { cwd: join(at.home, "short") })).toBe(1);
  expect(found("C:\\Users\\Sam\\shop", { cwd: "c:\\Users\\Sam\\shop", platform: "win32" })).toBe(1);
  expect(found("/srv/Shop", { cwd: "/srv/shop", platform: "linux" })).toBe(0);
});
