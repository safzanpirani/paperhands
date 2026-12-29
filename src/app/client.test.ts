import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hand } from "./client.ts";

const dir = mkdtempSync(join(tmpdir(), "hands-"));
const windows = process.platform === "win32";
let path: string;
let tries = 0;
beforeEach(() => void (path = process.env.PAPERHANDS_SOCKET = windows ? `\\\\.\\pipe\\hands-${process.pid}-${++tries}` : join(dir, "sock")));
/** A pipe goes with its server. */
const forget = () => windows || rmSync(path, { force: true });
let server: Server | undefined;
let lines: Socket[] = [];
const press = { act: "press", x: 1, y: 2, ms: 0 } as const;

/** Hands that note what they hear and do with an act what `answer` says. */
function hands(answer: (line: Socket) => void) {
  const heard: object[] = [];
  server = createServer((line) => {
    lines.push(line);
    line.setEncoding("utf8").on("data", (text: string) => {
      for (const one of text.trim().split("\n")) {
        const said = JSON.parse(one);
        heard.push(said);
        if (said.act) answer(line);
      }
    });
  }).listen(path);
  return heard;
}

afterEach(() => {
  for (const line of lines) line.destroy();
  lines = [];
  server?.close();
  server = undefined;
  forget();
});

test("an act comes back when the hand has arrived, not before", async () => {
  let arrive: (() => void) | undefined;
  const heard = hands((line) => (arrive = () => line.write("\n")));
  const hand = await Hand.open({ agent: "a" });
  let there = false;
  const going = hand.go(press).then(() => (there = true));
  await Bun.sleep(60);
  expect(there).toBe(false);
  arrive!();
  await going;
  expect(heard).toEqual([{ agent: "a" }, press]);
});

test("nobody waits for hands that go away", async () => {
  hands((line) => line.destroy());
  const hand = await Hand.open({ agent: "a" });
  await hand.go(press);
  expect(hand.off).toBe("the hands stopped");
  await hand.go(press);
});

test("hands that say nothing are given up", async () => {
  hands(() => {});
  const hand = await Hand.open({ agent: "a" });
  await hand.go(press);
  expect(hand.off).toBe("the hand did not come in time");
}, 4000);

test("it starts the hands when nobody answers, and works without them when they cannot start", async () => {
  const hand = await Hand.open({ agent: "a" }, () => void hands((line) => line.write("\n")));
  expect(hand.off).toBeUndefined();
  server!.close();
  for (const line of lines) line.destroy();
  forget();
  const none = await Hand.open({ agent: "a" }, () => {
    throw new Error("no display");
  });
  expect(none.off).toBe("no display");
  await none.go(press);
});
