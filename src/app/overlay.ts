// One agent's hand: a see-through window as large as the screen with the page that draws it (web/main.ts). Clicks go
// through it, it never gets the keyboard, and it lies right above the window its agent works in.
import { join } from "node:path";
import { BrowserWindow, type Display, screen } from "electron";
import type { Act, Target } from "../protocol.ts";
import { giveUp } from "./give-up.ts";
import { type Found, type System, under } from "./windows.ts";

/** What the page wants to know for a move; see `Go` in web/main.ts. */
interface Job extends Omit<Act, "act" | "width" | "window"> {
  act: Act["act"];
  seq: number;
  w: number;
  colour: string;
  stay: boolean;
}

/** Frames that the page needs to say that it has arrived, and some for a busy machine, in milliseconds. */
const LATE = 250;
/** The same for the first act after its picture was made, when the graphics card is still busy with that. */
const COLD = 900;
/** Folding the first hand takes longer; more than this only a page that is broken. */
const LOAD = 1500;
/** So long a hand waits for the next act before it goes. */
const REST = 6000;
/** Somebody may put another window in front meanwhile; so often we look. */
const LOOK = 200;
/** A window that closes often makes room for the next one: the hand stays that long instead of blinking. */
const GONE = 800;
/** A picture as large as the screen takes hundreds of megabytes on the graphics card. So long after it has left the
 * window of a hand becomes small, and large again before the next act. */
const SHRINK = 10_000;
const SMALL = 64;

const inPoints = <T extends Found>(w: T): T => {
  if (process.platform === "darwin") return w;
  if (process.platform === "win32") return { ...w, ...screen.screenToDipRect(null, w) };
  const [a, b] = [screen.screenToDipPoint(w), screen.screenToDipPoint({ x: w.x + w.width, y: w.y + w.height })];
  return { ...w, x: a.x, y: a.y, width: b.x - a.x, height: b.y - a.y };
};

export class Overlay {
  static readonly all = new Set<Overlay>();
  readonly #window: BrowserWindow;
  readonly #ready: Promise<true>;
  #display: Display;
  /** ends the wait for the act on its way */
  #arrive?: () => void;
  #seq = 0;
  /** the window it lies on, or 0: above everything */
  #above = 0;
  #gone = 0;
  /** where it went last, on the screen */
  #at = { x: 0, y: 0 };
  #keeper?: NodeJS.Timeout;
  #rest?: NodeJS.Timeout;
  #shrink?: NodeJS.Timeout;
  #grown = Promise.resolve();
  #cold = true;
  /** how often in a row the page did not say that it had arrived: the screen sleeps, or is locked */
  #missed = 0;
  /** when it was too late the last time */
  #lateAt = 0;

  constructor(
    readonly colour: string,
    private readonly system: System | undefined,
    display = screen.getPrimaryDisplay(),
  ) {
    this.#display = display;
    this.#window = new BrowserWindow({
      ...this.#small(),
      show: false,
      frame: false,
      transparent: true,
      hasShadow: false,
      roundedCorners: false,
      thickFrame: false,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      // On X11 "not focusable" also means "not managed".
      focusable: system?.managed ?? false,
      skipTaskbar: true,
      enableLargerThanScreen: true,
      title: "paperhands",
      ...(process.platform === "darwin" ? { type: "panel" } : system?.type && { type: system.type }),
      webPreferences: { preload: join(import.meta.dirname, "preload.cjs"), backgroundThrottling: false },
    });
    Overlay.all.add(this);
    system?.adopt?.(this.id);
    this.#window.setIgnoreMouseEvents(true);
    // Its agent may work on another desktop, or in a window that fills the screen.
    if (process.platform === "darwin") this.#window.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
    const { promise, resolve } = Promise.withResolvers<true>();
    this.#ready = promise;
    const page = this.#window.webContents;
    page.ipc.on("hand", (_, said: { ready?: boolean; arrived?: number; gone?: boolean; seq?: number; error?: string }) => {
      if (said.error) console.error(`the page of the ${colour} hand: ${said.error}`);
      if (said.ready) {
        this.#run("paperWarm", colour);
        resolve(true);
      }
      if (said.arrived === this.#seq) {
        this.#missed = 0;
        this.#arrive?.();
      }
      if (said.gone && said.seq === this.#seq) this.#leave();
    });
    page.on("render-process-gone", () => {
      this.#arrive?.();
      this.#leave();
      if (!this.#window.isDestroyed()) page.reload();
    });
    void this.#window.loadFile(join(import.meta.dirname, "web/index.html"));
  }

  get visible() {
    return !this.#window.isDestroyed() && this.#window.isVisible();
  }

  get id() {
    return Number(this.#window.getMediaSourceId().split(":")[1]);
  }

  get state() {
    return { colour: this.colour, visible: this.visible, display: this.#display.id, ...this.#at, window: this.#above };
  }

  /** Comes back when the hand has arrived, or when it is so late that nobody should wait for it; with a reason when no
   *  hand can lie there. */
  async go({ act, x, y, ms, width = 2, window: target, ...more }: Act): Promise<string | void> {
    // Where it was on its way to does not matter any more.
    this.#arrive?.();
    clearTimeout(this.#rest);
    const seq = ++this.#seq;
    if (act === "bye" && !this.visible) return;
    const over = act === "bye" ? 0 : this.#over(x, y, target);
    if (over === undefined) return this.#away();
    if (typeof over === "string") {
      this.#away();
      return over;
    }
    if (!(await Promise.race([this.#ready, new Promise<false>((go) => setTimeout(go, LOAD, false))]))) return;
    if (seq !== this.#seq || this.#window.isDestroyed()) return;
    if (act !== "bye") {
      this.#at = { x, y };
      await this.#place(x, y, over, seq);
      if (seq !== this.#seq || this.#window.isDestroyed()) return;
    }
    const { promise, resolve } = Promise.withResolvers<void>();
    this.#arrive = resolve;
    const { x: left, y: top } = this.#frame();
    const job: Job = { ...more, act, seq, x: x - left, y: y - top, w: width, ms, colour: this.colour, stay: act !== "bye", amount: more.amount ?? 0 };
    this.#run("paperGo", job);
    // Nobody waits for a hand that cannot be seen: its page stands still.
    if (this.#missed > 1 && Date.now() - this.#lateAt < 3000) resolve();
    const late = setTimeout(() => {
      this.#missed++;
      this.#lateAt = Date.now();
      resolve();
    }, ms + (this.#cold ? COLD : LATE));
    this.#cold = false;
    await promise;
    clearTimeout(late);
    if (seq === this.#seq && !more.hold) this.#restSoon();
  }

  /** The page has answered: the finger comes up. */
  lift() {
    this.#run("paperLift");
    this.#restSoon();
  }

  follow(x: number, y: number) {
    const { x: left, y: top } = this.#frame();
    this.#run("paperFollow", x - left, y - top);
  }

  /** Nothing more will come: it leaves after a last rest. */
  free() {
    clearTimeout(this.#rest);
    if (this.visible) this.#run("paperFree");
    // The page says when it is gone. Its pictures stand still while the screen sleeps, so the window goes anyway.
    this.#rest = setTimeout(() => this.#leave(), 5000);
  }

  close() {
    this.#arrive?.();
    this.#leave();
    Overlay.all.delete(this);
    this.#window.destroy();
  }

  #restSoon() {
    clearTimeout(this.#rest);
    this.#rest = setTimeout(() => this.free(), REST);
  }

  #run(what: string, ...args: unknown[]) {
    if (this.#window.isDestroyed()) return;
    this.#window.webContents
      .executeJavaScript(`${what}(${args.map((a) => JSON.stringify(a)).join(",")});0`)
      .catch((error: Error) => this.#window.isDestroyed() || console.error(`${what}: ${error.message}`));
  }

  /** A window exactly as large as the screen counts as a full-screen program on Windows and Linux: the taskbar goes. */
  #frame() {
    const { x, y, width, height } = this.system?.managed ? this.#display.workArea : this.#display.bounds;
    return { x, y, width, height: process.platform === "darwin" ? height : height - 1 };
  }

  #small() {
    const { x, y } = this.#frame();
    return { x, y, width: SMALL, height: SMALL };
  }

  /** Gives the page the whole screen, and lets it draw once out of sight so that nothing is left to prepare. */
  #grow(display: Display): Promise<void> {
    // One after the other: the first act may come while the hand still wakes.
    return (this.#grown = this.#grown.then(() => this.#growTo(display)));
  }

  async #growTo(display: Display) {
    clearTimeout(this.#shrink);
    if (this.#window.isDestroyed()) return;
    this.#display = display;
    const [is, be] = [this.#window.getBounds(), this.#frame()];
    if (is.x === be.x && is.y === be.y && is.width === be.width && is.height === be.height) return;
    this.#cold = true;
    this.#window.setBounds(be);
    // On its way to a screen with another scale Windows gives it the size of the old one.
    if (this.#window.getBounds().width !== be.width) this.#window.setBounds(be);
    // The page counts from its middle, so it must know its size first.
    const { width, height } = this.#window.getContentBounds();
    await this.#window.webContents
      .executeJavaScript(`new Promise((go) => { const end = Date.now() + 300; (function look() { innerWidth === ${width} && innerHeight === ${height} || Date.now() > end ? go() : setTimeout(look, 4); })(); })`)
      .catch(() => {});
    if (this.visible || this.#window.isDestroyed()) return;
    // Reading a point back waits until the graphics card is done.
    await this.#window.webContents
      .executeJavaScript(`paperWarm(${JSON.stringify(this.colour)}); document.querySelector("canvas").getContext("webgl2").readPixels(0, 0, 1, 1, 6408, 5121, new Uint8Array(4)); 0`)
      .catch(() => {});
  }

  /** An agent has come and will soon need its hand. */
  async wake(display: Display) {
    await this.#ready;
    if (this.#window.isDestroyed() || this.visible || this.#seq) return;
    await this.#grow(display);
    this.#shrinkSoon();
  }

  #shrinkSoon() {
    clearTimeout(this.#shrink);
    this.#shrink = setTimeout(() => this.#window.isDestroyed() || this.#window.setBounds(this.#small()), SHRINK);
  }

  /** The window an act belongs to, 0 for "above all", nothing when that window is out of sight, or why no hand can lie
   *  on it. */
  #over(x: number, y: number, target: Target | undefined): number | string | undefined {
    if (!this.system) return 0;
    const own = new Set([...Overlay.all].map((o) => o.id));
    const found = under(this.system.list().filter((w) => !own.has(w.id)).map(inPoints), target, x, y, !!process.env.WAYLAND_DISPLAY);
    if (!found) return found;
    if (this.system.barred?.(found.pid)) return "that program runs as administrator, and Windows keeps every other window below it";
    return found.id;
  }

  /** Nobody can see where it works, or it may not lie there: no hand, and nobody waits for one. */
  #away() {
    if (this.visible) this.#run("paperFree");
    this.#leave();
  }

  /** Goes to the screen and the window of an act. */
  async #place(x: number, y: number, over: number, seq: number) {
    await this.#grow(screen.getDisplayNearestPoint({ x: Math.round(x), y: Math.round(y) }));
    // The next act may have sent the hand away meanwhile.
    if (seq !== this.#seq || this.#window.isDestroyed()) return;
    this.#above = over;
    this.#gone = 0;
    this.#window.setAlwaysOnTop(!this.#above, "status");
    this.#keep();
    this.#keeper ??= setInterval(() => this.#keep(), LOOK);
  }

  /** Keeps it right above its own window. */
  #keep() {
    if (this.system?.seeThrough?.() === false) return giveUp("it shows see-through windows as black boxes now");
    if (!this.#above) {
      if (!this.#window.isVisible()) this.#show();
      return this.system?.put?.(this.id, 0);
    }
    const over = this.system!.above(this.#above);
    if (!over) {
      this.#gone ||= Date.now();
      // One that is only out of sight, on another desktop perhaps, leaves nothing to wait for.
      if (this.system!.open(this.#above) || Date.now() - this.#gone > GONE) this.#window.hide();
      return;
    }
    this.#gone = 0;
    if (!this.#window.isVisible()) this.#show();
    else {
      // The hands of two agents in one window lie above each other in any order.
      const hands = new Set([...Overlay.all].map((o) => o.id));
      const next = over.findIndex((id) => !hands.has(id));
      if (over.slice(0, next < 0 ? undefined : next).includes(this.id)) return;
    }
    if (this.system!.put) this.system!.put(this.id, this.#above);
    else this.#window.moveAbove(`window:${this.#above}:0`);
  }

  #show() {
    this.#window.showInactive();
    // Hiding a window makes macOS forget its level, and the others that it has no button in the taskbar.
    this.#window.setAlwaysOnTop(!this.#above, "status");
    if (process.platform !== "darwin") this.#window.setSkipTaskbar(true);
  }

  #leave() {
    clearTimeout(this.#rest);
    clearInterval(this.#keeper);
    this.#keeper = undefined;
    if (this.#window.isDestroyed()) return;
    this.#window.hide();
    this.#shrinkSoon();
  }
}
