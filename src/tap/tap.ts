// Sits in the DevTools line between an agent and its browser. Everything passes unchanged, but what the agent does
// to a page waits until its hand is there (moves.ts).
import {
  createServer,
  type IncomingMessage,
  request,
  type ServerResponse,
} from "node:http";
import { request as secure } from "node:https";
import type { Duplex } from "node:stream";
import { timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";
import { WebSocket, WebSocketServer } from "ws";
import type { Hello } from "../protocol.ts";
import { dial, type Eye, type Message, type Params } from "./eye.ts";
import { COLOURS, GlassHand } from "./glass.ts";
import { AnyHand, drawn, type Hand, ScreenHand } from "./hand.ts";
import { type Count, Moves } from "./moves.ts";
import type { Places } from "./place.ts";
import type { Tabs } from "./tabs.ts";
import { whose } from "../variables.ts";

/** A browser that answers. */
export interface Browser {
  /** its address, `http://127.0.0.1:9222`, or only the line of the whole browser */
  http?: string;
  ws: string;
  eye: Eye;
  places: Places;
  /** the tabs of a browser that we have started: they change without its window coming up */
  tabs?: Tabs;
  /** what it calls itself */
  version: string;
  startedByUs: boolean;
  /** this process has opened it, so it goes with this process */
  opened: boolean;
  /** the agents that have made the separate contexts in it */
  contexts: Map<string, Agent>;
  /** its windows are not on this screen, or nobody knows where: the hands are drawn inside the pages */
  inPage: boolean;
}

export interface Options {
  port: number;
  /** the browser, started when it does not run */
  browser: () => Promise<Browser>;
  /** the same, without starting it */
  running: () => Browser | undefined;
  /** Why that program cannot draw here, once this is known. */
  refused?(): string;
  /** Why the browser did not start the last time. */
  failed?(): string;
  /** the hands are drawn inside the pages, whatever browser comes */
  inPage?: boolean;
  /** Brings up the program that draws the hands, and says whether it had to. Rejects where it cannot run. */
  app: () => Promise<boolean>;
  hello: Partial<Hello>;
  fast: boolean;
  version: string;
  /** what the browser called itself last time, for an answer before it is there */
  known: string;
  /** a second address for tools in a container, behind a secret */
  listen?: { address: string; port: number; token: string };
  say: (line: string) => void;
  /** closes the browser that we have started, and ends */
  leave?: () => void;
}

interface Client {
  name: string;
  since: string;
}

/** An agent does not wait longer than this for the hands' program, in milliseconds: on a busy computer its first start
 *  takes half a minute, and until then the hand is drawn inside the page. */
const START = 8000;
/** Some tools give up when the first question has no answer after a second. */
const SOON = 700;
/** Bytes that may wait for an agent. */
const FULL = 32 << 20;
/** A new window on a busy computer, in milliseconds. */
const LONG = 30_000;
/** Our own questions on the agent's line have numbers that no agent gets to. */
const OWN = 1_900_000_000;

/** One agent: its line to us, and the same line on to the browser. */
class Agent {
  readonly #lanes = new Map<string, Message[]>();
  /** which tab or frame a session belongs to */
  readonly #targets = new Map<string, string>();
  readonly #answered = new Map<number, (m: Message) => void>();
  /** the numbers of our own questions that are still open */
  readonly #own = new Set<number>();
  /** the agent's own questions for a new context */
  readonly #making = new Set<number>();
  readonly #contexts: Map<string, Agent>;
  readonly #moves: Moves;
  #id = OWN;

  constructor(
    private readonly near: WebSocket,
    private readonly far: WebSocket,
    private readonly page: string | undefined,
    private readonly browser: Browser,
    hand: Hand,
    count: Count,
    fast: boolean,
  ) {
    const { places, contexts } = browser;
    this.#contexts = contexts;
    const target = (session?: string) => (session ? this.#targets.get(session) : page);
    this.#moves = new Moves(places, hand, target, { ask: this.#ask }, count, fast);
    near.on("message", (data) => this.#take(String(data)));
    far.on("message", (data) => this.#give(data as Buffer));
    near.on("close", () => {
      far.close();
      // Nobody is there any more for whom the rest would be done. What was hidden or held for an answer comes back now.
      for (const lane of this.#lanes.values()) lane.length = 0;
      for (const answered of this.#answered.values()) answered({ error: { message: "the agent has gone" } } as Message);
      this.#answered.clear();
    });
    far.on("close", () => near.close());
    near.on("error", () => far.close());
    void this.gone.then(() => this.#moves.end());
  }

  get gone() {
    return new Promise<void>((resolve) => void this.near.once("close", () => resolve()));
  }

  /** From the agent. Commands of one session stay in their order; other sessions do not wait. */
  #take(text: string) {
    let m: Message;
    try {
      m = JSON.parse(text);
    } catch {
      return this.far.send(text);
    }
    // Some tools say so when a command has no parameters.
    if (m.params === null) delete m.params;
    if (this.#keeps(m)) return;
    const key = m.sessionId ?? "";
    const lane = this.#lanes.get(key);
    if (lane) return void lane.push(m);
    if (!this.#moves.cares(m) && !this.#turns(m)) return this.far.send(text);
    const waiting = [m];
    this.#lanes.set(key, waiting);
    void this.#work(key, waiting);
  }

  /** The browser is not the agent's alone. What would end it for the others ends only this agent's line. */
  #keeps(m: Message): boolean {
    const { id, sessionId } = m;
    // The old way to speak to a tab: a message inside a message.
    let { method, params = {} } = m;
    for (let depth = 0; method === "Target.sendMessageToTarget" && depth < 4; depth++)
      try {
        ({ method, params = {} } = JSON.parse(params.message));
      } catch {
        return false;
      }
    const say = (said: object) => this.near.send(JSON.stringify({ id, ...said, sessionId }));
    if (method === "Browser.close" || method === "Browser.crash") {
      say({ result: {} });
      this.near.close();
      return true;
    }
    if (m.method === "Target.createBrowserContext") this.#making.add(id!);
    const owner = this.#contexts.get(params?.browserContextId);
    // What an agent has left behind may be cleared away by the next.
    const foreign = method === "Target.disposeBrowserContext" && owner !== this && (!owner || owner.near.readyState === WebSocket.OPEN);
    if (!foreign && method !== "Browser.crashGpuProcess") return false;
    say({ error: { code: -32000, message: `${method}: others work in this browser too` } });
    return true;
  }

  /** The tab that a command brings to the front, or "new". Its window shows it, and stays where the person has put it. */
  #turns({ method, params, sessionId }: Message): string | undefined {
    if (!this.browser.tabs) return;
    if (method === "Target.createTarget" && !params?.hidden) return "new";
    if (method === "Target.activateTarget") return params?.targetId;
    if (method === "Page.bringToFront") return sessionId ? this.#targets.get(sessionId) : this.page;
  }

  async #turn({ id, params = {}, sessionId }: Message, tab: string) {
    const tabs = this.browser.tabs!;
    let said: object;
    try {
      const target = tab === "new" ? await tabs.open((p) => this.#ask(sessionId, "Target.createTarget", p, LONG), params) : tab;
      // A new tab is there, whether its window shows it or not. A second try would open another.
      await tabs.show(target).catch((e) => {
        if (tab !== "new") throw e;
      });
      said = { result: tab === "new" ? { targetId: target } : {} };
    } catch (e) {
      said = { error: { code: -32000, message: (e as Error).message } };
    }
    this.near.send(JSON.stringify({ id, ...said, sessionId }));
  }

  async #work(key: string, lane: Message[]) {
    for (let m = lane.shift(); m; m = lane.shift()) {
      const tab = this.#turns(m);
      if (tab) {
        await this.#turn(m, tab);
        continue;
      }
      if (this.#moves.cares(m)) {
        const answered = await this.#moves.before(m);
        if (this.near.readyState !== WebSocket.OPEN) {
          answered?.();
          break;
        }
        if (answered) this.#answered.set(m.id!, answered);
      }
      if (this.far.readyState === WebSocket.OPEN) this.far.send(JSON.stringify(m));
    }
    this.#lanes.delete(key);
  }

  /** From the browser. Only the beginning is read: a message may be a picture of many megabytes. */
  #give(data: Buffer) {
    const start = data.toString("latin1", 0, 64);
    const id = Number(start.match(/^\{"id":(\d+)/)?.[1]);
    const own = this.#own.delete(id);
    const answered = this.#answered.get(id);
    if (answered) {
      this.#answered.delete(id);
      answered(own ? JSON.parse(String(data)) : {});
    }
    if (own) return;
    if (this.#making.delete(id)) {
      const { result } = JSON.parse(String(data)) as Message;
      if (result?.browserContextId) this.#contexts.set(result.browserContextId, this);
    }
    if (/^\{"method":"Target\.(at|de)tached/.test(start)) {
      const { method, params } = JSON.parse(String(data)) as Message;
      if (method === "Target.attachedToTarget") {
        const { sessionId, targetInfo, waitingForDebugger } = params!;
        this.#targets.set(sessionId, targetInfo.targetId);
        // Our hidden page looks like this to a tool that stops whatever opens. Not every tool lets a page go on that it does
        // not know, and each act of the agent would wait for it.
        if (waitingForDebugger && this.browser.tabs && targetInfo.type === "other" && !targetInfo.url) this.#ask(sessionId, "Runtime.runIfWaitingForDebugger", {}).catch(() => {});
      } else {
        this.#targets.delete(params!.sessionId);
        this.#moves.gone(params!.sessionId);
      }
    }
    // An agent that reads slowly lets the browser wait, not our memory grow.
    if (this.near.bufferedAmount > FULL) this.far.pause();
    this.near.send(data, { binary: false }, () => this.far.isPaused && this.near.bufferedAmount < FULL / 2 && this.far.resume());
  }

  #ask = (sessionId: string | undefined, method: string, params: Params, patience = 400) =>
    new Promise<Params>((resolve, reject) => {
      const id = ++this.#id;
      this.#own.add(id);
      const timer = setTimeout(() => {
        this.#answered.delete(id);
        reject(new Error(`${method}: no answer`));
      }, patience);
      this.#answered.set(id, (m) => {
        clearTimeout(timer);
        if (m.error) reject(new Error(m.error.message));
        else resolve(m.result ?? {});
      });
      this.far.send(JSON.stringify({ id, method, params, sessionId }));
    });
}

type Head = Pick<IncomingMessage, "headers">;
/** The same rule as Chrome's own: a page on the web must not get here under a name that points to this machine. */
export function allowed({ headers: { host = "", origin } }: Head, names = /^localhost$/) {
  const name = host.replace(/:\d+$/, "").replace(/^\[|\]$/g, "");
  return (isIP(name) > 0 || names.test(name)) && (!origin || origin.startsWith("devtools://"));
}

/** All that tools ask for. What changes something is never answered to a browser, and neither is a line. */
const READS = /^\/json(\/(list|version|protocol))?\/?$/;
const CHANGES = /^\/json\/(new\/?(\?.*)?|(activate|close)\/[\w-]+)$/;
const TURNS = /^\/json\/activate\/([\w-]+)$/;
const NEW = /^\/json\/new\/?\??(.*)$/;
const LINES = /^\/($|\?|devtools\/(browser(\/[\w-]*)?|page\/[\w-]+)$)/;
/** The person may look at this one. */
const STATUS = "/paperhands";
/** Ends us as Ctrl-C does. Windows has no signal for that: a program that ends another one there does it at once, and
 *  the browser would stay. */
const END = "/paperhands/end";

/**
 * Whether we answer at all. A page can open any address of ours without an Origin, so the headers that only a browser
 * writes count as well, and a path must be one that we know: `//elsewhere/` is another computer to `new URL`.
 */
export function answers(path: string, { headers }: Head, line = false): boolean {
  if (line) return LINES.test(path);
  const site = headers["sec-fetch-site"];
  if (site && site !== "none") return false;
  // ChromeDriver is built from a browser and says "none" and "empty" of itself.
  const visit = headers["sec-fetch-mode"] === "navigate" || (headers["sec-fetch-dest"] ?? "empty") !== "empty";
  return path === STATUS || (path === END && !visit && !site) || (READS.test(path) && !visit) || (CHANGES.test(path) && !visit && !site);
}

/** What a request asks for, and what every address in the answer begins with. Nothing when it may not ask. */
interface Asked {
  path: string;
  base: string;
}
type Gate = (req: IncomingMessage) => Asked | undefined;

const own: Gate = (req) => (allowed(req) ? { path: req.url!, base: req.headers.host! } : undefined);

/** From a container the address has other names and other neighbours, so it begins with a secret. */
export const guarded =
  (token: string): Gate =>
  (req) => {
    const [, given = "", ...rest] = req.url!.split("/");
    const [a, b] = [Buffer.from(given), Buffer.from(token)];
    if (a.length !== b.length || !timingSafeEqual(a, b)) return;
    if (!allowed(req, /^(localhost|host\.(docker|containers)\.internal)$/)) return;
    return { path: `/${rest.join("/")}`, base: `${req.headers.host}/${token}` };
  };

const VERSION = /^\/json\/version\/?$/;
/** The socket of one tab. Any other is that of the whole browser: its last word changes with each start, and some tools
 *  leave it out. */
const TAB = /^\/devtools\/page\/([\w-]+)$/;
/** A browser that got this far must not make a page of it. */
const PLAIN = { "x-content-type-options": "nosniff", "cross-origin-resource-policy": "same-origin", "cache-control": "no-store" };

const read = (from: IncomingMessage) =>
  new Promise<Buffer>((resolve, reject) => {
    const parts: Buffer[] = [];
    from.on("data", (part) => parts.push(part));
    from.on("end", () => resolve(Buffer.concat(parts))).on("error", reject);
  });

/** Asks the browser what we were asked, and lets every address in the answer point to us. */
async function pass({ http }: Browser, { path, base }: Asked, req: IncomingMessage, res: ServerResponse, pick?: (all: { id: string }[]) => unknown) {
  const [name, ...query] = path.split("?");
  const url = new URL(http!);
  url.pathname = name!;
  url.search = query.join("?");
  if (url.origin !== new URL(http!).origin) throw new Error("not an address of the browser");
  const go = url.protocol === "https:" ? secure : request;
  const answer = await new Promise<IncomingMessage>((resolve, reject) =>
    go(url, { method: pick ? "GET" : req.method }, resolve).once("error", reject).end(),
  );
  const type = answer.headers["content-type"]?.startsWith("application/json") ? "application/json; charset=UTF-8" : "text/plain";
  const said = String(await read(answer));
  const body = Buffer.from(
    (pick ? JSON.stringify(pick(JSON.parse(said))) : said)
      .replace(/wss?:\/\/[^/"]+\//g, `ws://${base}/`)
      .replace(/([?&])wss?=[^/"&]+\//g, `$1ws=${base}/`),
  );
  res.writeHead(answer.statusCode ?? 502, {
    ...PLAIN,
    "content-type": type,
    "content-length": body.length,
  });
  res.end(body);
}

/** The same answers for a browser that has only one line and no pages of its own. */
async function answer({ eye }: Browser, { path }: Asked, _: IncomingMessage, res: ServerResponse) {
  let said: unknown;
  if (/^\/json(\/list)?\/?$/.test(path)) {
    const { targetInfos } = await eye.ask("Target.getTargets");
    said = targetInfos
      .filter((t: Params) => t.type === "page")
      .map(({ targetId, ...t }: Params) => ({ id: targetId, type: t.type, title: t.title, url: t.url }));
  } else return void res.writeHead(404, PLAIN).end();
  json(res, said);
}

function json(res: ServerResponse, said: unknown) {
  res.writeHead(200, { ...PLAIN, "content-type": "application/json; charset=UTF-8" });
  res.end(JSON.stringify(said));
}

/** Opens the port. Rejects when somebody else has it. */
export async function serve(options: Options): Promise<void> {
  const { browser, running, app, hello, fast, say } = options;
  const clients = new Set<Client>();
  const count: Count = { with: 0, without: 0 };
  const hands = new Set<Hand>();
  let agents = 0;
  /** why no hand can lie on the screen, for the log and for /paperhands */
  let why = "";
  const tell = (now = "") => {
    if (why !== now) say(now ? `The hand is drawn inside the page: ${now}` : "The hand is on the screen again");
    why = now;
  };

  async function status() {
    const now = running();
    const outside = await drawn();
    const inPage = options.inPage || now?.inPage || [...hands].some((hand) => !hand.outside) || (!outside && !!options.refused?.());
    return {
      version: options.version,
      whose: whose(),
      pid: process.pid,
      chrome: { connected: !!now, version: now?.version, startedByUs: now?.startedByUs ?? false, failed: (!now && options.failed?.()) || undefined },
      drawn: inPage ? "in the page" : "on the screen",
      why: why || (!outside && options.refused?.()) || undefined,
      hands: inPage || outside,
      clients: [...clients],
      presses: count.with + count.without,
      inputs: { withHand: count.with, withoutHand: count.without },
      fast,
      last: count.last,
    };
  }

  async function ask(gate: Gate, req: IncomingMessage, res: ServerResponse) {
    const asked = gate(req);
    const text = { ...PLAIN, "content-type": "text/plain" };
    if (!asked || !answers(asked.path, req) || !/^(GET|HEAD|PUT)$/.test(req.method!))
      return void res.writeHead(403, text).end("only for programs on this computer\n");
    try {
      if (asked.path === STATUS) return json(res, await status());
      if (asked.path === END) {
        if (req.method !== "PUT" || gate !== own) return void res.writeHead(403, text).end();
        json(res, {});
        return void options.leave?.();
      }
      const coming = browser();
      if (VERSION.test(asked.path)) {
        const now = await Promise.race([coming, sleep(SOON)]);
        coming.catch(() => {});
        if (!now?.http) {
          const Browser = now?.version ?? options.known;
          const webSocketDebuggerUrl = `ws://${asked.base}/devtools/browser/paperhands`;
          return json(res, { Browser, "Protocol-Version": "1.3", webSocketDebuggerUrl });
        }
      }
      const now = await coming;
      const { tabs, eye } = now;
      const [, turned] = asked.path.match(TURNS) ?? [];
      if (tabs && turned) {
        await tabs.show(turned);
        return void res.writeHead(200, text).end("Target activated");
      }
      const [, url] = (req.method === "PUT" && asked.path.match(NEW)) || [];
      if (tabs && url !== undefined) {
        const open = (params: Params) => eye.ask("Target.createTarget", params, undefined, LONG);
        const target = await tabs.open(open, { url: decodeURIComponent(url) || "about:blank" });
        await tabs.show(target).catch(() => {});
        return await pass(now, { ...asked, path: "/json/list" }, req, res, (all) => all.find((t) => t.id === target));
      }
      await (now.http ? pass : answer)(now, asked, req, res);
    } catch (e) {
      if (!res.headersSent) res.writeHead(502, text);
      res.end(`${(e as Error).message}\n`);
    }
  }

  const lines = new WebSocketServer({ noServer: true, perMessageDeflate: false, maxPayload: 1 << 30 });
  async function join(gate: Gate, req: IncomingMessage, socket: Duplex, head: Buffer) {
    socket.on("error", () => socket.destroy());
    const asked = gate(req);
    if (!asked || !answers(asked.path, req, true)) return void socket.end("HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n");
    try {
      const came = Date.now();
      const now = await browser();
      const up = !now.inPage && app().then(
        () => true,
        (e: Error) => {
          tell(e.message);
          return false;
        },
      );
      // Where no hand could lie a moment ago, the next agent need not wait to hear it again. Tools give a line ten seconds
      // to open, and the browser has had its share of them.
      const wait = Math.max(SOON, (why ? SOON : START) - (Date.now() - came));
      const there = await Promise.race([up, sleep(wait, false)]);
      const page = asked.path.match(TAB)?.[1];
      const far = await dial(page && now.http ? `${now.http.replace(/^http/, "ws")}/devtools/page/${page}` : now.ws);
      // What the browser says before the agent listens must not get lost.
      far.pause();
      // An agent that has given up meanwhile leaves nothing behind.
      if (socket.destroyed || !socket.writable) return far.close();
      socket.once("close", () => far.close());
      lines.handleUpgrade(req, socket, head, (near) => {
        const name = /^[\w.-]+/.exec(req.headers["user-agent"] ?? "")?.[0] ?? "agent";
        const own = { agent: `tap-${process.pid}-${++agents}`, ...hello };
        // It keeps its colour when it comes back into the page.
        const inside = { ...own, colour: hello.colour ?? COLOURS[(agents - 1) % COLOURS.length] };
        const glass = () => new GlassHand(now.eye, inside);
        const hand = now.inPage ? glass() : new AnyHand(new ScreenHand(own), glass, app, there, tell);
        const agent = new Agent(near, far, page, now, hand, count, fast);
        const client = { name, since: new Date().toISOString() };
        clients.add(client);
        hands.add(hand);
        say(`${name} is connected`);
        void agent.gone.then(() => {
          clients.delete(client);
          hands.delete(hand);
          say(`${name} has gone`);
        });
        far.resume();
      });
    } catch (e) {
      say(`no line to the browser: ${(e as Error).message}`);
      socket.end("HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\n\r\n");
    }
  }

  async function open(gate: Gate, port: number, address: string) {
    const server = createServer((req, res) => ask(gate, req, res));
    server.on("upgrade", (req, socket, head) => join(gate, req, socket, head));
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject).listen(port, address, resolve);
    });
  }
  await open(own, options.port, "127.0.0.1");
  const { listen } = options;
  if (listen) await open(guarded(listen.token), listen.port, listen.address);
}
