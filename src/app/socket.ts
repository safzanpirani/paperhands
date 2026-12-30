// The place where the hands listen.
import { randomBytes } from "node:crypto";
import { chmodSync, lstatSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { connect, createServer, type Server, type Socket } from "node:net";
import { userInfo } from "node:os";
import { dirname } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { pipeFile, pipeName, socketPath } from "../protocol.ts";

export interface Door {
  path: string;
  close(): void;
}

/** Opens the socket; false when other hands listen there already. */
export async function listen(hear: (line: Socket) => void, given = process.env.PAPERHANDS_SOCKET): Promise<Door | false> {
  const windows = process.platform === "win32";
  // Whoever names a pipe himself answers for the name.
  if (windows && given) return open(given, hear);
  const place = given || (windows ? pipeFile() : socketPath()!);
  mkdirSync(dirname(place), { recursive: true, mode: 0o700 });
  // Two that start at the same moment would take each other's socket for one that was left behind.
  const turn = `${place}.turn`;
  for (;;) {
    try {
      mkdirSync(turn);
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      // Its owner needs a second at most. One that is older has ended in the middle.
      if (Date.now() - (statSync(turn, { throwIfNoEntry: false })?.mtimeMs ?? Date.now()) > 5000) rmSync(turn, { recursive: true, force: true });
      else await sleep(50);
    }
  }
  try {
    return await (windows ? hide(place, hear) : open(place, hear));
  } finally {
    rmSync(turn, { recursive: true, force: true });
  }
}

/** A pipe under a name that nobody can guess, and the file that tells it to its owner. */
export async function hide(file: string, hear: (line: Socket) => void): Promise<Door | false> {
  const there = pipeName(file);
  if (there && (await answers(there))) return false;
  const path = `\\\\.\\pipe\\paperhands-${userInfo().username}-${randomBytes(16).toString("hex")}`;
  const door = await open(path, hear);
  if (!door) throw new Error(`${path} is taken`);
  // Nobody reads half a name.
  writeFileSync(`${file}.new`, `${path}\n${process.pid}\n`, { mode: 0o600 });
  renameSync(`${file}.new`, file);
  const forget = () => {
    try {
      if (readFileSync(file, "utf8").startsWith(`${path}\n`)) unlinkSync(file);
    } catch {}
  };
  process.once("exit", forget);
  return { path, close: () => (forget(), door.close()) };
}

export async function open(path: string, hear: (line: Socket) => void, variable = "PAPERHANDS_SOCKET"): Promise<Door | false> {
  if (await answers(path)) return false;
  const pipe = process.platform === "win32";
  // Hands that have crashed leave their socket behind. Anything else at this place belongs to somebody.
  const old = pipe ? undefined : lstatSync(path, { throwIfNoEntry: false });
  if (old && !old.isSocket()) throw new Error(`${path} is there already and is not a socket. ${variable} must name a place for one.`);
  if (old) unlinkSync(path);
  const server: Server = createServer(hear);
  const { promise, resolve, reject } = Promise.withResolvers<void>();
  // From the first moment on only its owner may use it. On Windows others may at most open it to read, and hear nothing;
  // and Node opens a pipe only when it is the first under its name (FILE_FLAG_FIRST_PIPE_INSTANCE).
  const mask = process.umask(0o177);
  server.once("error", reject).listen(path, resolve);
  process.umask(mask);
  try {
    await promise;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EADDRINUSE") return false;
    throw error;
  }
  if (!pipe) chmodSync(path, 0o600);
  return { path, close: () => server.close() };
}

/** Somebody who takes long to answer is there all the same. */
function answers(path: string): Promise<boolean> {
  const { promise, resolve } = Promise.withResolvers<boolean>();
  const line = connect(path, () => resolve(true));
  line.once("error", () => resolve(false));
  const timer = setTimeout(() => resolve(true), 500);
  return promise.finally(() => {
    clearTimeout(timer);
    line.destroy();
  });
}
