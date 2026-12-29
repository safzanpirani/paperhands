// The agents this program knows: how one sees that they are here, and where they write down their tools.
import { existsSync, lstatSync, readFileSync, realpathSync } from "node:fs";
import { basename, delimiter, join } from "node:path";
import { parse as parseJson } from "jsonc-parser/lib/esm/main.js";
import { parse as parseToml } from "smol-toml";

export interface Place {
  /** the folder of the person */
  home: string;
  platform: NodeJS.Platform;
  env: NodeJS.ProcessEnv;
  /** where the agent works; projects have settings of their own */
  cwd: string;
}

/** A program that an agent starts to get tools. */
export interface Server {
  name: string;
  /** the program and its arguments, in one row */
  command: string[];
}

export interface Settings {
  /** where it really lies, behind any link */
  file: string;
  /** the path that the person knows */
  known?: string;
  /** the key that holds the servers */
  under: "mcpServers" | "servers" | "mcp" | "mcp_servers";
  /** Claude Code's usual place: below the folder of the project, in the settings for the whole computer */
  project?: string;
}

interface Known {
  id: string;
  name: string;
  /** its command, when it has one */
  bin?: string;
  /** files that only this agent makes; the first ones are for the whole computer, `./` for a project */
  files: (at: Place) => string[];
  under: Settings["under"];
  /** where it looks for skills: here below the home folder, and in full once the agent has been found */
  skills?: string;
  /** how it learns of changed settings */
  again: string;
  /** a browser of its own, which nobody can put a hand on, and how to leave it aside */
  aside?: string;
}

const roaming = (at: Place, ...rest: string[]) =>
  at.platform === "darwin"
    ? join(at.home, "Library/Application Support", ...rest)
    : at.platform === "win32"
      ? join(at.env.APPDATA ?? join(at.home, "AppData/Roaming"), ...rest)
      : join(at.env.XDG_CONFIG_HOME ?? join(at.home, ".config"), ...rest);

const restart = "End the agent and start it again.";

export const KNOWN: Known[] = [
  { id: "claude", name: "Claude Code", bin: "claude", files: (at) => [join(at.env.CLAUDE_CONFIG_DIR ?? at.home, ".claude.json"), join(at.cwd, ".mcp.json")], under: "mcpServers", skills: ".claude/skills", again: "End this session and start it again with: claude --continue" },
  { id: "codex", name: "Codex", bin: "codex", files: (at) => [join(at.env.CODEX_HOME ?? join(at.home, ".codex"), "config.toml"), join(at.cwd, ".codex/config.toml")], under: "mcp_servers", skills: ".agents/skills", again: "End this session and start it again with: codex resume --last", aside: "The browser of the Codex app (@Browser) has no hand. Do not use it while the person wants to see hands." },
  { id: "cursor", name: "Cursor", bin: "cursor-agent", files: (at) => [join(at.home, ".cursor/mcp.json"), join(at.cwd, ".cursor/mcp.json")], under: "mcpServers", skills: ".cursor/skills", again: "In Cursor's settings, under MCP, switch the server off and on.", aside: "Cursor's own browser has no hand. The person can switch it off: Settings, Tools & MCP, Browser Automation, Off." },
  { id: "gemini", name: "Gemini CLI", bin: "gemini", files: (at) => [join(at.home, ".gemini/settings.json"), join(at.cwd, ".gemini/settings.json")], under: "mcpServers", skills: ".gemini/skills", again: restart, aside: "Gemini CLI's own browser agent opens a browser without a hand. Do not use it while the person wants to see hands." },
  { id: "omp", name: "omp", bin: "omp", files: (at) => [join(at.home, ".omp/agent/mcp.json"), join(at.cwd, ".omp/mcp.json")], under: "mcpServers", skills: ".omp/agent/skills", again: "End this session and start it again with: omp --continue" },
  { id: "opencode", name: "OpenCode", bin: "opencode", files: (at) => ["opencode.json", "opencode.jsonc"].flatMap((f) => [join(at.env.XDG_CONFIG_HOME ?? join(at.home, ".config"), "opencode", f), join(at.cwd, f), join(at.cwd, ".opencode", f)]), under: "mcp", skills: ".config/opencode/skills", again: restart },
  { id: "droid", name: "Factory Droid", bin: "droid", files: (at) => [join(at.home, ".factory/mcp.json"), join(at.cwd, ".factory/mcp.json")], under: "mcpServers", skills: ".factory/skills", again: restart },
  { id: "vscode", name: "VS Code", files: (at) => [roaming(at, "Code/User/mcp.json"), join(at.cwd, ".vscode/mcp.json")], under: "servers", skills: ".agents/skills", again: "In VS Code run the command: MCP: List Servers, then Restart.", aside: "The browser inside VS Code has no hand. Do not use it while the person wants to see hands." },
  { id: "copilot", name: "GitHub Copilot", bin: "copilot", files: (at) => [join(at.env.COPILOT_HOME ?? join(at.home, ".copilot"), "mcp-config.json")], under: "mcpServers", skills: ".copilot/skills", again: "In VS Code run the command: MCP: List Servers, then Restart. In a terminal end Copilot and start it again." },
  { id: "devin", name: "Devin (before: Windsurf)", bin: "devin", files: (at) => [at.platform === "win32" ? roaming(at, "devin/mcp_config.json") : join(at.home, ".config/devin/mcp_config.json"), join(at.home, ".codeium/windsurf/mcp_config.json"), join(at.cwd, ".devin/mcp_config.json"), join(at.cwd, ".devin/mcp_config.local.json")], under: "mcpServers", again: restart },
  { id: "antigravity", name: "Antigravity", bin: "agy", files: (at) => [join(at.home, ".gemini/config/mcp_config.json"), join(at.cwd, ".agents/mcp_config.json")], under: "mcpServers", again: restart, aside: "Antigravity's own /browser has no hand. Do not use it while the person wants to see hands." },
  { id: "desktop", name: "Claude Desktop", files: (at) => [roaming(at, "Claude/claude_desktop_config.json")], under: "mcpServers", again: "Quit Claude Desktop by its icon in the notification area or the menu bar and open it again. Closing its window only hides it." },
];

export interface Agent extends Omit<Known, "files"> {
  settings: (Settings & { servers: Server[] })[];
  /** settings that could not be read, with the reason */
  broken: string[];
  /** its browser tool is one that no other program can stand in front of */
  own?: "claude-in-chrome" | "playwright-plugin";
}

/** Looks for a program on the PATH without starting it. */
export function which(name: string, at: Place): string | undefined {
  const ends = at.platform === "win32" ? [".cmd", ".exe", ".ps1", ""] : [""];
  for (const folder of (at.env.PATH ?? at.env.Path ?? "").split(delimiter))
    for (const end of ends) {
      const file = join(folder, name + end);
      if (folder && existsSync(file)) return file;
    }
}

/** Where the servers stand in the settings. OpenCode has put them one step deeper since version 2. */
export function steps(all: any, { under, project }: Pick<Settings, "under" | "project">): string[] {
  if (project !== undefined) return ["projects", project, under];
  const deep = under === "mcp" && all?.mcp?.servers && !Array.isArray(all.mcp.servers.command) && typeof all.mcp.servers === "object";
  return deep ? ["mcp", "servers"] : [under];
}

const among = (all: any, where: Pick<Settings, "under" | "project">) => steps(all, where).reduce((at, step) => at?.[step], all) ?? {};

/** The projects in Claude Code's own file that this folder lies in. `claude mcp add` writes there unless told otherwise. */
function projects(text: string, at: Place): string[] {
  // The same folder can be written in several ways: through a link, with another kind of slash, in capitals.
  const plain = (path: string) => {
    const real = existsSync(path) ? realpathSync(path) : path;
    const slashes = `${real.replaceAll("\\", "/").replace(/\/+$/, "")}/`;
    return at.platform === "linux" ? slashes : slashes.toLowerCase();
  };
  const here = plain(at.cwd);
  return Object.keys((parseJson(text) as { projects?: object } | undefined)?.projects ?? {}).filter((folder) => here.startsWith(plain(folder)));
}

/** The servers in one file of settings, with `off` also those that are switched off. Throws when the file cannot be read as what it should be. */
export function servers(text: string, where: Pick<Settings, "under" | "project">, off = false): Server[] {
  const { under } = where;
  let all: Record<string, unknown>;
  if (under === "mcp_servers") all = parseToml(text);
  else {
    const errors: unknown[] = [];
    all = parseJson(text, errors as never[], { allowTrailingComma: true, allowEmptyContent: true }) ?? {};
    if (errors.length) throw new Error("it is not valid JSON");
  }
  const entries = Object.entries(among(all, where) as Record<string, { command?: string | string[]; args?: string[]; enabled?: boolean; disabled?: boolean }>);
  return entries.flatMap(([name, s]) => {
    if (!s?.command || (!off && (s.enabled === false || s.disabled))) return [];
    return [{ name, command: Array.isArray(s.command) ? s.command : [s.command, ...(s.args ?? [])] }];
  });
}

/** The agents on this computer and what they have written down. The one that asks, `who`, is here even without a trace of it. */
export function agents(at: Place, who?: string): Agent[] {
  return KNOWN.flatMap(({ files, ...known }) => {
    const settings: Agent["settings"] = [];
    const broken: string[] = [];
    for (const file of new Set(files(at))) {
      if (!existsSync(file)) {
        if (lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink()) broken.push(`${file}: it is a link that leads to nothing, and stays as it is`);
        continue;
      }
      try {
        const [text, real] = [readFileSync(file, "utf8"), realpathSync(file)];
        const place = { file: real, known: file, under: known.under };
        settings.push({ ...place, servers: servers(text, place) });
        if (known.id === "claude" && basename(file) === ".claude.json")
          for (const project of projects(text, at)) settings.push({ ...place, project, servers: servers(text, { ...place, project }) });
      } catch (error) {
        broken.push(`${file}: ${(error as Error).message.split("\n")[0]}`);
      }
    }
    if (known.id !== who && !settings.length && !broken.length && !(known.bin && which(known.bin, at))) return [];
    const own = known.id === "claude" && at.env.CLAUDE_CONFIG_DIR;
    const agent: Agent = { ...known, settings, broken, skills: own ? join(own, "skills") : known.id === "opencode" ? join(at.env.XDG_CONFIG_HOME ?? join(at.home, ".config"), "opencode/skills") : known.skills && join(at.home, known.skills) };
    if (known.id === "claude") {
      const file = join(at.env.CLAUDE_CONFIG_DIR ?? join(at.home, ".claude"), "settings.json");
      if (settings.some((s) => /"claudeInChromeDefaultEnabled"\s*:\s*true/.test(readFileSync(s.file, "utf8")))) agent.own = "claude-in-chrome";
      const plugins = existsSync(file) ? (parseJson(readFileSync(file, "utf8")) as { enabledPlugins?: Record<string, boolean> })?.enabledPlugins : undefined;
      if (Object.entries(plugins ?? {}).some(([name, on]) => on && name.startsWith("playwright@"))) agent.own = "playwright-plugin";
    }
    return [agent];
  });
}

/** Browser tools that can be sent to a Chrome that already runs. */
const TOOLS: [RegExp, string][] = [
  [/@playwright\/mcp|playwright-mcp|mcp-server-playwright/, "Playwright MCP"],
  [/chrome-devtools-mcp/, "chrome-devtools-mcp"],
  [/agent-browser/, "agent-browser"],
  [/browser-use/, "browser-use"],
];

/** The short names one may use, and the packages they mean. */
export const SHORT: Record<string, string[]> = {
  // A range, because npx of npm 10 leaves only that alone while the helper of agent-browser runs.
  "agent-browser": ["npx", "-y", "agent-browser@0"],
  "playwright-mcp": ["npx", "-y", "@playwright/mcp@latest"],
  "chrome-devtools-mcp": ["npx", "-y", "chrome-devtools-mcp@latest"],
};

/** The name of the browser tool that this command starts, if it is one. The first word counts that names one: what comes
 *  later may be an address, or a text to type. */
export const tool = (command: string[]): string | undefined => command.flatMap((word) => TOOLS.find(([sign]) => sign.test(word))?.[1] ?? [])[0];

/** The agent that runs this program, as far as it says so. */
export function caller(env: NodeJS.ProcessEnv): string | undefined {
  // omp also says that it is Claude Code, for the sake of other programs.
  if (env.OMPCODE) return "omp";
  if (env.CODEX_THREAD_ID || env.CODEX_SANDBOX || env.CODEX_CI) return "codex";
  if (env.CURSOR_AGENT) return "cursor";
  if (env.GEMINI_CLI) return "gemini";
  if (env.OPENCODE) return "opencode";
  if (env.CLAUDECODE) return "claude";
  // Cursor gives this one to every program in its terminal.
  if (env.CURSOR_TRACE_ID) return "cursor";
}
