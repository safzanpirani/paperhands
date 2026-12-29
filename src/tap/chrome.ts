// `paperhands chrome`: a browser for agents, and the place where they connect to it.
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { access, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { homedir, networkInterfaces } from "node:os";
import { dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";
import { Plain } from "../app/launch.ts";
import { atEnd } from "../app/terminal.ts";
import { candidates, profile as home } from "../browsers.ts";
import { version } from "../setup/me.ts";
import { isSet, port as portOf, whose } from "../variables.ts";
import { Eye } from "./eye.ts";
import { Door } from "./door.ts";
import { COLOURS } from "./glass.ts";
import { Places } from "./place.ts";
import { Tabs } from "./tabs.ts";
import { type Browser, serve } from "./tap.ts";

export const HELP = `paperhands chrome [url]       a Chrome in which a paper hand does what your agent does
  --port N        where agents connect (9333), or set PAPERHANDS_PORT=N
  --attach URL    use a browser that already runs with a debugging port, http://127.0.0.1:9222 or ws://…
  --browser PATH  another Chrome, Edge, Brave or Chromium, or set PAPERHANDS_BROWSER=PATH
  --in-page       draw the hand inside the page, or set PAPERHANDS_IN_PAGE=1: for recordings, remote and headless
                  browsers, and wherever our own window does not show or shows a black box
  --headless      a browser without a window; the hand is drawn inside the page
  --fast          half the time for every move, or set PAPERHANDS_FAST=1
  --name N        a sticker on the sleeve
  --colour C      blue, coral, yellow, green, kraft or white
  --listen docker one more address, for agents in a container; it begins with a secret
  --later         open the port now and the browser when the first agent comes
  --behind        never take the front, or set PAPERHANDS_BEHIND=1; otherwise the browser opens in front of your windows
                  once, and later tabs and acts leave the front alone`;

const exists = (path: string) => access(path).then(() => true, () => false);

async function find(): Promise<string> {
  for (const path of candidates()) if (await exists(path)) return path;
  throw new Plain("No Chrome, Edge, Brave or Chromium found. Say where it is with --browser PATH or PAPERHANDS_BROWSER.");
}

/** Wayland tells no program where its window is. */
const wayland = process.platform === "linux" && !!process.env.WAYLAND_DISPLAY;

async function meet(http: string | undefined, ws: string, startedByUs: boolean, remote: boolean, inPage?: boolean, opened = false): Promise<Browser> {
  const eye = await Eye.open(ws, http);
  const { product, userAgent } = await eye.ask("Browser.getVersion", {}, undefined, 5000);
  const headless = /Headless/.test(`${product} ${userAgent}`);
  const version = String(product);
  // What a person has opened by themselves behaves as they know it.
  const tabs = startedByUs ? new Tabs(eye, version) : undefined;
  return { http, ws, eye, tabs, places: new Places(eye, startedByUs, tabs), version, startedByUs, opened, contexts: new Map(), inPage: inPage ?? (remote || headless) };
}

async function line(http: string): Promise<string> {
  const said = await fetch(`${http}/json/version`, { signal: AbortSignal.timeout(2000) });
  return ((await said.json()) as { webSocketDebuggerUrl: string }).webSocketDebuggerUrl;
}

async function attach(to: string, inPage?: boolean): Promise<Browser> {
  if (/^wss?:/.test(to)) return meet(undefined, to, false, true, inPage);
  const http = new URL(to).origin;
  const local = /^(localhost|127\.|\[::1\])/.test(new URL(to).hostname);
  const ws = await line(http).catch(() => {
    throw new Plain(`No browser answers at ${http}. Since version 136 Chrome opens a debugging port only for a folder of its own:
  chrome --remote-debugging-port=${new URL(http).port || 9222} --user-data-dir=<a new folder>
Or leave --attach away, and paperhands starts a Chrome with a folder of its own. A browser that only has a socket is named by its ws:// address.`);
  });
  // A browser on another computer has its windows there.
  return meet(http, ws, false, !local || wayland, inPage);
}

/** The folder of our own browser. What belongs to it lies beside it. */
const PROFILE = process.env.PAPERHANDS_PROFILE || join(homedir(), ".paperhands", "chrome");
/** Tools that take only the folder of a browser find us in this one, by the file that Chrome would have written. */
const CONNECT = join(dirname(PROFILE), "connect", "DevToolsActivePort");

/** The secret of the address for containers: made once, so that it can stay in their settings. */
async function secret(): Promise<string> {
  const path = join(dirname(PROFILE), "token");
  const old = await readFile(path, "utf8").catch(() => "");
  if (/^\w{32}$/.test(old)) return old;
  const token = randomBytes(16).toString("hex");
  await writeFile(path, token, { mode: 0o600 });
  return token;
}

/** Networks that only containers and virtual machines of this computer are in. */
const INSIDE = /^(docker|br-|podman|cni|incus|lxc|lxd|virbr|vmnet|bridge\d{3})/;

/** Where a container finds this computer. Docker Desktop brings it to 127.0.0.1; on Linux it is a network of its own. */
function bridge(where: string): string {
  if (where === "docker" && process.platform !== "linux") return "127.0.0.1";
  for (const [name, all = []] of Object.entries(networkInterfaces()))
    for (const { address, family } of all)
      if (INSIDE.test(name) && family === "IPv4" && (where === address || (where === "docker" && name === "docker0"))) return address;
  throw new Plain(
    where === "docker"
      ? "Docker has no network docker0 here. Give the address of its bridge with --listen ADDRESS (ip -4 addr shows it)."
      : `${where} is not the address of a network for containers. For another computer use ssh -L 9333:127.0.0.1:9333.`,
  );
}

interface Start {
  browser?: string;
  url?: string;
  headless: boolean;
  /** its window takes neither the front nor the keyboard */
  behind: boolean;
  inPage?: boolean;
}

/** The Chrome that answers in the folder of a profile. Chrome writes down there which port it took. */
async function living(profile: string): Promise<{ http: string; ws: string } | undefined> {
  const [port, path] = (await readFile(join(profile, "DevToolsActivePort"), "utf8").catch(() => "")).split("\n");
  if (!port || !path) return;
  const http = `http://127.0.0.1:${port}`;
  const ws = await line(http).catch(() => undefined);
  // After a crash the file stays, and another browser may have got this port.
  return ws?.endsWith(path.trim()) ? { http, ws } : undefined;
}

/** The profile in which this process has started a Chrome that has not ended since. It may still be opening, or may have
 *  come too late for the agent that asked for it. */
let launched: string | undefined;
/** Chrome does not know this word and keeps it, so that we know our own one again. */
const MARK = `--paperhands=${process.pid}.${Date.now()}`;
/** Whether this process has started the browser, and not somebody else in the same profile, before ours or after it has
 *  ended. The answer waits for the graphics process, which takes its time on a busy computer. */
const isOurs = (eye: Eye) => eye.ask("SystemInfo.getInfo", {}, undefined, 30_000).then((r) => String(r.commandLine).includes(MARK), () => false);
/** somebody ends us */
let leaving = false;

/** Whether a Chrome has this profile open: it keeps a file there meanwhile, on Linux a link that leads to nothing. */
const held = async (profile: string) => (await readdir(profile)).includes(process.platform === "win32" ? "lockfile" : "SingletonLock");

async function start({ browser, url, headless, behind, inPage }: Start): Promise<Browser> {
  const program = browser ?? (await find());
  const profile = `${home(program)}${headless && !process.env.PAPERHANDS_PROFILE ? "-headless" : ""}`;
  await mkdir(profile, { recursive: true, mode: 0o700 });
  let there = await living(profile);
  if (!there) {
    const args = [
      `--user-data-dir=${profile}`,
      MARK,
      "--remote-debugging-port=0",
      "--no-first-run",
      "--no-default-browser-check",
      "--hide-crash-restore-bubble",
      // An agent goes on while its window lies behind others.
      "--disable-background-timer-throttling",
      "--disable-backgrounding-occluded-windows",
      "--disable-renderer-backgrounding",
      // Through XWayland its place can be known.
      ...(wayland && process.env.DISPLAY && !headless ? ["--ozone-platform=x11"] : []),
      ...(headless ? ["--headless=new", "--window-size=1280,800", "--use-mock-keychain"] : []),
      // The hand inside the page needs WebGL, which Chrome keeps from computers without a graphics card.
      "--ignore-gpu-blocklist",
      ...(headless || inPage || (process.platform === "linux" && !(await exists("/dev/dri"))) ? ["--enable-unsafe-swiftshader"] : []),
    ];
    const app = !headless && process.platform === "darwin" && program.match(/^(.*\.app)\/Contents\//)?.[1];
    // A first window of its own would take the front. Without one, the first tab brings a window that does not.
    const quiet = behind && !headless;
    if (quiet) args.push("--no-startup-window");
    else if (url) args.push(url);
    let failed: Error | undefined;
    /** when it has ended without a fault: `open` always, and a Chrome that finds another one in the same profile */
    let ended = Infinity;
    const run = () => {
      const child = app
        ? spawn("open", [...(behind ? ["-g"] : []), "-n", "-a", app, "--args", ...args], { stdio: "ignore", detached: true })
        : spawn(program, args, { stdio: "ignore", detached: true });
      ended = Infinity;
      child.once("error", (e) => (failed = new Plain(`The browser could not be started: ${e.message}`)));
      child.once("exit", (code, signal) => {
        ended = Date.now();
        if (code || signal) failed ??= new Plain(`The browser ended at once (${signal ?? `code ${code}`}). To see why, start it in a terminal: "${program}" --user-data-dir="${profile}"`);
      });
      child.unref();
      return child;
    };
    let child = run();
    let again = 3;
    launched = profile;
    for (const end = Date.now() + 60_000; !there; there = await living(profile)) {
      if (failed) {
        launched = undefined;
        throw failed;
      }
      // Without its port nobody can ask it to close. `open` is not the browser: there we wait for the port.
      if (leaving && !app && child.kill()) {
        launched = undefined;
        throw new Plain("Ended while the browser was opening.");
      }
      // The other one was just ending: the person has closed its window a moment ago.
      // While any Chrome holds the profile, another start would only give that one one more window.
      if (!app && Date.now() - ended > 2000 && again && !(await held(profile))) [child, again] = [run(), again - 1];
      // One that is only slow stays. The next agent finds it open.
      if (Date.now() > end) throw new Plain("The browser did not start within a minute. When its window comes after all, try again.");
      await sleep(100);
    }
  }
  // Another line of ours may work in it. Whoever has opened it closes it.
  const now = await meet(there.http, there.ws, true, wayland && !process.env.DISPLAY, inPage, launched === profile);
  if (process.platform === "darwin" && !headless) {
    // The cookies need a key from the keychain, and pages wait for the cookies.
    const slow = setTimeout(() => console.log("The first page waits for the macOS keychain. If a dialog asks about Chrome Safe Storage, allow it once."), 3000);
    now.eye.ask("Storage.getCookies", {}, undefined, 60_000).catch(() => {}).finally(() => clearTimeout(slow));
  }
  const tabs = await now.eye.tabs().catch(() => undefined);
  if (tabs && !tabs.length) await now.eye.ask("Target.createTarget", { url: url ?? "chrome://newtab/", focus: false }, undefined, 5000).catch(() => {});
  // Started by a program that is not in front, Windows may put it behind all others.
  else if (tabs && process.platform === "win32" && now.opened && !behind) await now.eye.ask("Target.activateTarget", { targetId: tabs[0] }, undefined, 5000).catch(() => {});
  // From now on it stays where the person puts it.
  const { tabs: turner, eye } = now;
  if (turner && process.platform === "darwin" && !headless)
    // Nobody waits for it: a Chrome that has just opened takes its time for such questions.
    void eye.ask("SystemInfo.getProcessInfo", {}, undefined, 30_000).then(({ processInfo }) => {
      const door = (turner.door = new Door(processInfo.find((p: { type: string }) => p.type === "browser").id));
      void eye.closed.then(() => door.end());
    }).catch(() => {});
  return now;
}

/** `app` brings up the program that draws the hands (see `Options` in tap.ts). */
export async function chrome(argv: string[], app: () => Promise<boolean>): Promise<void> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    allowNegative: true,
    options: {
      port: { type: "string" },
      attach: { type: "string" },
      browser: { type: "string" },
      "in-page": { type: "boolean" },
      headless: { type: "boolean", default: false },
      fast: { type: "boolean" },
      listen: { type: "string" },
      name: { type: "string" },
      colour: { type: "string" },
      later: { type: "boolean", default: false },
      behind: { type: "boolean" },
      help: { type: "boolean", short: "h", default: false },
    },
  });
  if (values.help) return console.log(HELP);
  const port = portOf(process.env, values.port);
  const at = `http://127.0.0.1:${port}`;
  if (values.colour && !["white", ...COLOURS].includes(values.colour)) throw new Plain(`There is no ${values.colour} hand. --colour takes ${COLOURS.join(", ")} or white.`);
  const inPage = values["in-page"] ?? (isSet("PAPERHANDS_IN_PAGE") || undefined);
  const fast = values.fast ?? isSet("PAPERHANDS_FAST");
  /** The person has seen the window once and may have put it away since. */
  let behind = values.behind ?? isSet("PAPERHANDS_BEHIND");
  await mkdir(dirname(CONNECT), { recursive: true, mode: 0o700 });
  const listen = values.listen
    ? { address: bridge(values.listen), port: port + 1, token: await secret() }
    : undefined;
  const [url] = positionals;

  let now: Browser | undefined;
  let coming: Promise<Browser> | undefined;
  /** why no hand can lie on this screen, known before the first agent comes */
  let refused = "";
  /** why the browser did not start the last time */
  let failed = "";
  /** The browser, started again when the person has closed it. */
  const browser = async () => {
    const there = await started();
    // It can live on without a window: on macOS, and wherever it has begun without one.
    const tabs = there.startedByUs ? await there.eye.tabs().catch(() => undefined) : undefined;
    if (tabs && !tabs.length) await there.eye.ask("Target.createTarget", { url: "chrome://newtab/", focus: false }, undefined, 5000).catch(() => {});
    return there;
  };
  const started = () =>
    (coming ??= (async () => {
      failed = "";
      // It takes a second or two. Whether it runs is asked again for each agent.
      if (!inPage && !values.headless) app().then(() => (refused = ""), (error: Error) => (refused = error.message));
      now = values.attach
        ? await attach(values.attach, inPage)
        : await start({ browser: values.browser ?? (process.env.PAPERHANDS_BROWSER || undefined), url, headless: values.headless, behind, inPage });
      behind = true;
      void now.eye.closed.then(() => (now = coming = launched = undefined));
      return now;
    })().catch((e: Error) => {
      coming = undefined;
      failed = e.message;
      console.log(`No browser: ${e.message}`);
      throw e;
    }));

  try {
    await serve({
      port,
      browser,
      running: () => now,
      refused: () => refused,
      failed: () => failed,
      inPage: inPage ?? values.headless,
      leave: () => void leave(),
      app,
      hello: { ...(values.name && { name: values.name }), ...(values.colour && { colour: values.colour }) },
      fast,
      known: `Chrome/${(await readFile(join(PROFILE, "Last Version"), "utf8").catch(() => "")) || "140.0.0.0"}`,
      listen,
      version: process.env.PAPERHANDS_VERSION ?? version(),
      say: (line) => console.log(line),
    });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EADDRINUSE") throw e;
    const taken = (e as { port?: number }).port ?? port;
    const said = await fetch(`${at}/paperhands`, { signal: AbortSignal.timeout(5000) }).then((r) => r.json() as Promise<{ pid: number; whose?: string }>).catch(() => undefined);
    const ours = taken === port && said?.whose === whose() ? said : undefined;
    if (!ours) throw new Plain(`Port ${taken} is taken. Choose another one with --port N or PAPERHANDS_PORT=N.`);
    // It opens its browser when asked for it.
    if (!values.later) await fetch(`${at}/json/version`, { signal: AbortSignal.timeout(60_000) });
    return console.log(`paperhands is already there: ${at} (process ${ours.pid}; for other options end that one first)`);
  }

  const leave = async () => {
    // Who asks twice does not want to wait.
    if (leaving) process.exit(1);
    leaving = true;
    // What we have opened goes with us, also when it is only about to open.
    await rm(CONNECT, { force: true });
    await coming?.catch(() => {});
    if (now?.opened && (await isOurs(now.eye))) await now.eye.ask("Browser.close").catch(() => {});
    else if (launched && !now) {
      const late = await living(launched);
      const eye = late && (await Eye.open(late.ws, late.http).catch(() => undefined));
      if (eye && (await isOurs(eye))) await eye.ask("Browser.close").catch(() => {});
    }
    process.exit(0);
  };
  atEnd(leave);

  if (!values.later) await browser();
  // While somebody ends us, nothing new is written down.
  if (leaving) return new Promise(() => {});
  await writeFile(CONNECT, `${port}\n/devtools/browser/paperhands`);
  const named = values.listen === "docker";
  console.log(`paperhands is ready: ${at}

Tell your agent:   Use the browser at ${at} (Chrome DevTools Protocol) and nothing else.

Playwright MCP     npx @playwright/mcp@latest --cdp-endpoint ${at}
Chrome DevTools    npx chrome-devtools-mcp@latest --browserUrl ${at}
agent-browser      agent-browser --cdp ${port} open example.com
browser-use        Browser(cdp_url="${at}")
Playwright         chromium.connectOverCDP("${at}")
${listen ? `From a container   ws://${named ? "host.docker.internal" : listen.address}:${listen.port}/${listen.token}\n                   Whoever knows this address has this browser.${named ? " docker run needs --add-host=host.docker.internal:host-gateway on Linux." : ""}\n` : ""}`);
  await new Promise(() => {});
}
