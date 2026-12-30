// What an agent's side says to the program that draws the hands: one line of JSON each, over a local socket.
// The answer to an act is one newline, sent when the hand has arrived; then the sender lets the real input happen.
import { readFileSync } from "node:fs";
import { connect, Socket } from "node:net";
import { homedir } from "node:os";
import { join } from "node:path";

/** The first line. One connection is one agent with one hand. */
export interface Hello {
  agent: string;
  /** blue, coral, yellow, green, kraft or white; the next free one when missing */
  colour?: string;
  /** what the sticker on the sleeve says */
  name?: string;
}

/** The window an act belongs to. The hand lies right above it, and behind whatever covers it. */
export interface Target {
  /** the number the system has for it; then nothing else is needed */
  id?: number;
  pid?: number;
  title?: string;
  /** its outer frame: x, y, width, height */
  rect?: [number, number, number, number];
}

/** Go there and do this. */
export interface Act {
  act: "press" | "toggle" | "hover" | "type" | "scroll" | "grab" | "bye";
  /** where, in screen points: what a page sees as screenX and screenY */
  x: number;
  y: number;
  /** how long the way there takes, in milliseconds */
  ms: number;
  /** of the control; typing wanders along it */
  width?: number;
  /** letters to type, or pixels to scroll up (positive) */
  amount?: number;
  /** the finger stays down until `lift` */
  hold?: boolean;
  /** pixels to scroll to the side */
  across?: number;
  /** milliseconds of one push of a scroll */
  push?: number;
  /** milliseconds for one letter, and its width in points */
  beat?: number;
  letter?: number;
  /** what the hand leaves with, for `bye` */
  sign?: "wave" | "thumb" | "peace" | "ok" | "fist";
  /** where the arm comes from; the nearest side when missing */
  side?: "left" | "right" | "bottom" | "top";
  /** comes down with the fist so that paper flies, from 0 to 1 */
  smash?: number;
  window?: Target;
}

/** What the hand holds is here now. */
export interface Follow {
  follow: [number, number];
}

/** The page has answered: the finger comes up. */
export interface Lift {
  lift: true;
}

/** Asks how things are. The answer is one line, a `State`. Needs no first line. */
export interface Ask {
  ask: "state";
}

/** Whether the hands stay when no agent is left. Needs no first line and has no answer. */
export interface Stay {
  stay: boolean;
}

export interface State {
  version: string;
  pid: number;
  /** the hands can tell windows apart and lie between them; otherwise they lie above everything */
  between: boolean;
  /** they stay when no agent is left */
  stay: boolean;
  /** whether agents in Mac apps get a hand, or why they do not; missing as long as nobody asked or it is not clear yet */
  apps?: true | string;
  /** in points, as in `Act` */
  displays: { id: number; x: number; y: number; width: number; height: number; scale: number }[];
  hands: { agent: string; colour: string; visible: boolean; display: number; /** where it went last */ x: number; y: number; /** the window it lies on, or 0 */ window: number }[];
}

/** An answer to an act is an empty line, or this one: no hand can lie on that window, so draw it inside the page. */
export interface InPage {
  page: string;
}

export type Line = Hello | Act | Follow | Lift | Ask | Stay;

/** Longer than this, in milliseconds after the hand should be there, nobody waits for it. */
export const PATIENCE = 2000;

/** What the hands say about themselves, for whoever looks for a fault. */
export const logPath = () => join(homedir(), ".paperhands", "log");

/**
 * On Windows every user of the computer may open a pipe under any name, also one that we would have liked. So the hands
 * make up a name that nobody can guess, and write it here, where only their owner reads: the name in the first line,
 * the number of their program in the second. When that program does not run any more, the name says nothing: whoever
 * saw it before may have taken it since.
 */
export const pipeFile = () => join(homedir(), ".paperhands", "pipe");

/** The name in that file, while the program that wrote it runs and is ours. */
export function pipeName(file = pipeFile()): string | undefined {
  try {
    const [name = "", pid = ""] = readFileSync(file, "utf8").split(/\r?\n/);
    if (!name.startsWith("\\\\.\\pipe\\") || !/^[1-9]\d*$/.test(pid)) return;
    // Throws for a program that has ended, and for one of somebody else.
    process.kill(Number(pid), 0);
    return name;
  } catch {}
}

/** Where the hands listen. Only their owner may connect. Nothing on Windows while they do not run. */
export function socketPath(): string | undefined {
  if (process.env.PAPERHANDS_SOCKET) return process.env.PAPERHANDS_SOCKET;
  if (process.platform === "win32") return pipeName();
  const run = process.env.XDG_RUNTIME_DIR;
  return run ? join(run, "paperhands.sock") : join(homedir(), ".paperhands", "sock");
}

/** A line to the hands. Without them it ends with an error, like any line to nobody. */
export function dial(): Socket {
  const path = socketPath();
  return path ? connect(path) : new Socket().destroy(new Error("the hands do not run"));
}
