// Where the hand is drawn while the app comes late, stops, or cannot run.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer, type Server, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AnyHand, type Hand, type Move, ScreenHand } from "../hand.ts";
import type { Sight } from "../place.ts";
import { socketIn } from "./agent.ts";

const sight = {
  target: "tab",
  corner: { x: 0, y: 0 },
  zoom: 1,
  window: {},
  hidden: false,
} as Sight;
const move: Move = { act: "press", at: { x: 1, y: 1 }, ms: 1 };

let dir: string;
let drawnIn: string[];
let stop: () => Promise<void>;
let was: string | undefined;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "paperhands-"));
  was = process.env.PAPERHANDS_SOCKET;
  process.env.PAPERHANDS_SOCKET = socketIn(dir);
  drawnIn = [];
  stop = async () => {};
});
afterEach(async () => {
  await stop();
  if (was === undefined) delete process.env.PAPERHANDS_SOCKET;
  else process.env.PAPERHANDS_SOCKET = was;
  await rm(dir, { recursive: true, force: true });
});

/** The app: it answers every act at once. */
async function app(): Promise<boolean> {
  const lines = new Set<Socket>();
  const server: Server = createServer((line) => {
    lines.add(line);
    line.on("error", () => {}).on("data", (bytes) => {
      for (const text of String(bytes).split("\n"))
        if (text.includes('"act"')) {
          drawnIn.push("screen");
          line.write("\n");
        }
    });
  });
  await new Promise<void>((ready) => server.listen(socketIn(dir), ready));
  stop = async () => {
    for (const line of lines) line.destroy();
    await new Promise<void>((done) => server.close(() => done()));
    stop = async () => {};
  };
  return true;
}
const glass = (): Hand => ({
  outside: false,
  go: async () => drawnIn.push("page") > 0,
  follow() {},
  lift() {},
  end() {},
});

test("it goes over to the screen as soon as the app is there", async () => {
  const hand = new AnyHand(new ScreenHand({ agent: "a" }), glass, app, false);
  expect(await hand.go(sight, move)).toBe(true);
  await app();
  // Under Windows Bun takes a moment to say that nobody was there before.
  await Bun.sleep(100);
  expect(await hand.go(sight, move)).toBe(true);
  expect(drawnIn).toEqual(["page", "screen"]);
  expect(hand.outside).toBe(true);
  hand.end();
});

test("an app that has stopped is started again, and nobody waits for it", async () => {
  await app();
  let starts = 0;
  const again = () => (starts++, app());
  const hand = new AnyHand(new ScreenHand({ agent: "a" }), glass, again, true);
  expect(await hand.go(sight, move)).toBe(true);
  await stop();
  await Bun.sleep(20);
  expect(await hand.go(sight, move)).toBe(false);
  await Bun.sleep(50);
  expect(await hand.go(sight, move)).toBe(true);
  expect(starts).toBe(1);
  expect(drawnIn).toEqual(["screen", "screen"]);
  hand.end();
});

test("where the app cannot run, the page has room for the hand", async () => {
  const never = () => Promise.reject(new Error("no display"));
  const hand = new AnyHand(new ScreenHand({ agent: "a" }), glass, never, true);
  await hand.go(sight, move);
  expect(await hand.go(sight, move)).toBe(true);
  expect(new Set(drawnIn)).toEqual(new Set(["page"]));
  hand.end();
});

test("a window that no hand can lie on gets it inside the page, until the hands take that back", async () => {
  let refuses = true;
  let line: Socket | undefined;
  const server = createServer((socket) => {
    line = socket;
    socket.on("error", () => {}).on("data", (bytes) => {
      for (const text of String(bytes).split("\n"))
        if (text.includes('"act"')) {
          drawnIn.push(refuses ? "refused" : "screen");
          // In two pieces, as a socket may bring it.
          if (refuses) socket.write('{"page":"it runs as ad'), setTimeout(() => socket.write('ministrator"}\n'), 5);
          else socket.write("\n");
        }
    });
  });
  await new Promise<void>((ready) => server.listen(socketIn(dir), ready));
  stop = async () => {
    line?.destroy();
    server.close();
  };
  const told: string[] = [];
  const hand = new AnyHand(new ScreenHand({ agent: "a" }), glass, app, true, (why) => void told.push(why ?? "back"));
  expect(await hand.go(sight, move)).toBe(true);
  expect(await hand.go(sight, move)).toBe(true);
  // The act that was refused is drawn as well, and the next one does not ask again.
  expect(drawnIn).toEqual(["refused", "page", "page"]);
  expect(told).toEqual(["it runs as administrator"]);
  expect([hand.outside, hand.why]).toEqual([false, "it runs as administrator"]);

  // Ten minutes later it asks once more.
  const now = performance.now;
  performance.now = () => now.call(performance) + 11 * 60_000;
  await hand.go(sight, move);
  performance.now = now;
  expect(drawnIn.splice(0)).toEqual(["refused", "page", "page", "refused", "page"]);

  refuses = false;
  line!.write("\n");
  await Bun.sleep(20);
  expect(await hand.go(sight, move)).toBe(true);
  expect(drawnIn).toEqual(["screen"]);
  expect([hand.outside, hand.why]).toEqual([true, undefined]);
  expect(told.at(-1)).toBe("back");
  hand.end();
});
