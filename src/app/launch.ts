// Starts the program that draws the hands: Electron, which npm brings without its 120 MB of binaries.
import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { appendFileSync, closeSync, copyFileSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { logPath } from "../protocol.ts";
import { letGo } from "./alone.ts";
import { missing } from "./native.ts";

/** Something the person can do something about; the command line says it without a stack. */
export class Plain extends Error {
  override name = "Plain";
}

/** Ends every message about a window that does not come: the way that works everywhere. */
export const IN_PAGE = "The hand can also be drawn inside the page, without a window of ours: npx paperhands chrome --in-page, or set PAPERHANDS_IN_PAGE=1.";

/** The program in one folder, as Electron's own install.js leaves it there. */
const program = (folder: string) => {
  try {
    const file = join(folder, "dist", readFileSync(join(folder, "path.txt"), "utf8"));
    return existsSync(file) ? file : undefined;
  } catch {}
};

/** Where Electron is. Fetches it the first time, and says so. Nothing of this goes to stdout, which may belong to an agent. */
export function electron(): string {
  const manifest = createRequire(import.meta.url).resolve("electron/package.json");
  const home = dirname(manifest);
  // npx of npm 10 installs a package anew at every call and would take the program away from under the hands.
  const own = join(dirname(logPath()), "program", `electron-${JSON.parse(readFileSync(manifest, "utf8")).version}`);
  const there = program(own) ?? program(home);
  if (there) return there;
  console.error("Fetching Electron, which draws the hands: about 120 MB, only this once.");
  fetchInto(home, own);
  const got = program(own);
  if (got) return got;
  throw new Plain(`Electron could not be fetched. Is there a connection to github.com, and half a gigabyte of free space? Behind a proxy, set HTTPS_PROXY, and NODE_EXTRA_CA_CERTS when it has a certificate of its own; ELECTRON_MIRROR names another place to fetch it from. In the sandbox of an agent, ask the person to let the command run outside.\n${IN_PAGE}`);
}

const pause = (ms: number) => void Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
export const alive = (pid: number) => {
  if (!pid) return false;
  try {
    return process.kill(pid, 0);
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
};

/** Who is fetching: 0 when he has not said so, or has just gone. */
const holder = (turn: string) => {
  try {
    return Number(readFileSync(join(turn, "pid"), "utf8"));
  } catch {
    return 0;
  }
};

/** Lets Electron's own installer unpack into a folder that only this process has, and puts it at its place when it is
 *  whole. The package itself may belong to the administrator, or somebody else may be fetching at the same time. */
export function fetchInto(home: string, own: string, node = process.execPath) {
  const half = `${own}.${process.pid}`;
  // Somebody who was ended in the middle has left a few hundred megabytes, perhaps under our own number.
  mkdirSync(dirname(own), { recursive: true, mode: 0o700 });
  for (const name of readdirSync(dirname(own))) {
    const pid = Number(name.match(/^electron-.*\.(\d+)$/)?.[1]);
    if (name.startsWith(`${basename(own)}.`) && pid && (pid === process.pid || !alive(pid))) rmSync(join(dirname(own), name), { recursive: true, force: true });
  }
  // Two that start for the first time would fetch it twice and get into each other's way.
  const turn = `${own}.turn`;
  for (let waits = 0; ; waits++) {
    try {
      mkdirSync(turn);
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
    const since = Date.now() - (statSync(turn, { throwIfNoEntry: false })?.mtimeMs ?? Date.now());
    // Its owner has ended in the middle. After a restart of the computer his number may be that of any program.
    if (since > 600_000 || (since > 2000 && !alive(holder(turn)))) rmSync(turn, { recursive: true, force: true });
    else {
      if (!waits) console.error("Another paperhands is fetching Electron; waiting for it.");
      pause(200);
    }
  }
  // The other one has done it meanwhile.
  if (program(own)) return rmSync(turn, { recursive: true, force: true });
  writeFileSync(join(turn, "pid"), String(process.pid));
  mkdirSync(half, { recursive: true, mode: 0o700 });
  try {
    for (const file of ["install.js", "package.json", "checksums.json"]) copyFileSync(join(home, file), join(half, file));
    const proxy = process.env.HTTPS_PROXY ?? process.env.https_proxy;
    // What the installer needs lies where Node would look for it from the package.
    const beside = [...(createRequire(join(home, "install.js")).resolve.paths("electron") ?? []), process.env.NODE_PATH].filter(Boolean).join(delimiter);
    const env = { ...process.env, NODE_PATH: beside, ...(proxy && { ELECTRON_GET_USE_PROXY: "1" }) };
    const unzip = process.platform === "win32" ? ["--require", fileURLToPath(new URL("../app/unzip.cjs", import.meta.url))] : [];
    const { status } = spawnSync(node, [...unzip, join(half, "install.js")], { env, stdio: ["ignore", 2, 2] });
    if (status !== 0 || !program(half)) return;
    for (let tries = 0; !program(own); tries++) {
      // It was in its place, and something has taken the program away at once.
      if (!program(half)) return;
      try {
        // One that has lost its program goes: a virus scanner takes it away and leaves the rest.
        rmSync(own, { recursive: true, force: true });
        renameSync(half, own);
      } catch (error) {
        // Another call was quicker, and its copy counts.
        if (program(own)) return;
        if (tries === 50) throw new Plain(`Electron could not be put into ${own}: ${(error as Error).message}\n${IN_PAGE}`);
        // On Windows a scanner may still read what has just been unpacked.
        pause(100);
      }
    }
  } finally {
    try {
      rmSync(turn, { recursive: true, force: true });
      rmSync(half, { recursive: true, force: true, maxRetries: 5 });
    } catch {}
  }
}

/** Why no hand can lie on this screen, as far as one sees without starting anything. */
export function nowhere(env = process.env, system: string = process.platform): string | undefined {
  // Windows shows these windows, but every click lands on the hand.
  if (env.WSL_DISTRO_NAME || env.WSL_INTEROP) return "a window of WSL does not let clicks through";
  if (system === "win32" && env.SESSIONNAME?.startsWith("RDP-")) return "Remote Desktop shows see-through windows as black boxes";
  if (system !== "linux" || env.DISPLAY) return system === process.platform ? missing() : undefined;
  return env.WAYLAND_DISPLAY ? "this Wayland desktop has no XWayland, without which no program knows where the windows are" : "there is no display here, as over ssh";
}

/** The hands leave this file when they had to give up, with the reason. For some minutes no agent tries them again. */
export const givenUp = () => join(dirname(logPath()), "given-up");
const FORGOTTEN = 10 * 60_000;
/** The last fault of the hands' own program. */
const failed = () => join(dirname(logPath()), "failed");

function flags(): string[] {
  if (process.platform !== "linux") return [];
  return [
    // Wayland tells no program where other windows are, nor lets it lie between them. Through XWayland it can do both.
    ...(process.env.DISPLAY ? ["--ozone-platform=x11"] : []),
    // Chromium's sandbox needs a root-owned helper that npm cannot install. Only our own pages run in here.
    "--no-sandbox",
  ];
}

/** Why the program ended, when that was no accident: in its own words (give-up.ts), or in Chromium's, which ends it
 *  without asking when no graphics process will stay. */
export function reason(before: number): string | undefined {
  const log = readFileSync(logPath()).subarray(logSize() < before ? 0 : before).toString();
  const said = /^paperhands: (.*)$/m.exec(log)?.[1];
  return said ?? (log.includes("GPU process isn't usable") ? `The hands cannot lie on this screen: ${NO_GRAPHICS}.` : undefined);
}
export const NO_GRAPHICS = "the process of the graphics card ends again and again";

/** Several may write there at once, so it only grows; at a megabyte it begins again. */
const LONG = 1 << 20;
export const logSize = () => statSync(logPath(), { throwIfNoEntry: false })?.size ?? 0;

/** Runs the program. With `alone` it goes on after we have ended, and ends by itself when no agent is left. Throws where
 *  no hand can lie on the screen; then it belongs into the page. */
export function launch(args: string[], alone = false, folder = fileURLToPath(new URL("../app", import.meta.url))): ChildProcess {
  // Electron would say so in a box over everything.
  if (!existsSync(join(folder, "main.js"))) throw new Plain(`The program that draws the hands is not in ${folder}.`);
  const why = nowhere();
  if (why && !args.includes("--page")) throw new Plain(`The hands cannot lie on this screen: ${why}.`);
  const past = alone && statSync(givenUp(), { throwIfNoEntry: false });
  if (past && Date.now() - past.mtimeMs < FORGOTTEN) throw new Plain(`The hands cannot lie on this screen: ${readFileSync(givenUp(), "utf8")}.`);
  const binary = electron();
  mkdirSync(dirname(logPath()), { recursive: true, mode: 0o700 });
  // Editors that are made with Electron leave these to the programs in their terminals.
  const { ELECTRON_RUN_AS_NODE: _, NODE_OPTIONS: __, ...env } = process.env;
  const log = openSync(logPath(), logSize() > LONG ? "w" : "a", 0o600);
  const before = logSize();
  if (alone) letGo();
  // Not the folder in which somebody happened to call: Windows lets nobody rename or delete it as long as we run.
  const cwd = dirname(logPath());
  const refused = (error: unknown) => `The hands cannot lie on this screen: the system did not let their program start (${(error as Error).message}).`;
  let child: ChildProcess;
  try {
    child = spawn(binary, [...flags(), folder, ...args], { detached: alone, env, cwd, stdio: ["ignore", log, log] });
  } catch (error) {
    // Smart App Control of Windows 11: Node knows no name for this refusal and throws.
    throw new Plain(refused(error));
  } finally {
    closeSync(log);
  }
  // Others come as an event. Whoever waits for the end hears of it, and finds the reason in the log.
  child.once("error", (error) => {
    appendFileSync(logPath(), `paperhands: ${refused(error)}\n`);
    child.emit("exit", 1, null);
  });
  if (alone)
    child
      .once("exit", (code) => {
        const why = reason(before);
        if (why?.includes(NO_GRAPHICS)) return writeFileSync(givenUp(), NO_GRAPHICS, { mode: 0o600 });
        if (code !== 1 || !why?.startsWith("The program")) return;
        // A fault of its own. Once it may start again; one that comes at every start must not come with every act.
        const last = statSync(failed(), { throwIfNoEntry: false })?.mtimeMs ?? 0;
        writeFileSync(Date.now() - last < FORGOTTEN ? givenUp() : failed(), `their program has failed twice within ten minutes. ${why}`, { mode: 0o600 });
      })
      .unref();
  return child;
}
