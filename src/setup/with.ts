// `paperhands with <command>`: runs a browser tool so that it works in the Chrome that has a hand.
import { type ChildProcess, spawn } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { letGo } from "../app/alone.ts";
import { atEnd } from "../app/terminal.ts";
import { nameOf } from "../browsers.ts";
import { isSet, port, whose } from "../variables.ts";
import { caller, type Place, SHORT, tool, which } from "./agents.ts";
import { folder } from "./config.ts";
import { chrome } from "./look.ts";
import { me, version } from "./me.ts";
import { end, runs } from "./process.ts";

export const address = (env: NodeJS.ProcessEnv) => `http://127.0.0.1:${port(env)}`;

/** What the line to Chrome says about itself. */
export interface Tap {
  version: string;
  pid: number;
  /** `failed` says why it did not start the last time */
  chrome: { connected: boolean; version?: string; failed?: string };
  drawn: "on the screen" | "in the page";
  /** why the hand is in the page and not on the screen */
  why?: string;
  /** whether there is something that draws hands */
  hands: boolean;
  clients: { name: string; since: string }[];
  presses: number;
  inputs: { withHand: number; withoutHand: number };
  last?: { at: string; act: string; handArrived: boolean };
}

/** A busy computer takes its time to answer. */
const PATIENCE = 5000;

/** Asks what answers on the port: our line to Chrome, something else, or nothing. The line of another person on this
 *  computer is something else: their Chrome is signed in as they are, and its window is on their screen. */
export async function ask(at: Place): Promise<Tap | "other" | undefined> {
  try {
    const answer = await fetch(`${address(at.env)}/paperhands`, { signal: AbortSignal.timeout(PATIENCE) });
    const said = (await answer.json().catch(() => undefined)) as (Tap & { whose?: string }) | undefined;
    return said?.version && said.whose === whose(at.home) ? said : "other";
  } catch (error) {
    return (error as Error).name === "TimeoutError" ? "other" : undefined;
  }
}

export const chromeLog = (at: Place) => join(folder(at), "chrome.log");

/** Where we write down which line to Chrome we have started: its number and the file that it runs. Each port has its own. */
const noted = (at: Place) => join(folder(at), `chrome-${port(at.env)}.json`);

/** The variables for each port on which we have started one, and for the one that counts now. */
export function ports(at: Place): NodeJS.ProcessEnv[] {
  const files = existsSync(folder(at)) ? readdirSync(folder(at)) : [];
  const known = files.flatMap((file) => /^chrome-(\d+)\.json$/.exec(file)?.[1] ?? []);
  return [...new Set([String(port(at.env)), ...known])].map((number) => ({ ...at.env, PAPERHANDS_PORT: number }));
}

/**
 * Ends the line to Chrome that we have started, and with it its Chrome. Only the note is believed, and only while a program
 * with this number still runs that file: what the port answers could come from anybody.
 */
export async function stop(at: Place): Promise<"none" | "ended" | "stays"> {
  const tap = await ask(at);
  if (!tap) rmSync(noted(at), { force: true });
  if (!tap || tap === "other") return "none";
  const { pid, cli } = (existsSync(noted(at)) ? JSON.parse(readFileSync(noted(at), "utf8")) : {}) as { pid?: number; cli?: string };
  if (!pid || !cli || pid !== tap.pid || !isAbsolute(cli)) return "stays";
  const words = [cli, " chrome "];
  const gone = async () => {
    // On a busy computer it asks its Chrome for half a minute whether that is its own.
    for (let i = 0; i < 350 && (await ask(at)); i++) await new Promise((go) => setTimeout(go, 100));
    return !(await ask(at));
  };
  // Windows ends a program at once, and its Chrome would stay: so there it is asked first.
  const asked = at.platform === "win32" && runs(pid, words) && (await fetch(`${address(at.env)}/paperhands/end`, { method: "PUT", signal: AbortSignal.timeout(PATIENCE) }).then((r) => r.ok && gone(), () => false));
  if (!asked && !end(pid, words)) return "stays";
  rmSync(noted(at), { force: true });
  await gone();
  return "ended";
}

/** Starts `paperhands chrome` beside us when it does not run yet, and waits until its port answers. */
export async function ready(at: Place): Promise<Tap> {
  let tap = await ask(at);
  // One that is of another version, or draws on the screen where the page is wanted, makes room, unless somebody works with it.
  const other = tap && tap !== "other" && (tap.version !== version() || (isSet("PAPERHANDS_IN_PAGE", at.env) && tap.drawn !== "in the page"));
  if (other && !(tap as Tap).clients.length && (await stop(at)) === "ended") tap = undefined;
  if (!tap) {
    mkdirSync(folder(at), { recursive: true, mode: 0o700 });
    const log = openSync(chromeLog(at), "w", 0o600);
    const cli = fileURLToPath(new URL("../cli.js", import.meta.url));
    let ended = false;
    letGo();
    const child = spawn(process.execPath, [cli, "chrome", "--later", "--port", String(port(at.env))], { detached: true, stdio: ["ignore", log, log], windowsHide: true, env: { ...at.env, PAPERHANDS_VERSION: version() }, cwd: at.home });
    closeSync(log);
    child.once("exit", () => (ended = true)).unref();
    for (const end = Date.now() + 15_000; !tap && !ended && Date.now() < end; tap = await ask(at)) await new Promise((go) => setTimeout(go, 80));
    // Another tool may have been quicker with the same.
    if (!tap) tap = await ask(at);
    if (tap && tap !== "other" && tap.pid === child.pid) writeFileSync(noted(at), JSON.stringify({ pid: child.pid, cli }), { mode: 0o600 });
  }
  if (tap === "other") throw new Error(`Port ${port(at.env)} belongs to another program, or to another person on this computer. Set PAPERHANDS_PORT to a free one.`);
  if (!tap) throw new Error(`The line to Chrome did not start. Look into ${chromeLog(at)} or run: ${me()} doctor`);
  return tap;
}

/** Where the person has to look. Said when the window is about to open, or has just opened. */
const where = (at: Place) =>
  `paperhands: the agent works in its own ${nameOf(chrome(at))} window. ${isSet("PAPERHANDS_BEHIND", at.env) ? `It leaves the keyboard to you, because PAPERHANDS_BEHIND says so${process.platform === "darwin" ? ", and opens behind your other windows" : "; it may lie above your other windows at first"}.` : "It opens in front once and then stays where you put it. PAPERHANDS_BEHIND=1 leaves the keyboard to you even then."}`;

/** Brings up Chrome and the hands too and returns the line to them, so that a tool with little patience finds them there. The first time this fetches Electron. */
export async function warm(at: Place): Promise<string> {
  const running = (await ready(at)).chrome.connected;
  // Whoever asks gets an answer at once, and Chrome is on its way. On a busy computer it takes its time.
  const answer = await fetch(`${address(at.env)}/json/version`, { signal: AbortSignal.timeout(180_000) });
  if (!answer.ok) throw new Error((await answer.text()).trim());
  const { webSocketDebuggerUrl } = (await answer.json()) as { webSocketDebuggerUrl: string };
  if (running) return webSocketDebuggerUrl;
  let there: number | undefined;
  for (const began = Date.now(); Date.now() - began < 90_000; await sleep(100)) {
    const tap = await ask(at);
    if (!tap || tap === "other") break;
    if (tap.chrome.failed) throw new Error(tap.chrome.failed);
    if (tap.chrome.connected) there ??= Date.now();
    // The hands come up beside it. An act that is quicker goes without one.
    if (there && (tap.hands || Date.now() - there > 10_000)) {
      console.error(where(at));
      return webSocketDebuggerUrl;
    }
  }
  throw new Error(`The browser did not start. ${chromeLog(at)} may say why.`);
}

/** These would send the tool to a browser of its own. */
const AWAY: Record<string, RegExp> = {
  "Playwright MCP": /^--(headless|isolated|extension|browser|user-data-dir|storage-state|executable-path|cdp-endpoint|device|channel)$/,
  "chrome-devtools-mcp": /^--(headless|isolated|autoConnect|auto-connect|browserUrl|browser-url|wsEndpoint|ws-endpoint|executablePath|executable-path|userDataDir|user-data-dir|channel)$|^-[uwe]$/,
  "agent-browser": /^--(headed|cdp|auto-connect|profile|executable-path|provider|engine)$/,
};
/** Of those, the ones that stand alone. */
const ALONE = /^--(headless|isolated|extension|headed|autoConnect|auto-connect)$/;

/** The command as it has to run to reach our Chrome. */
export function aim(command: string[], env: NodeJS.ProcessEnv): { command: string[]; env: NodeJS.ProcessEnv } {
  const url = address(env);
  const full = [...(SHORT[command[0] ?? ""] ?? command.slice(0, 1)), ...command.slice(1)];
  const what = tool(full) ?? "";
  const away = AWAY[what];
  const kept: string[] = [];
  for (let i = 0; i < full.length; i++) {
    const [flag = "", value] = full[i]!.split("=", 2);
    if (!away?.test(flag)) kept.push(full[i]!);
    else if (value === undefined && !ALONE.test(flag) && !full[i + 1]?.startsWith("-")) i++;
  }
  if (what === "chrome-devtools-mcp") kept.push("--browserUrl", url);
  if (what === "agent-browser") kept.splice(kept.findIndex((word) => word.includes("agent-browser")) + 1, 0, "--cdp", url);
  // agent-browser keeps a helper for each session; one that already works in another browser would go on there.
  // A company proxy must not be asked for an address on this computer.
  const direct = [env.NO_PROXY ?? env.no_proxy, "127.0.0.1"].filter(Boolean).join(",");
  // Two agents would share it, and with it the names @e1, @e2 of what each has seen.
  const own = ["paperhands", caller(env), port(env) === 9333 ? undefined : port(env)].filter(Boolean).join("-");
  const session = env.AGENT_BROWSER_SESSION ?? own;
  // The helper of browser-use belongs to a name, too: the one without a name may already work in the person's own browser.
  const helper = { BU_NAME: env.BU_NAME ?? own, BU_CDP_URL: url, BU_CDP_WS: undefined };
  return { command: kept, env: { ...env, ...helper, AGENT_BROWSER_SESSION: session, NO_PROXY: direct, no_proxy: direct, PLAYWRIGHT_MCP_CDP_ENDPOINT: url, AGENT_BROWSER_CDP: url, PAPERHANDS_CDP: url } };
}

/** Starts a program the way a shell would find it. Windows cannot start npx and other .cmd files by themselves. */
function start(command: string[], at: Place, env: NodeJS.ProcessEnv): ChildProcess {
  const [name = "", ...args] = command;
  const file = /[\\/]/.test(name) ? name : which(name, at);
  if (at.platform !== "win32" || !file || !/\.(cmd|ps1)$/i.test(file)) return spawn(name, args, { stdio: "inherit", env });
  const npx = join(dirname(file), "node_modules/npm/bin/npx-cli.js");
  if (/npx\.cmd$/i.test(file) && existsSync(npx)) return spawn(process.execPath, [npx, ...args], { stdio: "inherit", env });
  const quoted = [file, ...args].map((word) => `"${word.replaceAll('"', '""')}"`).join(" ");
  return spawn("cmd", ["/d", "/s", "/c", `"${quoted}"`], { stdio: "inherit", env, windowsVerbatimArguments: true });
}

export async function run(command: string[], at: Place): Promise<number> {
  if (!command.length) {
    await warm(at);
    console.log(`${address(at.env)}\nChrome is open. Connect your browser tool to this address (Chrome DevTools Protocol).`);
    return 0;
  }
  const aimed = aim(command, at.env);
  // A server for an agent must answer the agent at once. It asks for Chrome only later, at its first task.
  const patient = tool(aimed.command) !== "agent-browser" && command.some((word) => /mcp/i.test(word) && !/^\w+:\/\//.test(word));
  // On the port of somebody else it would work in their browser.
  if (patient && (await ask(at)) === "other") await ready(at);
  if (patient) ready(at).then((tap) => tap.chrome.connected || console.error(where(at)), (error: Error) => console.error(`paperhands: ${error.message}`));
  else await warm(at);
  // agent-browser leaves a program of its own behind.
  letGo();
  const child = start(aimed.command, at, aimed.env);
  atEnd((signal) => child.kill(signal));
  return new Promise((resolve, reject) => {
    child.once("error", (error: NodeJS.ErrnoException) => reject(error.code === "ENOENT" ? new Error(`There is no program ${aimed.command[0]} here.`) : error));
    child.once("exit", (code) => resolve(code ?? 1));
  });
}
