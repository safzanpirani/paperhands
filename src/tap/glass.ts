// The hand of one agent, drawn inside the page: for browsers whose window is somewhere else or nowhere.
import { readFile } from "node:fs/promises";
import type { Hello } from "../protocol.ts";
import type { Eye, World } from "./eye.ts";
import type { Glass } from "./glass-page.ts";
import type { Hand, Move } from "./hand.ts";
import type { Point, Sight } from "./place.ts";

export const COLOURS = ["blue", "coral", "yellow", "green", "kraft"];
/** Setting up a page takes a moment, and one without a graphics card draws slowly. */
const SETUP = 4000;
const LATE = 600;
/** said once: this browser has no WebGL */
let refused = false;
let drawing: Promise<string> | undefined;

declare const glass: Glass;

/** All hands inside pages, so that a picture for one agent shows no other's either. */
const all = new Set<GlassHand>();
/** how many pictures are being taken of each tab */
const pictures = new Map<string, number>();

/** The name of a hand that has gone is used again: its drawing is still in the page, and a page can only hold a few. */
function free(): string {
  const taken = new Set([...all].map((hand) => hand.name));
  for (let n = 1; ; n++) if (!taken.has(`paperhands ${n}`)) return `paperhands ${n}`;
}

export class GlassHand implements Hand {
  readonly outside = false;
  readonly name = free();
  readonly #look: { colour: string; name?: string };
  /** its world in each tab where it has been */
  readonly #worlds = new Map<string, World>();
  /** the tab it is in now */
  #tab?: World;
  /** worlds that are just being made, for each tab */
  readonly #coming = new Map<string, Promise<World>>();
  #ended = false;
  readonly #navigated;

  constructor(
    private readonly eye: Eye,
    hello: Hello,
  ) {
    this.#look = {
      colour: hello.colour ?? COLOURS[0]!,
      name: hello.name,
    };
    all.add(this);
    // On the next page it is ready before somebody asks for it.
    this.#navigated = (target: string) => {
      if (!this.#worlds.delete(target) || this.#tab?.target !== target) return;
      this.#tab = undefined;
      void this.#enter(target).catch(() => {});
    };
    eye.navigated.add(this.#navigated);
    void eye
      .tabs()
      .then(async ([tab]) => void (tab && (await this.#enter(tab))))
      .catch(() => {});
  }

  async #enter(target: string): Promise<World> {
    const known = this.#worlds.get(target);
    if (known) return known;
    let coming = this.#coming.get(target);
    if (!coming) this.#coming.set(target, (coming = this.#fold(target).finally(() => this.#coming.delete(target))));
    return coming;
  }

  async #fold(target: string): Promise<World> {
    drawing ??= readFile(new URL("./glass-page.js", import.meta.url), "utf8");
    await this.eye.at(target, "Page.enable");
    const made = await this.eye.at(target, "Page.createIsolatedWorld", { frameId: target, worldName: this.name });
    const world = { target, world: made.executionContextId as number };
    const expression = `if (!globalThis.glass) {${await drawing}}`;
    const { exceptionDetails } = await this.eye.at(
      target,
      "Runtime.evaluate",
      { expression, contextId: world.world, silent: true },
      SETUP,
    );
    if (exceptionDetails) {
      const why: string = exceptionDetails.exception?.description ?? "the page refused it";
      if (!refused) console.log(`No hand can be drawn inside the page: ${why.split("\n")[0]}`);
      refused = true;
      throw new Error(why);
    }
    this.#worlds.set(target, world);
    return world;
  }

  async go(sight: Sight, { at, ...move }: Move): Promise<boolean> {
    // A page that nobody can see does not draw either, and the address is not in the page.
    if (sight.hidden || at.y < 0) return false;
    for (let again = false; ; again = true)
      try {
        const tab = await this.#enter(sight.target);
        if (this.#ended) return false;
        if (this.#tab && this.#tab !== tab) this.#leave(this.#tab);
        this.#tab = tab;
        const step = { ...move, ...this.#onPage(sight, at), ...this.#look, veiled: pictures.has(sight.target) };
        await this.eye.call(tab, (s) => glass.go(s), [step], move.ms + LATE);
        return true;
      } catch (e) {
        // The page has just gone on to another address. When it is only busy, the hand is still in it and has to be
        // lifted, hidden and sent away.
        const gone = /context/i.test((e as Error).message);
        if (gone) {
          this.#worlds.delete(sight.target);
          this.#tab = undefined;
        }
        if (again || !gone) return false;
      }
  }

  #onPage = ({ shift }: Sight, { x, y }: Point): Point => ({ x: x + shift.x, y: y + shift.y });

  #leave(tab: World) {
    this.eye.call(tab, (colour) => void glass.go({ act: "bye", colour }), [this.#look.colour]).catch(() => {});
  }

  follow(sight: Sight, at: Point) {
    const { x, y } = this.#onPage(sight, at);
    if (this.#tab) this.eye.call(this.#tab, (x, y) => glass.follow(x, y), [x, y]).catch(() => {});
  }

  lift() {
    if (this.#tab) this.eye.call(this.#tab, () => glass.lift(), []).catch(() => {});
  }

  async hide(target: string) {
    // Asked anew each time: another agent's hand may have come between the two.
    const worlds = () => [...all].flatMap((hand) => (hand.eye === this.eye ? (hand.#worlds.get(target) ?? []) : []));
    const show = (on: boolean) =>
      Promise.all(worlds().map((world) => this.eye.call(world, (on) => glass.show(on), [on]).catch(() => {})));
    pictures.set(target, (pictures.get(target) ?? 0) + 1);
    await show(false);
    return () => {
      const left = pictures.get(target)! - 1;
      if (left) pictures.set(target, left);
      else {
        pictures.delete(target);
        void show(true);
      }
    };
  }

  end() {
    this.#ended = true;
    all.delete(this);
    this.eye.navigated.delete(this.#navigated);
    if (this.#tab) this.#leave(this.#tab);
  }
}
