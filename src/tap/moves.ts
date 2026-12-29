// Turns what one agent does in the browser into moves of its hand. The hand leads: a command waits here until the
// hand has arrived, and the finger comes up when the page has answered.
import { setTimeout as sleep } from "node:timers/promises";
import type { Message, Params } from "./eye.ts";
import type { Hand, Move } from "./hand.ts";
import type { Places, Point, Sight } from "./place.ts";

/** The agent's own line to the browser, for questions about things that only this line has names for. */
export interface Aside {
  ask(sessionId: string | undefined, method: string, params: Params): Promise<Params>;
}
/** The tab or frame that a session of the agent works on. */
export type Target = (sessionId: string | undefined) => string | undefined;

export interface Count {
  /** acts that had a hand, and acts that went on without one */
  with: number;
  without: number;
  last?: { at: string; act: string; handArrived: boolean };
}

/** The way to a control, in milliseconds. */
const WAY = 400;
/** The way back to the place that was just pressed: a double click. */
const AGAIN = 110;
/** A pointer that rests this long, in milliseconds, was moved to hover. */
const RESTS = 140;
/** Milliseconds from letter to letter, and how many letters take their time before the rest appears at once. */
const BEAT = 42;
const SHOWN = 28;
/** After this many milliseconds without a letter the fingers stop typing. */
const PAUSE = 420;
/** How far one push of a scrolling hand goes on the screen, in points. */
const SWING = 260;
/** An alert keeps the page from answering a click. The finger comes up all the same. */
const ANSWER = 1500;

const far = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const ease = (t: number) => (t < 0.5 ? 2 * t * t : 1 - (2 - 2 * t) ** 2 / 2);

/** What a piece of script does to the element it was given. */
const CLICKS = /\.click\(\)|injected\.dispatchEvent\(/;
const SETS = /injected\.fill\(|selectOptions\(|\.selected\s*=[^=]|new (Input)?Event\(\s*['"](input|change)['"]/;
const SHOWS = /\.scrollIntoView(IfNeeded)?\(/;
const SCROLLS = /\bscroll(By|To)\(([^)]*)\)/;
const ACTS = [CLICKS, SETS, SHOWS, SCROLLS];
/** Longer pieces of script are libraries that agents bring along, not acts. */
const LIBRARY = { "Runtime.evaluate": 2000, "Runtime.callFunctionOn": 20_000 };
/** `document.querySelector("…").click()` is the one script without an element whose place can be known. */
const CHOSEN =
  /document\.querySelector\(\s*("(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`[^`$\\]*`)\s*\)\s*[?!]?\.click\(\)/;

function script({ method, params = {} }: Message): string {
  if (method !== "Runtime.evaluate" && method !== "Runtime.callFunctionOn") return "";
  // Playwright sends its own scripts as an argument of a script.
  const words = [params.expression, params.functionDeclaration, ...(params.arguments ?? []).map((a: Params) => a.value)];
  const acts = (word: unknown) => typeof word === "string" && word.length < LIBRARY[method] && ACTS.some((act) => act.test(word));
  return words.find(acts) ?? "";
}

/** Runs in the page: whether this is a field that fingers type into. Dates, colours and lists are chosen. */
function text(this: HTMLInputElement) {
  return this.isContentEditable || this.tagName === "TEXTAREA" || (this.tagName === "INPUT" && /^(text|search|email|url|tel|password|number)$/.test(this.type));
}

/** Runs in the page: the list around an element that has to turn before the element can be seen, and how far. */
function pane(this: Element) {
  const own = this.getBoundingClientRect();
  for (let p = this.parentElement; p; p = p.parentElement) {
    if (p.scrollHeight <= p.clientHeight + 1 || !/auto|scroll/.test(getComputedStyle(p).overflowY)) continue;
    const r = p.getBoundingClientRect();
    if (own.bottom > r.bottom + 2 || own.top < r.top - 2)
      return { x: r.x + r.width / 2, y: r.y + r.height / 2, height: r.height, far: own.y + own.height / 2 - r.y - r.height / 2 };
  }
}

export class Moves {
  /** in each session the button of the mouse that is down, or the finger on a touch screen */
  readonly #down = new Map<
    string | undefined,
    {
      sight: Sight;
      /** where it went down, and where it is now */
      from: Point;
      at: Point;
      grabbed: boolean;
      /** milliseconds that this drag may still be slowed down */
      left: number;
    }
  >();
  /** sessions share the hand, and it can only be in one place */
  #busy: Promise<unknown> = Promise.resolve();
  #ended = false;
  /** where the hand was last, in which tab, and when */
  #last?: { target: string; at: Point; time: number; act: string };
  #typing?: { target: string; at: Point; time: number; letters: number; lift: NodeJS.Timeout };
  /** the letter that is typed now has had its time already, with the first of its two commands */
  #begun = false;
  /** counts what the hand does, so that the end of one act does not lift the finger of the next */
  #turn = 0;
  #rest?: NodeJS.Timeout;
  /** sessions in which the agent itself carries what is dragged (Playwright does) */
  readonly #carries = new Set<string | undefined>();
  readonly #pace: number;

  constructor(
    private readonly places: Places,
    private readonly hand: Hand,
    private readonly target: Target,
    private readonly aside: Aside,
    private readonly count: Count,
    fast: boolean,
  ) {
    this.#pace = fast ? 0.5 : 1;
  }

  /** Whether a command has to wait for the hand. All others pass at once. */
  cares(m: Message): boolean {
    const { method, params = {} } = m;
    switch (method) {
      case "Input.dispatchMouseEvent":
        // The button may be down in the page while the pointer goes on in a frame of it.
        if (params.type === "mouseMoved" && !this.#down.size) this.#rests(m);
        return params.type !== "mouseMoved" || this.#down.size > 0;
      case "Input.setInterceptDrags":
        if (params.enabled) this.#carries.add(m.sessionId);
        else this.#carries.delete(m.sessionId);
        return false;
      case "Input.dispatchTouchEvent":
      case "Input.dispatchDragEvent":
      case "Input.insertText":
      case "Input.synthesizeScrollGesture":
      case "Input.synthesizeTapGesture":
      case "DOM.scrollIntoViewIfNeeded":
        return true;
      case "Input.dispatchKeyEvent":
        return params.type !== "keyUp";
      case "Page.navigate":
      case "Page.reload":
        return this.hand.outside;
      case "Page.captureScreenshot":
      case "Page.printToPDF":
        return !!this.hand.hide;
      default:
        return script(m) !== "";
    }
  }

  /** Brings the hand there. Comes back with what to do when the browser has answered the command. */
  async before(m: Message): Promise<(() => void) | undefined> {
    this.#stay();
    try {
      return await this.#lead(m);
    } catch {
      // The page is busy, shows a dialog or has just gone.
      this.#note(m.method!, false);
    }
  }

  #note(act: string, handArrived: boolean) {
    this.count[handArrived ? "with" : "without"]++;
    this.count.last = { at: new Date().toISOString(), act, handArrived };
  }

  async #lead(m: Message): Promise<(() => void) | undefined> {
    const { method, params = {}, sessionId } = m;
    const target = this.target(sessionId);
    // A press may close its own tab or frame.
    if (!target) return this.gone(sessionId);
    switch (method) {
      case "Input.dispatchMouseEvent":
        return this.#mouse(target, params, sessionId);
      case "Input.dispatchTouchEvent":
        return this.#touch(target, params, sessionId);
      case "Input.synthesizeTapGesture":
        await this.#press(target, params as Point, sessionId);
        return this.#release(sessionId);
      case "Input.synthesizeScrollGesture":
        return this.#scroll(
          await this.#sight(target, params as Point),
          -(params.xDistance ?? 0),
          -(params.yDistance ?? 0),
        );
      case "Input.dispatchDragEvent":
        return this.#carry(target, params, sessionId);
      case "Input.insertText":
        return this.#text(target, m);
      case "Input.dispatchKeyEvent":
        return this.#key(target, params);
      case "DOM.scrollIntoViewIfNeeded":
        return this.#into(target, sessionId, params);
      case "Page.navigate":
      case "Page.reload":
        return this.#address(target, method === "Page.reload");
      case "Page.captureScreenshot":
      case "Page.printToPDF":
        return this.hand.hide?.((await this.places.top(target)).target);
      default:
        return this.#script(target, m);
    }
  }

  /** The tab, and the place in it: a frame with a process of its own counts from its own corner. */
  async #sight(target: string, at: Point): Promise<{ sight: Sight; at: Point }> {
    const { target: tab, corner } = await this.places.top(target);
    const sight = await this.places.look(tab);
    return { sight, at: { x: at.x + corner.x, y: at.y + corner.y } };
  }

  async #go(sight: Sight, move: Omit<Move, "ms"> & { ms?: number }): Promise<boolean> {
    this.#turn++;
    if (this.#typing) clearTimeout(this.#typing.lift);
    this.#typing = undefined;
    const last = this.#last?.target === sight.target ? this.#last : undefined;
    const way = last ? far(last.at, move.at) : Infinity;
    const again = last && way < 4 && performance.now() - last.time < 700 && last.act === move.act;
    // A short way takes a little less.
    const ms = Math.round((move.ms ?? (again ? AGAIN : Math.min(WAY, 300 + way * 0.4))) * this.#pace);
    const there = await this.#send(sight, { ...move, ms });
    this.#last = { target: sight.target, at: move.at, time: performance.now(), act: move.act };
    this.#note(move.act, there);
    return there;
  }

  /** One after the other. An agent that has gone needs no hand any more. */
  #send(sight: Sight, move: Move): Promise<boolean> {
    // From below, like somebody who sits at the same desk: from the nearest edge one would see only a stub of an arm.
    const go = async () => !this.#ended && (await this.hand.go(sight, { side: "bottom", ...move }));
    const there = this.#busy.then(go);
    this.#busy = there.catch(() => {});
    return there;
  }

  /** The finger comes up when the browser answers, or a little later when it does not. */
  #lifts(): () => void {
    let done = false;
    const turn = this.#turn;
    const lift = () => {
      if (!done && turn === this.#turn) this.hand.lift();
      done = true;
    };
    setTimeout(lift, ANSWER).unref();
    return lift;
  }

  async #press(target: string, place: Point, sessionId?: string) {
    const { sight, at } = await this.#sight(target, place);
    const thing = await this.places.thing(sight, at).catch(() => undefined);
    const { act = "press", width = 0 } = thing ?? {};
    await this.#go(sight, { act, at, width, hold: true });
    this.#down.set(sessionId, { sight, from: at, at, grabbed: act === "grab", left: 900 * this.#pace });
  }

  /** The session in which the button went down. Some tools press in the page and go on in a frame of it. */
  async #holder(target: string, sessionId?: string): Promise<string | undefined> {
    if (this.#down.has(sessionId) || !this.#down.size) return sessionId;
    const { target: tab } = await this.places.top(target);
    return [...this.#down].find(([, { sight }]) => sight.target === tab)?.[0] ?? sessionId;
  }

  #release(sessionId?: string) {
    this.#down.delete(sessionId);
    return this.#lifts();
  }

  /** A tab or frame has closed, perhaps under the finger. */
  gone(sessionId: string | undefined): undefined {
    this.#carries.delete(sessionId);
    if (this.#down.delete(sessionId)) this.hand.lift();
  }

  async #mouse(target: string, params: Params, sessionId?: string) {
    const at = { x: params.x, y: params.y };
    if (params.type === "mousePressed") {
      if (!this.#down.has(sessionId)) await this.#press(target, at, sessionId);
    } else if (params.type === "mouseMoved") {
      await this.#drag(target, at, sessionId, (p) =>
        this.aside.ask(sessionId, "Input.dispatchMouseEvent", { ...params, ...p }),
      );
    } else if (params.type === "mouseReleased") {
      const holder = await this.#holder(target, sessionId);
      // The hand trails a little behind what it holds.
      if (this.#down.get(holder)?.grabbed) await sleep(130 * this.#pace);
      return this.#release(holder);
    } else if (params.type === "mouseWheel") {
      return this.#scroll(await this.#sight(target, at), params.deltaX ?? 0, params.deltaY ?? 0);
    }
  }

  async #touch(target: string, { type, touchPoints }: Params, sessionId?: string) {
    const finger: Point | undefined = touchPoints?.[0];
    if (type === "touchStart" && finger && !this.#down.has(sessionId)) await this.#press(target, finger, sessionId);
    else if (type === "touchMove" && finger) await this.#drag(target, finger, sessionId);
    else if (type === "touchEnd" || type === "touchCancel") return this.#release(sessionId);
  }

  /**
   * Takes what the finger is on along. Agents jump from the start to the end; the pointer goes there in small
   * steps, as it does for a person, so that the thing stays in the hand.
   */
  async #drag(target: string, place: Point, sessionId?: string, step?: (at: Point) => Promise<unknown>) {
    const held = this.#down.get(await this.#holder(target, sessionId));
    if (!held) return;
    const { corner } = await this.places.top(target);
    const to = { x: place.x + corner.x, y: place.y + corner.y };
    if (!held.grabbed && far(held.from, to) > 3) {
      held.grabbed = true;
      const grab = { act: "grab", at: held.from, ms: 60, hold: true } as const;
      if (!(await this.#send(held.sight, grab))) held.left = 0;
    }
    const [from, way] = [held.at, far(held.at, to)];
    held.at = to;
    const time = Math.min(held.left, way < 24 ? way * 1.2 : (140 + way * 0.7) * this.#pace);
    held.left -= time;
    const steps = Math.floor(time / 16);
    const small = !this.#carries.has(sessionId);
    for (let i = 1; i < steps; i++) {
      const k = ease(i / steps);
      const at = { x: from.x + (to.x - from.x) * k, y: from.y + (to.y - from.y) * k };
      this.hand.follow(held.sight, at);
      if (small) void step?.({ x: Math.round(at.x - corner.x), y: Math.round(at.y - corner.y) }).catch(() => {});
      await sleep(16);
    }
    this.hand.follow(held.sight, to);
    if (this.#last) this.#last.at = to;
  }

  /** The agent carries the thing by itself and says where it is. No button comes up at the end, only the drop. */
  async #carry(target: string, { type, x, y }: Params, sessionId?: string) {
    const holder = await this.#holder(target, sessionId);
    const held = this.#down.get(holder);
    if (!held) return;
    if (type === "dragCancel") return this.#release(holder);
    const { corner } = await this.places.top(target);
    this.hand.follow(held.sight, (held.at = { x: x + corner.x, y: y + corner.y }));
    if (type !== "drop") return;
    await sleep(130 * this.#pace);
    return this.#release(holder);
  }

  /** A move alone may be the beginning of a press. The hand only goes there when nothing follows. */
  #rests({ params = {}, sessionId }: Message) {
    this.#stay();
    const target = this.target(sessionId);
    if (!target) return;
    const rest = setTimeout(async () => {
      try {
        const { sight, at } = await this.#sight(target, params as Point);
        // Something else has come up meanwhile.
        if (this.#rest !== rest) return;
        const last = this.#last;
        // It is there already, or the agent only puts the pointer away.
        if ((last?.target === sight.target && far(last.at, at) < 6) || at.x + at.y < 4) return;
        await this.#go(sight, { act: "hover", at });
      } catch {}
    }, RESTS);
    this.#rest = rest.unref();
  }

  /** The pointer has something else to do than to rest. */
  #stay() {
    clearTimeout(this.#rest);
    this.#rest = undefined;
  }

  async #scroll({ sight, at }: { sight: Sight; at: Point }, dx: number, dy: number, room = SWING) {
    const most = Math.max(Math.abs(dx), Math.abs(dy));
    if (!most) return;
    const last = this.#last;
    const since = last?.act === "scroll" ? performance.now() - last.time : Infinity;
    // Many small turns of the wheel are one push.
    if (since < 90) return void (last!.time = performance.now());
    const swing = (d: number) => (Math.sign(d) * Math.min(room, Math.abs(d) * sight.zoom)) / sight.zoom / 2;
    await this.#go(sight, {
      act: "scroll",
      at: { x: at.x + swing(dx), y: at.y + swing(dy) },
      ms: since < 900 ? 200 : undefined,
      amount: Math.round(dy * sight.zoom),
      across: Math.round(dx * sight.zoom),
      push: Math.round(Math.min(660, 140 + most * 0.7) * this.#pace),
      hold: true,
    });
    return this.#lifts();
  }

  /** The place of an element that the agent has a name for, in the pixels of its tab. */
  async #where(target: string, sessionId: string | undefined, name: Params) {
    const { quads } = await this.aside.ask(sessionId, "DOM.getContentQuads", name);
    const quad: number[] | undefined = quads?.[0];
    if (!quad) return;
    const middle = { x: (quad[0]! + quad[4]!) / 2, y: (quad[1]! + quad[5]!) / 2 };
    return { ...(await this.#sight(target, middle)), width: quad[4]! - quad[0]! };
  }

  /** An element that is out of sight comes into sight. */
  async #into(target: string, sessionId: string | undefined, { objectId, nodeId, backendNodeId }: Params) {
    const found = await this.#where(target, sessionId, { objectId, nodeId, backendNodeId });
    if (!found) return;
    const { sight, at } = found;
    const { size, shift } = sight;
    const { w, h } = size;
    if (objectId) {
      const { result } = await this.aside.ask(sessionId, "Runtime.callFunctionOn", {
        objectId,
        functionDeclaration: `${pane}`,
        returnByValue: true,
        silent: true,
      });
      const list: ReturnType<typeof pane> = result?.value;
      const near = list && (await this.#sight(target, { x: list.x - shift.x, y: list.y - shift.y }));
      if (near && near.at.y > 0 && near.at.y < h) return this.#scroll(near, 0, list.far, list.height * 0.7);
    }
    const over = (v: number, most: number) => (v < 0 || v > most ? v - most / 2 : 0);
    return this.#scroll({ sight, at: { x: w / 2, y: h / 2 } }, over(at.x, w), over(at.y, h));
  }

  /** Clicks, choices and scrolling that an agent does with a piece of script. */
  async #script(target: string, m: Message) {
    const { params = {}, sessionId } = m;
    const code = script(m);
    const given: Params[] = params.arguments ?? [];
    let names: string[] = [params.objectId, ...given.map((a) => a.objectId).reverse()].filter(Boolean);
    if (m.method === "Runtime.evaluate") {
      const chosen = code.match(CHOSEN)?.[1];
      const { contextId, uniqueContextId } = params;
      const expression = `document.querySelector(${chosen})`;
      const ask = { expression, contextId, uniqueContextId, silent: true };
      const found = chosen && (await this.aside.ask(sessionId, "Runtime.evaluate", ask));
      names = found && found.result?.objectId ? [found.result.objectId] : [];
    }
    const touches = CLICKS.test(code) || SETS.test(code);
    if (!touches && !SHOWS.test(code)) return this.#roll(target, code, given);
    for (const objectId of names.slice(0, 4)) {
      if (!touches) {
        const lift = await this.#into(target, sessionId, { objectId }).catch(() => undefined);
        if (lift) return lift;
        continue;
      }
      const found = await this.#where(target, sessionId, { objectId }).catch(() => undefined);
      if (!found) continue;
      const { sight, at, width } = found;
      if (at.x < 0 || at.y < 0 || at.x > sight.size.w || at.y > sight.size.h) return;
      const { result } = await this.aside.ask(sessionId, "Runtime.callFunctionOn", {
        objectId,
        functionDeclaration: `${text}`,
        returnByValue: true,
        silent: true,
      });
      const types = !CLICKS.test(code) && result?.value;
      // Playwright only prepares a field of text here. The letters come next, and with them the hand.
      if (types && code.includes("injected.fill(")) return;
      if (types) {
        await this.#go(sight, { act: "type", at, width, amount: 12, beat: BEAT, hold: true });
        const lift = this.#lifts();
        return () => void setTimeout(lift, PAUSE);
      }
      const thing = await this.places.thing(sight, at).catch(() => undefined);
      await this.#go(sight, { act: thing?.act === "toggle" ? "toggle" : "press", at, width, hold: true });
      return this.#lifts();
    }
  }

  /** `scrollBy(0, 300)`, or a function that got these numbers. */
  async #roll(target: string, code: string, given: Params[]) {
    const [, kind, words = ""] = code.match(SCROLLS)!;
    let [dx = 0, dy = 0] = given.map((a) => a.value).filter((v) => typeof v === "number");
    if (!given.length) {
      const numbers = words.match(/-?\d+(\.\d+)?/g)?.map(Number) ?? [];
      dy = numbers.at(-1) ?? 600;
      // To the top, or to some place that only the page knows.
      if (kind === "To") dy = dy === 0 && numbers.length ? -600 : 600;
    }
    const sight = await this.places.look((await this.places.top(target)).target);
    return this.#scroll({ sight, at: { x: sight.size.w / 2, y: sight.size.h / 2 } }, dx, dy);
  }

  /** The fingers begin to type where the letters go. */
  async #type(target: string, letters: number) {
    const field = await this.#field(target);
    if (!field) return;
    const { sight } = field;
    // Enter on a button, or figures into a date.
    if (field.text === "none") await this.#go(sight, { act: "press", at: field, width: field.width });
    else await this.#go(sight, {
      act: "type",
      at: field,
      ms: this.#last && far(this.#last.at, field) < field.width ? 200 : undefined,
      width: field.width,
      amount: letters,
      letter: field.letter * sight.zoom,
      beat: Math.round(BEAT * 1.6),
      hold: true,
    });
    // After a rest it comes back for the next letter.
    const lift = setTimeout(() => {
      this.#typing = undefined;
      this.hand.lift();
    }, PAUSE);
    this.#typing = { target, at: field.spot, time: performance.now(), letters: 0, lift };
    return field;
  }

  /** Whether the letters still go where the hand types. A tool may have gone on to the next field without a click. */
  async #same(target: string): Promise<boolean> {
    const run = this.#typing;
    if (run?.target !== target) return false;
    const field = await this.#spot(target);
    return !!field && far(field, run.at) < 24;
  }

  /** The field that takes the letters of this session, in its tab. */
  async #spot(target: string) {
    const { target: tab, corner } = await this.places.top(target);
    // A frame has a focus of its own; without one the letters go where the tab has it.
    const inner = tab === target ? undefined : await this.places.field(target);
    const field = inner ?? (await this.places.field(tab));
    const from = inner ? corner : { x: 0, y: 0 };
    return field && { ...field, tab, x: field.x + from.x, y: field.y + from.y };
  }

  /** The same, in what is to be seen of the tab. This asks the browser a lot, so not for every letter. */
  async #field(target: string) {
    const spot = await this.#spot(target);
    if (!spot) return;
    const sight = await this.places.look(spot.tab);
    return { ...spot, spot, sight, x: spot.x - sight.shift.x, y: spot.y - sight.shift.y };
  }

  /** One more letter: not faster than fingers can, as long as somebody watches. */
  async #beat() {
    const run = this.#typing;
    if (!run) return;
    const wait = run.letters++ < SHOWN ? run.time + BEAT * this.#pace - performance.now() : 0;
    if (wait > 1) await sleep(wait);
    // Meanwhile the hand may have got something else to do.
    if (this.#typing !== run) return;
    run.time = performance.now();
    run.lift.refresh();
  }

  async #key(target: string, params: Params) {
    // Shortcuts belong to no place on the screen. Shift alone is a capital letter.
    const held = params.modifiers & ~8;
    const letter = [...(params.text ?? "")].length > 0;
    const edits = /^(Backspace|Delete|Enter)$/.test(params.key);
    if (held || !(letter || edits)) return;
    // A letter is one press, and may come in two commands: the first may have the letter in it or not.
    const second = params.type === "char" && this.#begun;
    this.#begun = params.type !== "char";
    if (!(await this.#same(target))) await this.#type(target, params.key === "Enter" ? 2 : 10);
    else if (!second) await this.#beat();
    return undefined;
  }

  /** A whole text at once: its beginning is typed letter by letter, for the eye. Editors with their own ideas get it whole. */
  async #text(target: string, m: Message) {
    const params = m.params!;
    const letters = [...new Intl.Segmenter().segment(params.text ?? "")].map((s) => s.segment);
    if (!letters.length) return;
    if (letters.length === 1 && (await this.#same(target))) return void (await this.#beat());
    const field = await this.#type(target, letters.length);
    if (field?.text !== "plain" || !this.#typing) return;
    // Whatever happens on the way, every letter goes out once: the agent's own command brings what is left. A slow page
    // gets it soon, because tools give a text five seconds.
    const end = performance.now() + 2500 * this.#pace;
    for (let i = 0; i < SHOWN && letters.length > 1 && performance.now() < end; i++) {
      const text = letters.shift()!;
      params.text = letters.join("");
      await this.aside.ask(m.sessionId, "Input.insertText", { text });
      await this.#beat();
    }
  }

  /** The address above the page. A frame has none. */
  async #address(target: string, again: boolean) {
    if ((await this.places.top(target)).target !== target) return;
    const sight = await this.places.look(target);
    const { corner, zoom, window } = sight;
    const [left, top, width] = window.rect!;
    // Under the row of tabs. A window without one has no address either.
    if (corner.y - top < 78) return;
    const at = { x: left + (again ? 95 : Math.min(420, width * 0.35)), y: top + 62 };
    await this.#go(sight, {
      act: "press",
      at: { x: (at.x - corner.x) / zoom, y: (at.y - corner.y) / zoom },
      hold: true,
    });
    return this.#lifts();
  }

  end() {
    this.#ended = true;
    this.#stay();
    if (this.#typing) clearTimeout(this.#typing.lift);
    this.hand.end();
  }
}
