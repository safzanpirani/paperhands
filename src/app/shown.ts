// Agents at work in apps: machand on a Mac tells whoever listens what it is about to do, one connection for each
// request ("Showing the acts" in mac/README.md), and winhand may do the same. Here every agent gets its hand for that.
import type { Socket } from "node:net";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Act, Target } from "../protocol.ts";
import { Hand } from "./client.ts";

/** What comes over the line. */
interface Told {
  agent?: number;
  act?: string;
  window?: number;
  x?: number;
  y?: number;
  width?: number;
  /** so long the sender waits for the hand */
  ms?: number;
}

/** Where machand looks for us. */
export const SHOW = process.env.PAPERHANDS_SHOW || join(homedir(), "Library/Application Support/MacHand/show.sock");

/** The way of a hand in milliseconds: the first one, the shortest and the longest after it. PAPERHANDS_PACE=slow is easier
 *  to follow. */
const [FIRST, SHORT, LONG] = process.env.PAPERHANDS_PACE === "slow" ? [420, 260, 400] : [200, 75, 150];
/** One point further takes so much longer. */
const FURTHER = 0.2;
/** The answer has to be there before the sender stops waiting. */
const MARGIN = 40;
/** An agent thinks between two requests. Its hand stays its own for so long. */
const REST = 60_000;

/** What stands between an agent and its request. */
const BETWEEN = /^(machand|winhand|hands|(ba|z|da|fi)?sh|node|bun|npx?|npm exec.*|env|timeout|xargs|sudo|python[\d.]*)$/i;
/** What stands above it. */
const ABOVE = /^(launchd|login|tmux.*|screen|sshd.*|Terminal|iTerm2?|Ghostty|kitty|alacritty|WezTerm.*|Warp|explorer\.exe|systemd)$/i;
/** The program of Claude Code can be a file that is called after its version, as 2.1.354. */
const NAMES: [RegExp, string][] = [[/^(claude|\d+\.\d+\.\d+$)/i, "Claude"], [/^codex/i, "Codex"], [/^cursor/i, "Cursor"], [/^gemini/i, "Gemini"], [/^omp/i, "omp"], [/^opencode/i, "OpenCode"]];

/** One that runs: its parent, and what it is called. */
export interface Program {
  pid: number;
  parent: number;
  name: string;
}

/** Who asks: a request often comes from a short-lived helper, and the agent is further up. */
export function agentOf(pid: number, look: (pid: number) => Program | undefined): { pid: number; name?: string } {
  let own = pid;
  for (let at = look(pid), steps = 0; at && steps < 12; at = look(at.parent), steps++) {
    if (at.pid <= 1 || ABOVE.test(at.name)) break;
    own = at.pid;
    if (!BETWEEN.test(at.name)) return { pid: own, name: NAMES.find(([is]) => is.test(at.name))?.[1] };
  }
  return { pid: own };
}

/** What the hand does for it. Nobody tells how much is typed or scrolled. */
export function gesture({ act, x, y, width, window, ms }: Told, last?: { x: number; y: number }): Act | undefined {
  if (typeof x !== "number" || typeof y !== "number" || typeof ms !== "number") return;
  const target: Target | undefined = window ? { id: window } : undefined;
  const needs = last ? Math.min(LONG, SHORT + Math.hypot(x - last.x, y - last.y) * FURTHER) : FIRST;
  const way = { x, y, width: Math.max(2, width ?? 0), ms: Math.round(Math.max(0, Math.min(needs, ms - MARGIN))), window: target };
  switch (act) {
    case "press": return { act, ...way };
    case "toggle": return { act, ...way };
    case "type": return { act, amount: 8, ...way };
    case "scroll_up": return { act: "scroll", amount: 90, ...way };
    case "scroll_down": return { act: "scroll", amount: -90, ...way };
  }
}

interface Worker {
  hand: Promise<Hand>;
  /** where it went last */
  last?: { x: number; y: number };
  /** requests that are open now */
  open: number;
  rest?: NodeJS.Timeout;
}

/** Hears of acts and lets the hands do them. Whatever goes wrong, the line closes and the agent goes on alone. */
export class Shown {
  readonly #workers = new Map<string, Worker>();

  constructor(private readonly look: (pid: number) => Program | undefined) {}

  readonly serve = (line: Socket) => {
    let text = "";
    let own: { key: string; worker: Worker } | undefined;
    // One after the other, in the order in which they come.
    let turn: Promise<unknown> = Promise.resolve();
    line.setEncoding("utf8").on("error", () => {});
    line.on("data", (piece: string) => {
      text += piece;
      if (text.length > 1 << 16) return line.destroy();
      const lines = text.split("\n");
      text = lines.pop()!;
      for (const one of lines) {
        let told: Told;
        try {
          told = JSON.parse(one) as Told;
          if (typeof told.agent === "number") own ??= this.#join(told.agent);
        } catch {
          return line.destroy();
        }
        if (own && told.act) {
          const { worker } = own;
          turn = turn.then(async () => {
            const act = gesture(told, worker.last);
            if (act) {
              worker.last = { x: act.x, y: act.y };
              await (await worker.hand).go(act);
            }
            if (line.writable) line.write("\n");
          }).catch(() => line.destroy());
        }
      }
    });
    line.once("close", () => own && this.#leave(own.key, own.worker));
  };

  /** Counts the request in at once: the next one of the same agent may come before this one has its hand. */
  #join(pid: number) {
    const { pid: agent, name } = agentOf(pid, this.look);
    // Two requests of one agent at the same time get a hand each, or every act would call away the hand of the other.
    let key = `app ${agent}`;
    while ((this.#workers.get(key)?.open ?? 0) > 0) key += "+";
    const hello = { agent: key, name };
    const there = this.#workers.get(key);
    const worker: Worker = there ?? { hand: Hand.open(hello), open: 0 };
    if (!there) this.#workers.set(key, worker);
    // Hands that were closed meanwhile do not come back by themselves.
    else worker.hand = worker.hand.then((hand) => (hand.off ? ((worker.last = undefined), Hand.open(hello)) : hand));
    clearTimeout(worker.rest);
    worker.open++;
    return { key, worker };
  }

  #leave(key: string, worker: Worker) {
    if (--worker.open) return;
    worker.rest = setTimeout(() => {
      this.#workers.delete(key);
      void worker.hand.then((hand) => hand.end());
    }, REST);
    worker.rest.unref();
  }
}
