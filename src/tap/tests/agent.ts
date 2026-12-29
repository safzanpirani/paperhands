// An agent that speaks the plain protocol through `paperhands chrome` to a headless Chrome with the page of page.ts.
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { type AddressInfo, createServer, type Server } from "node:net";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { Eye, type Params } from "../eye.ts";
import { open } from "./page.ts";

export interface Seen {
  kind: string;
  name: string;
  time: number;
  x: number;
  y: number;
  value?: string;
  box: [number, number, number, number];
}
export interface Place {
  x: number;
  y: number;
}

export async function until<T>(what: () => Promise<T | undefined | false> | T | undefined | false): Promise<T> {
  for (let i = 0; i < 300; i++) {
    const got = await Promise.resolve(what()).catch(() => undefined);
    if (got) return got;
    await Bun.sleep(50);
  }
  throw new Error("it did not happen");
}

/** A port that nobody has. */
export async function free(): Promise<number> {
  const server = createServer();
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  const { port } = server.address() as AddressInfo;
  await new Promise((done) => server.close(done));
  return port;
}

/** Where the hands listen: a socket in this folder, or on Windows a pipe that has its name. */
export const socketIn = (dir: string) => (process.platform === "win32" ? `\\\\.\\pipe\\${basename(dir)}` : join(dir, "sock"));

export class Agent {
  line!: Eye;
  tab!: string;
  #page!: Awaited<ReturnType<typeof open>>;
  #tap!: Bun.Subprocess;

  private constructor(
    readonly port: number,
    /** where the socket of the app and the profile of the browser are */
    readonly dir: string,
  ) {}

  static async start(args: string[] = [], app?: Server): Promise<Agent> {
    const agent = new Agent(await free(), await mkdtemp(join(tmpdir(), "paperhands-")));
    await new Promise<void>((ready) => (app ? app.listen(socketIn(agent.dir), ready) : ready()));
    agent.#page = await open();
    agent.#tap = agent.run(["about:blank", "--headless", ...args]);
    await agent.connect();
    await agent.at("Page.navigate", { url: agent.#page.url });
    await until(() => agent.read<boolean>("document.readyState === 'complete' && !!globalThis.go"));
    return agent;
  }

  get http() {
    return `http://127.0.0.1:${this.port}`;
  }

  /** `paperhands chrome` */
  run(args: string[], port = this.port) {
    const code = `import(${JSON.stringify(new URL("../../../dist/tap/main.js", import.meta.url))}).then((m) => m.run(process.argv.slice(1)))`;
    return Bun.spawn(["node", "-e", code, "--", ...args, "--port", String(port)], {
      env: { ...process.env, PAPERHANDS_SOCKET: socketIn(this.dir), PAPERHANDS_PROFILE: join(this.dir, "chrome") },
      stdout: "inherit",
      stderr: "inherit",
    });
  }

  /** Our own line to the browser, past the proxy. */
  async past(): Promise<Eye> {
    const [port, path] = (await readFile(join(this.dir, "chrome/DevToolsActivePort"), "utf8")).split("\n");
    return Eye.open(`ws://127.0.0.1:${port}${path}`);
  }

  async connect() {
    const { webSocketDebuggerUrl: ws } = await until(async () => {
      const said = await fetch(`${this.http}/json/version`);
      return (await said.json()) as { webSocketDebuggerUrl: string };
    });
    const { pid } = (await (await fetch(`${this.http}/paperhands`)).json()) as { pid: number };
    if (pid !== this.#tap.pid) throw new Error(`port ${this.port} belongs to somebody else`);
    this.line = await Eye.open(ws, this.http);
    [this.tab] = (await this.line.tabs()) as [string];
    return ws;
  }

  at = (method: string, params: Params, target = this.tab) => this.line.at(target, method, params, 5000);

  /** Reads something in the page. */
  async read<T>(expression: string, target = this.tab): Promise<T> {
    const { result } = await this.at("Runtime.evaluate", { expression, returnByValue: true }, target);
    return result.value;
  }

  middle = (selector: string, target = this.tab) =>
    this.read<Place>(
      `(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`,
      target,
    );

  /** What came to one element, as the page wrote it down. */
  async seen(name: string, kind: string) {
    return (await this.read<Seen[]>("seen")).filter((s) => s.name === name && s.kind === kind);
  }

  mouse = (type: string, place: Place, more: Params = {}, target = this.tab) =>
    this.at("Input.dispatchMouseEvent", { type, ...place, button: "left", clickCount: 1, ...more }, target);

  /** As Playwright does it: three commands at once. */
  click = (place: Place, target = this.tab) =>
    Promise.all([
      this.mouse("mouseMoved", place, { button: "none" }, target),
      this.mouse("mousePressed", place, {}, target),
      this.mouse("mouseReleased", place, {}, target),
    ]);

  /** Ends a `paperhands chrome`. A signal would end it at once on Windows, and its Chrome would stay. */
  async end(line: Bun.Subprocess, port = this.port) {
    if (process.platform === "win32") await fetch(`http://127.0.0.1:${port}/paperhands/end`, { method: "PUT" }).catch(() => line.kill());
    else line.kill();
    return line.exited;
  }

  async stop() {
    await this.end(this.#tap);
    this.#page.close();
    // Chrome writes into its profile until the very end, and Windows keeps files that are open.
    await until(() => rm(this.dir, { recursive: true, force: true }).then(() => true));
  }
}
