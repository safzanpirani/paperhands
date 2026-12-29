import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:net";
import { pipeName, socketPath } from "../protocol.ts";
import { listen } from "./socket.ts";

let dir: string;
beforeEach(() => void (dir = mkdtempSync(join(tmpdir(), "paperhands-"))));
afterEach(() => rmSync(dir, { recursive: true, force: true }));

test.skipIf(process.platform === "win32")("only a socket that nobody listens on makes room for ours", async () => {
  const file = join(dir, "notes.txt");
  writeFileSync(file, "mine");
  expect(listen(() => {}, file)).rejects.toThrow("not a socket");
  await Bun.sleep(50);
  expect(readFileSync(file, "utf8")).toBe("mine");

  // A program that ends without a word leaves its socket behind.
  const path = join(dir, "sock");
  const crash = `require("node:net").createServer().listen(${JSON.stringify(path)}, () => process.kill(process.pid, "SIGKILL"))`;
  await Bun.spawn(["node", "-e", crash]).exited;
  expect(existsSync(path)).toBe(true);
  const first = await listen(() => {}, path);
  expect(first).toBeTruthy();
  expect(lstatSync(path).mode & 0o777).toBe(0o600);
  expect(await listen(() => {}, path)).toBe(false);
  if (first) first.close();
});

test.skipIf(process.platform === "win32")("of several hands that start at the same moment one gets the place", async () => {
  const path = join(dir, "sock");
  const crash = `require("node:net").createServer().listen(${JSON.stringify(path)}, () => process.kill(process.pid, "SIGKILL"))`;
  await Bun.spawn(["node", "-e", crash]).exited;
  // Another one has ended in the middle of the same.
  mkdirSync(`${path}.turn`);
  utimesSync(`${path}.turn`, 0, 0);
  const all = await Promise.all([0, 1, 2, 3].map(() => listen((line) => line.end(), path)));
  expect(all.filter(Boolean)).toHaveLength(1);
  expect(existsSync(`${path}.turn`)).toBe(false);
  for (const server of all) if (server) server.close();
});

test("a name in the pipe file counts only while the program that wrote it runs", async () => {
  const file = join(dir, "pipe");
  const name = "\\\\.\\pipe\\paperhands-somebody-0123";
  const says = (text: string) => (writeFileSync(file, text), pipeName(file));
  expect(pipeName(file)).toBeUndefined();
  expect(says(`${name}\n${process.pid}\n`)).toBe(name);
  const ended = Bun.spawn(["node", "-e", ""]);
  await ended.exited;
  expect(says(`${name}\n${ended.pid}\n`)).toBeUndefined();
  // Without a number, or with one that means a group of programs, nobody answers for the name.
  for (const text of ["", `${name}\n`, `${name}\n0\n`, `${name}\n-1\n`, `C:\\elsewhere\n${process.pid}\n`]) expect(says(text)).toBeUndefined();
});

test.if(process.platform === "win32")("hands on Windows make up a name, and one at a time", async () => {
  const { USERPROFILE: home, PAPERHANDS_SOCKET: given } = process.env;
  process.env.USERPROFILE = dir;
  delete process.env.PAPERHANDS_SOCKET;
  try {
    const file = join(dir, ".paperhands", "pipe");
    mkdirSync(join(dir, ".paperhands"));
    // Hands that have crashed left an old name, and somebody has taken it.
    const old = `\\\\.\\pipe\\paperhands-old-${process.pid}`;
    const thief = createServer((line) => line.end()).listen(old);
    writeFileSync(file, `${old}\n4294967292\n`);
    expect(socketPath()).toBeUndefined();
    const all = await Promise.all([0, 1, 2, 3].map(() => listen((line) => line.end(), "")));
    const [door, ...more] = all.filter((one) => one !== false);
    expect(more).toEqual([]);
    expect(door!.path).toMatch(/^\\\\\.\\pipe\\paperhands-.+-[0-9a-f]{32}$/);
    expect(socketPath()).toBe(door!.path);
    // Whoever names a pipe that is taken gets no second one under this name.
    expect(await listen(() => {}, old)).toBe(false);
    door!.close();
    expect(existsSync(file)).toBe(false);
    const next = await listen(() => {}, "");
    expect(next && next.path).not.toBe(door!.path);
    if (next) next.close();
    thief.close();
  } finally {
    process.env.USERPROFILE = home;
    if (given) process.env.PAPERHANDS_SOCKET = given;
  }
});
