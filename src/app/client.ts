// The hand of one agent, seen from the agent's side. Nothing here ever fails or waits for long: without hands the
// work goes on without them.
import type { Socket } from "node:net";
import { type Act, dial, type Hello, type Line, PATIENCE } from "../protocol.ts";

const reach = (): Promise<Socket | undefined> =>
  new Promise((resolve) => {
    const line = dial();
    line.once("connect", () => resolve(line)).once("error", () => resolve(undefined));
  });

export class Hand {
  /** why there is no hand, once there is none */
  off?: string;
  #line?: Socket;
  #arrived: (() => void)[] = [];

  /** Connects to the hands. `start` is called when nobody answers, and then gets some seconds to bring them up. */
  static async open(hello: Hello, start?: () => unknown, seconds = 15): Promise<Hand> {
    const hand = new Hand();
    let line = await reach();
    if (!line && start) {
      try {
        await start();
        for (const end = Date.now() + seconds * 1000; !line && Date.now() < end; line = await reach()) await new Promise((go) => setTimeout(go, 60));
      } catch (error) {
        hand.#stop((error as Error).message);
      }
    }
    if (!line) hand.#stop("the hands do not run");
    else {
      hand.#line = line;
      // A program that has nothing else to do does not stay for its hand.
      line.unref();
      line.on("data", (bytes: Buffer) => {
        for (const _ of bytes) hand.#arrived.shift()?.();
      });
      line.on("error", () => {}).once("close", () => hand.#stop("the hands stopped"));
      hand.#say(hello);
    }
    return hand;
  }

  /** Comes back when the hand has arrived, or without it when that takes too long. */
  async go(act: Act): Promise<void> {
    if (this.off) return;
    let timer: NodeJS.Timeout | undefined;
    await new Promise<void>((resolve) => {
      this.#arrived.push(resolve);
      this.#say(act);
      timer = setTimeout(() => this.#stop("the hand did not come in time"), act.ms + PATIENCE);
    });
    clearTimeout(timer);
  }

  /** The finger comes up: the page has answered. */
  lift() {
    this.#say({ lift: true });
  }

  /** What it holds is here now. */
  follow(x: number, y: number) {
    this.#say({ follow: [x, y] });
  }

  end() {
    this.#line?.end();
  }

  #say(what: Line) {
    if (!this.off) this.#line?.write(`${JSON.stringify(what)}\n`);
  }

  #stop(why: string) {
    this.off ??= why;
    this.#line?.destroy();
    for (const done of this.#arrived.splice(0)) done();
  }
}
