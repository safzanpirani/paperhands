// The computer tool for one agent session: takes turns on each machine, shrinks pictures, and puts
// away what the session opened, also when it was killed.

import { mkdir, readdir, rename, rm } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { STATE } from "./client.ts";
import { Computer, computerSchema, type ComputerRequest, type Hand } from "./computer.ts";
import type { Owned } from "./computer-own.ts";
import type { Hosts } from "./machines.ts";

/** Longest side of a picture an agent gets. */
const PICTURE = 1280;

/** One computer. `autoPicture`: a window that says little about itself is answered with a picture. */
export interface Machine extends Hand { name: string; autoPicture: boolean }
/** Finds the machine a request names, or says why there is none. It sends nothing yet. */
export type Connect = (named: string | undefined, picture: boolean) => Promise<Machine>;

export interface Shown { text: string; failed: boolean; jpeg?: Uint8Array }

/** A single step that a model wrote beside `app` instead of into `actions`. */
function steps(params: object): object {
  if (!("do" in params) || "actions" in params) return params;
  const { host, app, find, picture, ...step } = params as Record<string, unknown>;
  return { host, app, find, picture, actions: [step] };
}

// ── what a session leaves behind ────────────────────────────────────────────────────────────

/** Where sessions write down what they have open: `<process>-<any>.json`, one file each. */
const RECORDS = join(STATE, "open");
/** After how long without a call an answer reminds of what is open. Nothing is closed while the session lives. */
const REMIND_MS = 10 * 60_000;
type Record_ = Record<string, Owned>;

const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === "EPERM"; } };

/** Puts away what a session that is gone had open. The file takes this process's number first, so that only one does it. */
export async function tidyRecord(file: string, connect: Connect): Promise<string[]> {
  const pid = Number(/^(\d+)-\w+\.json$/.exec(basename(file))?.[1]);
  if (!pid || alive(pid)) return [];
  const mine = join(dirname(file), basename(file).replace(/^\d+/, String(process.pid)));
  try { await rename(file, mine); } catch { return []; }
  const said: string[] = [], left: Record_ = {};
  for (const [name, owned] of Object.entries((await Bun.file(mine).json()) as Record_)) {
    let machine: Machine;
    // A session that was not told of this machine leaves it to one that was.
    try { machine = await connect(name, false); } catch { left[name] = owned; continue; }
    try {
      const computer = new Computer(machine);
      computer.owned = owned;
      said.push(await computer.tidy());
    } catch (e) { said.push(`${name}: ${(e as Error).message}`); }
  }
  if (Object.keys(left).length) {
    await Bun.write(mine, JSON.stringify(left));
    await rename(mine, file);
  } else await rm(mine, { force: true });
  return said;
}

/** Sessions that were killed before they could put anything away. */
async function tidyDead(dir: string, connect: Connect): Promise<void> {
  for (const file of await readdir(dir).catch(() => [])) {
    const pid = Number(/^(\d+)-\w+\.json$/.exec(file)?.[1]);
    if (pid && !alive(pid)) await tidyRecord(join(dir, file), connect);
  }
}

/** How to put away what the file named after these words still holds. `runtime`: a Bun or a Node. */
export function tidyCommand({ mac = [], windows = [] }: Hosts, runtime = Bun.which("bun") ?? Bun.which("node")): string[] | undefined {
  return runtime ? [runtime, join(import.meta.dir, "../bin/hands.mjs"), ...mac.flatMap((m) => ["--mac", m]), ...windows.flatMap((w) => ["--windows", w]), "__tidy"] : undefined;
}

/** A small shell that waits for this process to end and then has `tidy` put away what the file still names.
 *  Windows has no such shell; there the next session does it. */
function watch(file: string, tidy: string[] | undefined): void {
  if (!tidy || process.platform === "win32") return;
  Bun.spawn(["sh", "-c", `while kill -0 "$1" 2>/dev/null && [ -e "$2" ]; do sleep 2; done; f=$2; shift 2; [ -e "$f" ] && exec "$@" "$f"`, "sh", String(process.pid), file, ...tidy],
    { stdin: "ignore", stdout: "ignore", stderr: "ignore", detached: true }).unref();
}

export interface ComputerService {
  (req: ComputerRequest & { host?: string }): Promise<Shown>;
  /** The session is over: what it opened is put away. */
  end(): Promise<void>;
}

/** Runs computer requests on the machines `connect` finds. It remembers each machine's windows
 *  between calls. `tidy`: the command that is given the file of a session that was killed. */
export function computerService(connect: Connect, { dir = RECORDS, remindMs = REMIND_MS, tidy }: { dir?: string; remindMs?: number; tidy?: string[] } = {}): ComputerService {
  const computers = new Map<string, Computer>();
  // What a step kept on one machine can be used on another.
  const values = new Map<string, string>();
  // The recovery file and kept values are shared by all hosts in a session.
  let turn = Promise.resolve();
  const file = join(dir, `${process.pid}-${crypto.randomUUID().slice(0, 8)}.json`);
  let written = "", watched = false, dead: Promise<void> | undefined, last = Date.now();

  const record = async () => {
    const theirs = [...computers].filter(([, c]) => open(c));
    const now = theirs.length ? JSON.stringify(Object.fromEntries(theirs.map(([name, c]) => [name, c.owned]))) : "";
    if (now === written) return;
    if (!now) { await rm(file, { force: true }); written = ""; watched = false; return; }
    await mkdir(dir, { recursive: true, mode: 0o700 });
    await Bun.write(`${file}.new`, now);
    await rename(`${file}.new`, file);
    written = now;
    if (!watched) watch(file, tidy);
    watched = true;
  };
  const queue = <T>(job: () => Promise<T>): Promise<T> => {
    const result = turn.then(job);
    turn = result.then(() => undefined, () => undefined);
    return result;
  };
  const open = (c: Computer) => c.owned.windows.length + c.owned.tabs.length + c.owned.apps.length > 0;

  const run = async (params: ComputerRequest & { host?: string }): Promise<Shown> => {
    return queue(async () => {
      const silent = Date.now() - last;
      try {
        const { host: named, ...request } = computerSchema.parse(steps(params));
        const host = await connect(named, !!request.picture);
        await (dead ??= tidyDead(dir, connect).catch(() => undefined));
        let computer = computers.get(host.name);
        if (!computer) computers.set(host.name, (computer = new Computer(host, values)));
        const { text: said, failed, image, picture } = await computer.run(request, host.autoPicture);
        await record();
        const text = silent >= remindMs && open(computer) ? `${said} It has been open for ${Math.round(silent / 60_000)} minutes without a call. Is it still needed? {"do":"close","text":"all"} closes it.` : said;
        if (!image) return { text, failed };
        const jpeg = await new Bun.Image(image).resize(PICTURE, PICTURE, { fit: "inside", withoutEnlargement: true }).jpeg({ quality: 82 }).bytes();
        const { width, height } = await new Bun.Image(jpeg).metadata();
        if (picture) computer.shown(picture.hwnd, picture.frame, width, height);
        return { text, failed, jpeg };
      } catch (error) {
        return { text: error instanceof Error ? error.message : String(error), failed: true };
      } finally { last = Date.now(); }
    });
  };
  return Object.assign(run, { end: () => queue(async () => {
    for (const computer of computers.values()) if (open(computer)) await computer.tidy().catch(() => undefined);
    await record();
  }) });
}
