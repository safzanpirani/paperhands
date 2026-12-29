// Shows another tab in its window without that window coming up. `Target.activateTarget`, `Page.bringToFront` and a new
// tab take the whole browser in front of what the person looks at and types into. `chrome.tabs.update` turns only the
// tab, and every Chromium has a page that may call it: its own viewer for PDF files. It is open where nobody sees it.
import { setTimeout as sleep } from "node:timers/promises";
import type { Door } from "./door.ts";
import type { Eye, Params } from "./eye.ts";

const VIEWER = "chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai/";
/** Older ones know no hidden tabs and would show it. */
const SINCE = 140;

/** A tab as extensions see it. */
interface Tab {
  id: number;
  windowId: number;
  active: boolean;
  lastAccessed: number;
}
declare const chrome: { tabs: { query(what: object): Promise<Tab[]>; update(id: number, to: object): Promise<Tab> } };

export class Tabs {
  /** our hidden page in each separate context that the agents have made; the browser's own has no name */
  readonly #pages = new Map<string | undefined, Promise<string>>();
  readonly #viewer: string;
  #can: boolean;
  /** gives the front back when a tab has come up all the same (macOS) */
  door?: Door;
  /** tabs that agents are just opening */
  #making = 0;

  constructor(
    private readonly eye: Eye,
    version: string,
  ) {
    // Edge has put it elsewhere (159).
    this.#viewer = `${VIEWER}${version.startsWith("Edg/") ? "edge_pdf/" : ""}index.html`;
    this.#can = Number(version.match(/\/(\d+)/)?.[1]) >= SINCE;
    // One that a page has opened. Nobody can keep the browser from coming up for it. The person opens tabs too, and stays.
    eye.opened.add((_, page) => void (!page || this.#making || this.door?.back()));
    // Before the first agent comes: some tools stop everything that opens after them.
    if (this.#can) void this.#page(undefined).catch(() => {});
  }

  /** Runs a command that opens a tab, so that the window does not come up. The tab is behind the others until `show`. */
  async open(ask: (params: Params) => Promise<Params>, { background: _, focus: __, ...params }: Params): Promise<string> {
    this.#making++;
    try {
      return (await ask({ ...params, focus: false })).targetId;
    } finally {
      this.#making--;
    }
  }

  /** Whether its window shows this tab, or nothing when nobody can tell. */
  shown = async (target: string) => (await this.#find(target).catch(() => undefined))?.tab.active;

  async show(target: string): Promise<void> {
    const found = await this.#find(target).catch(() => undefined);
    if (found?.tab.active) return;
    if (found && (await this.#run(found.context, (id: number) => chrome.tabs.update(id, { active: true }), found.tab.id).catch(() => undefined))) return;
    this.door?.back();
    await this.eye.ask("Target.activateTarget", { targetId: target }, undefined, 30_000);
  }

  async #find(target: string): Promise<{ tab: Tab; context?: string } | undefined> {
    if (!this.#can) return;
    // A tab that opens or closes just now may be in one list and not yet in the other.
    for (let i = 0; i < 4; i++) {
      const found = await this.#compare(target);
      if (found) return found;
      await sleep(50);
    }
  }

  async #compare(target: string): Promise<{ tab: Tab; context?: string } | undefined> {
    const windowOf = (targetId: string) =>
      this.eye.ask("Browser.getWindowForTarget", { targetId }).then((r) => r.windowId as number, () => undefined);
    const [{ targetInfo }, { browserContextIds }, targets, window] = await Promise.all([
      this.eye.ask("Target.getTargetInfo", { targetId: target }),
      this.eye.ask("Target.getBrowserContexts"),
      this.eye.tabs(),
      windowOf(target),
    ]);
    const context: string | undefined = browserContextIds.find((id: string) => id === targetInfo.browserContextId);
    const [beside, windows] = await Promise.all([
      this.#run(context, (windowId) => chrome.tabs.query({ windowId }), window),
      Promise.all(targets.map(windowOf)),
    ]);
    // Nothing names a tab in both lists. But both know when each one was last in front, and ours is sorted by that.
    const row = targets.filter((_, i) => windows[i] === window);
    const tab = beside.sort((a, b) => b.lastAccessed - a.lastAccessed)[row.indexOf(target)];
    return tab && row.length === beside.length ? { tab, context } : undefined;
  }

  async #run<A extends unknown[], T>(context: string | undefined, code: (...args: A) => T, ...args: A): Promise<Awaited<T>> {
    const target = await this.#page(context);
    try {
      return await this.eye.call({ target }, code, args);
    } catch (e) {
      this.#pages.delete(context);
      throw e;
    }
  }

  #page(context: string | undefined): Promise<string> {
    let page = this.#pages.get(context);
    if (!page) {
      page = this.#open(context);
      this.#pages.set(context, page);
      page.catch(() => this.#pages.delete(context));
    }
    return page;
  }

  /** A separate context goes without a word, and Chrome ends itself when a page of ours is still in it a minute later. */
  #leaves(context: string, targetId: string) {
    const watch = setInterval(async () => {
      const all = await this.eye.ask("Target.getBrowserContexts").catch(() => undefined);
      if (!all || all.browserContextIds.includes(context)) return;
      clearInterval(watch);
      this.#pages.delete(context);
      await this.eye.ask("Target.closeTarget", { targetId }).catch(() => {});
    }, 5000);
    watch.unref();
    void this.eye.closed.then(() => clearInterval(watch));
  }

  async #open(browserContextId: string | undefined): Promise<string> {
    const { targetId } = await this.eye.ask("Target.createTarget", { url: this.#viewer, hidden: true, browserContextId }, undefined, 5000);
    if (browserContextId) this.#leaves(browserContextId, targetId);
    const ready = async () => {
      for (const end = Date.now() + 3000; typeof chrome.tabs?.update !== "function"; ) {
        if (Date.now() > end) throw new Error(location.href === "about:blank" ? "the viewer is still on its way" : "no tabs here");
        await new Promise((go) => setTimeout(go, 20));
      }
    };
    // Its first moments belong to an empty page.
    for (let again = 0; ; again++)
      try {
        await this.eye.call({ target: targetId }, ready, [], 4000);
        return targetId;
      } catch (e) {
        if (again < 3 && /context|navigated/i.test((e as Error).message)) continue;
        await this.eye.ask("Target.closeTarget", { targetId }).catch(() => {});
        // Another kind of browser, or a rule that forbids its viewer. Whoever acts must not wait for it each time.
        if (/no tabs here/.test((e as Error).message)) this.#can = false;
        throw e;
      }
  }
}
