// Our own line to the browser, beside the agent's. It asks where things are; the agent never sees any of it.
import WebSocket from "ws";

export type Params = Record<string, any>;
export interface Message {
  id?: number;
  method?: string;
  params?: Params;
  sessionId?: string;
  result?: Params;
  error?: { message: string };
}

/** One of the worlds that share the elements of a page but not its scripts. */
export interface World {
  target: string;
  /** the page's own when missing */
  world?: number;
}

/** Longer than this, in milliseconds, no question may hold up the agent: the page is busy or shows a dialog. */
const SOON = 700;

export class Eye {
  readonly #line: WebSocket;
  #id = 0;
  readonly #asked = new Map<number, (m: Message) => void>();
  readonly #sessions = new Map<string, Promise<string>>();
  readonly #parents = new Map<string, string | undefined>();
  /** told when a tab shows another page, for tabs whose `Page` events are on */
  readonly navigated = new Set<(target: string) => void>();
  /** told when a new tab has opened, and by which page if one has opened it */
  readonly opened = new Set<(target: string, by?: string) => void>();
  readonly closed: Promise<void>;

  private constructor(
    line: WebSocket,
    readonly http?: string,
  ) {
    this.#line = line;
    line.on("message", (data) => this.#hear(JSON.parse(String(data))));
    this.closed = new Promise((resolve) => line.once("close", () => resolve()));
    void this.closed.then(() => {
      for (const answer of this.#asked.values())
        answer({ error: { message: "the browser has closed" } });
      this.#asked.clear();
    });
  }

  /** `http` is where the browser answers questions about its tabs, when it has such a place. */
  static async open(url: string, http?: string): Promise<Eye> {
    const eye = new Eye(await dial(url), http);
    await eye.ask("Target.setDiscoverTargets", { discover: true }, undefined, 5000).catch((e) => {
      eye.close();
      throw e;
    });
    return eye;
  }

  /** The tabs, the one that was in front last comes first. */
  async tabs(): Promise<string[]> {
    if (!this.http) return [];
    const list = await fetch(`${this.http}/json/list`, {
      signal: AbortSignal.timeout(SOON),
    });
    const all = (await list.json()) as { id: string; type: string }[];
    return all.filter((t) => t.type === "page").map((t) => t.id);
  }

  /** The page around a frame that has a process of its own. */
  async parent(frame: string): Promise<string | undefined> {
    if (this.#parents.has(frame)) return this.#parents.get(frame);
    const { targetInfo } = await this.ask("Target.getTargetInfo", { targetId: frame });
    let parent: string | undefined = targetInfo.parentId;
    if (!parent && targetInfo.type === "iframe" && this.http) {
      const list = await fetch(`${this.http}/json/list`, { signal: AbortSignal.timeout(SOON) });
      const all = (await list.json()) as { id: string; parentId?: string }[];
      parent = all.find((t) => t.id === frame)?.parentId;
    }
    this.#parents.set(frame, parent);
    return parent;
  }

  #hear(m: Message) {
    if (m.id !== undefined) {
      this.#asked.get(m.id)?.(m);
      return void this.#asked.delete(m.id);
    }
    if (m.method === "Target.targetCreated" && m.params?.targetInfo.type === "page") for (const tell of this.opened) tell(m.params.targetInfo.targetId, m.params.targetInfo.openerId);
    if (m.method === "Target.targetDestroyed") this.#parents.delete(m.params?.targetId);
    const gone = m.method === "Target.detachedFromTarget";
    if (!gone && (m.method !== "Page.frameNavigated" || m.params?.frame.parentId)) return;
    const own = gone ? m.params?.sessionId : m.sessionId;
    for (const [target, session] of this.#sessions)
      void session.then(
        (s) => {
          if (s !== own) return;
          if (gone) this.#sessions.delete(target);
          else for (const tell of this.navigated) tell(target);
        },
        () => {},
      );
  }

  /** Asks the browser. */
  ask(
    method: string,
    params: Params = {},
    sessionId?: string,
    patience = SOON,
  ): Promise<Params> {
    return new Promise((resolve, reject) => {
      const id = ++this.#id;
      const timer = setTimeout(() => {
        this.#asked.delete(id);
        reject(new Error(`${method}: no answer`));
      }, patience);
      this.#asked.set(id, (m) => {
        clearTimeout(timer);
        if (m.error) reject(new Error(`${method}: ${m.error.message}`));
        else resolve(m.result ?? {});
      });
      this.#line.send(JSON.stringify({ id, method, params, sessionId }), () => {});
    });
  }

  /** Asks one tab, or one frame that has a process of its own. */
  async at(target: string, method: string, params?: Params, patience = SOON) {
    let session = this.#sessions.get(target);
    if (!session) {
      session = this.ask("Target.attachToTarget", {
        targetId: target,
        flatten: true,
      }).then((r) => r.sessionId as string);
      this.#sessions.set(target, session);
      session.catch(() => this.#sessions.delete(target));
    }
    return this.ask(method, params, await session, patience);
  }

  /** Calls a function in one world of a page, waits for it and brings back what it returns. */
  async call<A extends unknown[], T>(
    { target, world }: World,
    code: (...args: A) => T,
    args: A,
    patience = SOON,
  ): Promise<Awaited<T>> {
    const { result, exceptionDetails } = await this.at(
      target,
      "Runtime.evaluate",
      {
        expression: `(${code})(${args.map((a) => JSON.stringify(a)).join(",")})`,
        contextId: world,
        returnByValue: true,
        awaitPromise: true,
        silent: true,
      },
      patience,
    );
    if (exceptionDetails)
      throw new Error(exceptionDetails.exception?.description ?? "failed");
    return result.value;
  }

  close() {
    this.#line.close();
  }
}

/** Opens a line to a browser. Pictures and downloads of pages make long messages. */
export async function dial(url: string): Promise<WebSocket> {
  const line = new WebSocket(url, {
    // Something can take the call and then say nothing: a tunnel to a computer that sleeps. A person's own Chrome says
    // nothing either until they have allowed it, so there is time for that.
    handshakeTimeout: 60_000,
    perMessageDeflate: false,
    maxPayload: 1 << 30,
  });
  await new Promise<void>((resolve, reject) => {
    line.once("open", resolve).once("error", reject);
  });
  line.on("error", () => {});
  return line;
}
