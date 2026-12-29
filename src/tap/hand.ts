// The hand of one agent, drawn by the app on the real screen.
import type { Socket } from "node:net";
import { type Act, dial, type Hello, type InPage, type Line } from "../protocol.ts";
import { onScreen, type Point, type Sight } from "./place.ts";

/** What a hand does, at a place in the page. */
export type Move = Omit<Act, "x" | "y" | "window"> & { at: Point };

/** Where a hand is drawn: on the screen, or inside the page (glass.ts). */
export interface Hand {
  /** Comes back when the hand has arrived, with `false` when the work goes on without it. */
  go(sight: Sight, move: Move): Promise<boolean>;
  /** what it holds is here now */
  follow(sight: Sight, at: Point): void;
  /** the page has answered: the finger comes up */
  lift(): void;
  /** Stays out of a picture that the agent takes. Comes back with what puts it back. */
  hide?(target: string): Promise<(() => void) | undefined>;
  /** whether it can lie on something above the page, such as the address */
  readonly outside: boolean;
  /** why it is drawn inside the page although the hands run */
  readonly why?: string;
  end(): void;
}

/** Whether the program that draws the hands runs. */
export const drawn = () =>
  new Promise<boolean>((resolve) => {
    const line = dial();
    line.setTimeout(500, () => line.destroy());
    line.once("connect", () => (resolve(true), line.end()));
    line.once("error", () => resolve(false)).once("close", () => resolve(false));
  });

/** Longer than this, in milliseconds after it should be there, nobody waits for the hand. Some agents give a press three seconds. */
const LATE = 800;
/** The first act may find a program that has just started and folds its hand. */
const FIRST = 1500;
/** So many answers may be owed before the line counts as dead. */
const OWED = 3;
/** After a failure this long nobody looks for the app, in milliseconds. */
const PAUSE = 3000;
/** A window that no hand can lie on is tried again after so long, in milliseconds. */
const AGAIN = 10 * 60_000;

export class ScreenHand implements Hand {
  readonly outside = true;
  #line?: Promise<Socket | undefined>;
  #arrived: ((there: boolean) => void)[] = [];
  #failed = -Infinity;
  #ended = false;
  /** it has come at least once on this line */
  #came = false;
  /** why no hand can lie on the window of the last act; the app says so instead of coming, and an empty line takes it back */
  refused?: string;

  constructor(private readonly hello: Hello) {
    // Finds the app now, so that the first act does not wait for it.
    void this.#reach();
  }

  /** Whether the app answers. */
  ready = async () => !!(await this.#reach());

  /** The app has just started: no reason to wait any longer before looking for it. */
  wake() {
    this.#failed = -Infinity;
    this.refused = undefined;
  }

  #reach(): Promise<Socket | undefined> {
    if (this.#ended || (!this.#line && performance.now() - this.#failed < PAUSE))
      return Promise.resolve(undefined);
    return (this.#line ??= new Promise((resolve) => {
      const line = dial();
      line.setTimeout(LATE, () => line.connecting && line.destroy());
      line.once("connect", () => {
        line.write(`${JSON.stringify(this.hello)}\n`);
        resolve(line);
      });
      let rest = "";
      line.setEncoding("utf8").on("data", (text: string) => {
        const lines = (rest + text).split("\n");
        rest = lines.pop()!;
        try {
          for (const said of lines) {
            this.refused = said ? (JSON.parse(said) as InPage).page : undefined;
            this.#arrived.shift()?.(!said);
          }
        } catch {
          // Somebody else has our socket.
          line.destroy();
        }
      });
      line.on("error", () => {});
      line.once("close", () => {
        this.#line = undefined;
        this.#failed = performance.now();
        // The next program may find another screen.
        this.refused = undefined;
        for (const done of this.#arrived.splice(0)) done(false);
        resolve(undefined);
      });
    }));
  }

  #say(line: Line) {
    void this.#line?.then((socket) => socket?.write(`${JSON.stringify(line)}\n`));
  }

  async go(sight: Sight, { at, ...move }: Move): Promise<boolean> {
    if (sight.hidden) return false;
    const line = await this.#reach();
    if (!line) return false;
    // Node 20 has no Promise.withResolvers.
    let late = () => {};
    const arrived = new Promise<boolean>((resolve) => {
      this.#arrived.push(resolve);
      late = () => resolve(false);
    });
    const { zoom, window } = sight;
    const width = move.width && move.width * zoom;
    this.#say({ ...move, ...onScreen(sight, at), width, window });
    // A late hand keeps its place in the row, so that its answer is not taken for that of the next act. On a busy
    // computer a new line would only be later still; it is cut when no answer comes at all.
    const timer = setTimeout(() => (this.#arrived.length > OWED ? line.destroy() : late()), move.ms + (this.#came || this.#arrived.length > 1 ? LATE : FIRST));
    const there = await arrived;
    clearTimeout(timer);
    this.#came = there || !!this.refused;
    return there;
  }

  follow(sight: Sight, at: Point) {
    const { x, y } = onScreen(sight, at);
    this.#say({ follow: [x, y] });
  }

  lift() {
    this.#say({ lift: true });
  }

  end() {
    this.#ended = true;
    void this.#line?.then((line) => line?.end());
  }
}

/** Lies on the screen while the app runs, and inside the page where it cannot run or lie, or until it has come. */
export class AnyHand implements Hand {
  #now: Hand;
  #ended = false;
  /** when the window that no hand can lie on is tried again */
  #again = 0;

  constructor(
    private readonly screen: ScreenHand,
    private readonly glass: () => Hand,
    /** starts the app if it does not run, and says whether it had to */
    private readonly app: () => Promise<boolean>,
    there: boolean,
    /** told why it goes into the page, and without a reason that it is back on the screen */
    private readonly told: (why?: string) => void = () => {},
  ) {
    this.#now = there ? screen : glass();
  }

  get outside() {
    return this.#now.outside;
  }

  get why() {
    return this.#now === this.screen ? undefined : this.screen.refused;
  }

  get hide() {
    return this.#now.hide?.bind(this.#now);
  }

  async go(sight: Sight, move: Move): Promise<boolean> {
    if (this.#now !== this.screen) {
      if (this.screen.refused ? performance.now() > this.#again : await drawn()) {
        this.#now.end();
        this.#now = this.screen;
        this.screen.wake();
        this.told();
      }
    } else if (!(await this.screen.ready()))
      // It has stopped. This act goes on without a hand; the next one finds it.
      this.app().then(
        (started) => started && this.screen.wake(),
        (e: Error) => {
          if (this.#ended || this.#now !== this.screen) return;
          this.#now = this.glass();
          this.told(e.message);
        },
      );
    const there = await this.#now.go(sight, move);
    const { refused } = this.screen;
    if (there || !refused || this.#now !== this.screen) return there;
    // The same act, inside the page.
    this.#again = performance.now() + AGAIN;
    this.#now = this.glass();
    this.told(refused);
    return this.#now.go(sight, move);
  }

  follow(sight: Sight, at: Point) {
    this.#now.follow(sight, at);
  }

  lift() {
    this.#now.lift();
  }

  end() {
    this.#ended = true;
    this.#now.end();
    this.screen.end();
  }
}
