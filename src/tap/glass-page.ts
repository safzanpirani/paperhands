// Runs inside a page, in a world of its own: the hand of `web/main.ts` on a sheet of glass over everything.
// The page cannot reach it, clicks go through it, and it has no text and no role.
import { ear, sheet } from "./glass-host.ts";
import "the-drawing";

delete (document as Partial<Document>).body;
const { paperGo, paperLift, paperFollow } = globalThis as unknown as {
  paperGo(next: object): void;
  paperLift(): void;
  paperFollow(x: number, y: number): void;
};

/** while somebody takes a picture of the page */
let veiled = false;

/** Puts the glass above everything, also above dialogs that the page has opened since. */
function cover() {
  if (!sheet.isConnected) {
    // Whoever had it before may have left it hidden.
    sheet.style.opacity = veiled ? "0" : "1";
    document.documentElement.append(sheet);
  } else if (sheet.matches(":popover-open")) sheet.hidePopover();
  sheet.popover = "manual";
  sheet.showPopover();
}

let seq = 0;
const glass = {
  /** Comes back when the hand has arrived, or when it has something else to do. */
  go(step: { act: string; colour: string; width?: number; amount?: number; veiled?: boolean }) {
    veiled = step.veiled ?? false;
    if (step.act !== "bye") cover();
    else if (!sheet.isConnected) return Promise.resolve();
    ear.arrived?.(seq);
    const { promise, resolve } = Promise.withResolvers<void>();
    const own = ++seq;
    ear.arrived = (arrived) => arrived === own && resolve();
    paperGo({ ...step, seq, w: step.width ?? 0, amount: step.amount ?? 0 });
    return promise;
  },
  lift: paperLift,
  follow: paperFollow,
  show(on: boolean) {
    veiled = !on;
    sheet.style.opacity = on ? "1" : "0";
  },
};
export type Glass = typeof glass;
Object.assign(globalThis, { glass });
