// Which hand belongs to whom, and what agents say to theirs.
import type { Socket } from "node:net";
import { app, screen } from "electron";
import type { Act, Hello, InPage, Line, State } from "../protocol.ts";
import { Overlay } from "./overlay.ts";
import type { System } from "./windows.ts";

const COLOURS = ["blue", "coral", "yellow", "green", "kraft"];
/** How many hands there can be. More agents than that work without one. */
const ROOM = 8;
const ACTS = new Set(["press", "toggle", "hover", "type", "scroll", "grab", "bye"]);
/** Nothing we are told is longer than this. */
const LONG = 1 << 16;
/** The hand of an agent that comes back soon has the same colour. */
const KEPT = 50;

export class Hands {
  /** what program.ts knows; see `State` */
  staying = false;
  apps?: true | string;
  readonly #hands = new Map<string, Overlay>();
  /** the colour each agent had last, the latest at the end */
  readonly #had = new Map<string, string>();
  /** those whose agent has gone and who still take their leave */
  readonly #leaving = new Map<string, NodeJS.Timeout>();
  /** folded and waiting, so that the first act does not have to wait for it */
  #spare?: Overlay;

  constructor(
    readonly system: System | undefined,
    /** called with the number of agents whenever one comes or goes */
    private readonly changed: (agents: number) => void = () => {},
    private readonly stay: (on: boolean) => void = () => {},
  ) {
    this.#spare = new Overlay(COLOURS[0]!, system);
  }

  /** The graphics card has lost all pictures: every hand gets a new window. */
  renew() {
    for (const [who, hand] of this.#hands) {
      hand.close();
      this.#hands.set(who, new Overlay(hand.colour, this.system));
    }
    this.#spare?.close();
    this.#spare = undefined;
  }

  /** Follows one agent to the end of its line. */
  serve(line: Socket) {
    let who = "";
    let name: string | undefined;
    let text = "";
    const hear = (said: Line) => {
      if ("agent" in said) {
        if (who) return;
        let one = String(said.agent) || "agent";
        // Two scripts of one agent must not lift each other's fingers.
        while (this.#hands.has(one)) one += "+";
        name = said.name;
        // Whoever comes when all hands are taken gets none, and ends nobody else's.
        if (this.#take(one, said)) who = one;
      } else if ("ask" in said) line.write(`${JSON.stringify(this.#state())}\n`);
      else if ("stay" in said) this.stay(said.stay === true);
      else if ("lift" in said) this.#hands.get(who)?.lift();
      else if ("follow" in said) this.#hands.get(who)?.follow(Number(said.follow[0]), Number(said.follow[1]));
      else if ("act" in said) {
        const done = (why?: string | void) => void (line.writable && line.write(why ? `${JSON.stringify({ page: why } satisfies InPage)}\n` : "\n"));
        const hand = this.#hands.get(who);
        const act = check(said);
        if (!hand) done("all hands are with other agents");
        else if (!act) done();
        else void hand.go(name ? ({ name, ...act } as Act) : act).then(done, () => done());
      }
    };
    line.setEncoding("utf8").on("data", (piece: string) => {
      const lines = (text + piece).split("\n");
      text = lines.pop()!;
      if (text.length > LONG) return line.destroy();
      try {
        for (const one of lines) if (one.trim()) hear(JSON.parse(one));
      } catch (error) {
        console.error(`not understood: ${(error as Error).message}`);
        line.destroy();
      }
    });
    line.on("error", () => {});
    line.once("close", () => this.#done(who));
  }

  #state(): State {
    return {
      version: app.getVersion(),
      pid: process.pid,
      between: this.system !== undefined,
      stay: this.staying,
      apps: this.apps,
      displays: screen.getAllDisplays().map(({ id, bounds, scaleFactor }) => ({ id, ...bounds, scale: scaleFactor })),
      hands: [...this.#hands].map(([agent, hand]) => ({ agent, ...hand.state })),
    };
  }

  #take(who: string, { colour }: Hello): boolean {
    if (this.#hands.size >= ROOM) {
      // One that only waves goodbye makes room.
      const [old] = this.#leaving;
      if (!old) return false;
      clearTimeout(old[1]);
      this.#gone(old[0]);
    }
    const used = new Map<string, number>(COLOURS.map((c) => [c, 0]));
    for (const { colour } of this.#hands.values()) used.set(colour, (used.get(colour) ?? 0) + 1);
    const had = this.#had.get(who);
    const free = COLOURS.toSorted((a, b) => used.get(a)! - used.get(b)!)[0]!;
    const own = colour && (COLOURS.includes(colour) || colour === "white") ? colour : had && !used.get(had) ? had : free;
    const near = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    const ready = this.#spare?.colour === own ? this.#spare : undefined;
    if (ready) this.#spare = undefined;
    const hand = ready ?? new Overlay(own, this.system, near);
    this.#hands.set(who, hand);
    void hand.wake(near);
    this.#had.delete(who);
    this.#had.set(who, own);
    if (this.#had.size > KEPT) this.#had.delete(this.#had.keys().next().value!);
    this.changed(this.#hands.size);
    return true;
  }

  #done(who: string) {
    const hand = this.#hands.get(who);
    if (!hand) return;
    hand.free();
    // It takes its leave first.
    this.#leaving.set(who, setTimeout(() => {
      this.#gone(who);
      this.changed(this.#hands.size);
    }, hand.visible ? 5000 : 0));
  }

  #gone(who: string) {
    this.#leaving.delete(who);
    // A driver that has restarted meanwhile has put another window in its place.
    this.#hands.get(who)?.close();
    this.#hands.delete(who);
  }
}

/** What an act must have. The rest goes to the page, which knows what to do without it. */
function check(said: Act): Act | undefined {
  const { act, x, y, ms } = said;
  if (!ACTS.has(act)) return;
  if (act !== "bye" && !(Number.isFinite(x) && Number.isFinite(y))) return;
  return { ...said, x: x || 0, y: y || 0, ms: Math.min(3000, Math.max(0, Number(ms) || 0)) };
}
