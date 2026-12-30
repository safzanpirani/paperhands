import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { connect, createServer, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { agentOf, gesture, Shown } from "./shown.ts";

const all = new Map([
  [1, { pid: 1, parent: 0, name: "launchd" }],
  [300, { pid: 300, parent: 1, name: "ghostty" }],
  [310, { pid: 310, parent: 300, name: "zsh" }],
  [400, { pid: 400, parent: 310, name: "claude" }],
  [410, { pid: 410, parent: 400, name: "node" }],
  [420, { pid: 420, parent: 410, name: "bun" }],
  [430, { pid: 430, parent: 420, name: "machand" }],
  [500, { pid: 500, parent: 310, name: "python3.13" }],
  [510, { pid: 510, parent: 500, name: "machand" }],
]);
const look = (pid: number) => all.get(pid);

test("the agent is the first program above the helpers", () => {
  expect(agentOf(430, look)).toEqual({ pid: 400, name: "Claude" });
});

test("a script of one's own is the agent, not the terminal it runs in", () => {
  expect(agentOf(510, look).pid).toBe(310);
  expect(agentOf(99, look)).toEqual({ pid: 99 });
  expect(agentOf(7, () => ({ pid: 7, parent: 1, name: "2.1.354" })).name).toBe("Claude");
});

test("the hand is there before the sender stops waiting, and quicker after the first act", () => {
  const told = { act: "press", x: 10, y: 20, width: 40, window: 812, ms: 500 };
  expect(gesture(told)).toEqual({ act: "press", x: 10, y: 20, width: 40, ms: 200, window: { id: 812 } });
  expect(gesture(told, { x: 10, y: 70 })!.ms).toBe(85);
  expect(gesture(told, { x: 900, y: 700 })!.ms).toBe(150);
  expect(gesture({ ...told, ms: 60 }, { x: 10, y: 20 })!.ms).toBe(20);
  expect(gesture({ ...told, act: "explode" })).toBeUndefined();
});

test.skipIf(process.platform === "win32")("two requests of one agent at once get a hand each, also after the hands have ended", async () => {
  const dir = mkdtempSync(join(tmpdir(), "shown-"));
  const was = process.env.PAPERHANDS_SOCKET;
  process.env.PAPERHANDS_SOCKET = join(dir, "sock");
  let agents: string[] = [];
  const lines = new Set<Socket>();
  const hands = createServer((line) => {
    lines.add(line);
    line.setEncoding("utf8").on("data", (piece: string) => {
      for (const said of piece.trim().split("\n").map((one) => JSON.parse(one))) said.agent ? agents.push(said.agent) : line.write("\n");
    });
  }).listen(process.env.PAPERHANDS_SOCKET);
  const door = createServer(new Shown((pid) => ({ pid, parent: 1, name: "claude" })).serve).listen(join(dir, "show"));
  /** One request of machand: says who and what, and hangs up after the answer. */
  const request = () =>
    new Promise<boolean>((resolve) => {
      const line = connect(join(dir, "show"), () => line.write('{"agent":77}\n{"act":"press","window":1,"x":5,"y":5,"width":9,"ms":500}\n'));
      line.once("data", () => (resolve(true), line.end())).once("close", () => resolve(false));
    });
  try {
    expect(await request()).toBe(true);
    for (const _ of [1, 2]) {
      agents = [];
      for (const line of lines) line.destroy();
      await sleep(30);
      expect(await Promise.all([request(), request()])).toEqual([true, true]);
      expect(agents.toSorted()).toEqual(["app 77", "app 77+"]);
      await sleep(30);
    }
    // Something that is no request ends its own line and nothing else.
    const odd = connect(join(dir, "show"), () => odd.write("null\n"));
    await new Promise((gone) => odd.once("close", gone));
    expect(await request()).toBe(true);
  } finally {
    if (was === undefined) delete process.env.PAPERHANDS_SOCKET;
    else process.env.PAPERHANDS_SOCKET = was;
    for (const line of lines) line.destroy();
    hands.close();
    door.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
