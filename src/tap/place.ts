// Where a place in a page is on the screen, and what lies there.
import { setTimeout as sleep } from "node:timers/promises";
import type { Target } from "../protocol.ts";
import type { Eye } from "./eye.ts";
import type { Tabs } from "./tabs.ts";

export interface Point {
  x: number;
  y: number;
}

/** What a page says about itself and its window. Sizes of the page are its own pixels, the rest is in points. */
export interface View {
  w: number;
  h: number;
  /** the window */
  x: number;
  y: number;
  ow: number;
  oh: number;
  /** the last mouse event, seen from the corner of the window in points, and in the page */
  mouse?: { inWindow: Point; inPage: Point };
  title: string;
  hidden: boolean;
}

/** What a hand has to do with the thing under a place. */
export interface Thing {
  act: "press" | "toggle" | "grab";
  width: number;
}

/** The field that takes the letters now. */
export interface Field {
  x: number;
  y: number;
  width: number;
  letter: number;
  /** `plain` takes letters one by one, `rich` has an editor behind it, `none` takes no letters */
  text: "plain" | "rich" | "none";
}

/** A page as somebody sees it who sits before the screen. */
export interface Sight {
  /** the tab */
  target: string;
  view: View;
  /** the corner of what the window shows of the page, on the screen, and how many points one of its pixels has */
  corner: Point;
  zoom: number;
  /** how much of the page is to be seen, in its own pixels, and where that begins: a pinch shows only a part */
  size: { w: number; h: number };
  shift: Point;
  window: Target;
  /** nobody can see this page: it lies behind another tab, or its window is put away */
  hidden: boolean;
}

/** Runs in the page, in a world of its own. */
function view(): View {
  const own = globalThis as { paper?: Pick<View, "mouse"> & { size: string } };
  const size = () => {
    const { scale = 1, offsetLeft = 0, offsetTop = 0 } = visualViewport ?? {};
    return [innerWidth, innerHeight, outerWidth, outerHeight, scale, offsetLeft, offsetTop].join();
  };
  const paper = (own.paper ??= { size: "" });
  if (!paper.size) {
    paper.size = "?";
    // A page is not told where it lies in its window, but every mouse event knows both.
    const learn = (e: MouseEvent) => {
      if (!e.isTrusted) return;
      paper.mouse = {
        inWindow: { x: e.screenX - screenX, y: e.screenY - screenY },
        inPage: { x: e.clientX, y: e.clientY },
      };
      paper.size = size();
    };
    for (const kind of ["mousemove", "mousedown"] as const)
      addEventListener(kind, learn, { capture: true, passive: true });
  }
  return {
    w: innerWidth,
    h: innerHeight,
    x: screenX,
    y: screenY,
    ow: outerWidth,
    oh: outerHeight,
    mouse: paper.size === size() ? paper.mouse : undefined,
    title: document.title,
    hidden: document.visibilityState === "hidden",
  };
}

/** Runs in the page. */
function thing(x: number, y: number): Thing {
  let e = document.elementFromPoint(x, y);
  for (;;) {
    if (e?.shadowRoot) {
      const inner = e.shadowRoot.elementFromPoint(x, y);
      if (!inner || inner === e) break;
      e = inner;
    } else if (e instanceof HTMLIFrameElement && e.contentDocument) {
      const r = e.getBoundingClientRect();
      const { paddingLeft, paddingTop } = getComputedStyle(e);
      x -= r.x + e.clientLeft + parseFloat(paddingLeft);
      y -= r.y + e.clientTop + parseFloat(paddingTop);
      e = e.contentDocument.elementFromPoint(x, y);
    } else break;
  }
  const box =
    "input[type=checkbox],input[type=radio],[role=checkbox],[role=radio],[role=switch]";
  const label = e?.closest("label")?.control;
  const width = e?.getBoundingClientRect().width ?? 0;
  if (e?.closest(box) || label?.matches(box)) return { act: "toggle", width };
  const held =
    e?.closest("[draggable=true],input[type=range],[role=slider]") ||
    (e && /^(grab|move|all-scroll|\w+-resize)$/.test(getComputedStyle(e).cursor));
  return { act: held ? "grab" : "press", width };
}

/** Runs in the page: the element that has the focus and the end of its text, or the frame of another site that has it. */
function field(): Field | { frame: Point } | null {
  let e = document.activeElement;
  let [left, top] = [0, 0];
  for (;;) {
    if (e?.shadowRoot?.activeElement) e = e.shadowRoot.activeElement;
    else if (e instanceof HTMLIFrameElement) {
      const r = e.getBoundingClientRect();
      const { paddingLeft, paddingTop } = getComputedStyle(e);
      left += r.x + e.clientLeft + parseFloat(paddingLeft);
      top += r.y + e.clientTop + parseFloat(paddingTop);
      if (!e.contentDocument) return { frame: { x: left, y: top } };
      e = e.contentDocument.activeElement;
    } else break;
  }
  if (!e || e === e.ownerDocument.documentElement || e.tagName === "BODY") {
    // An editor may be the whole page.
    if (!(e as HTMLElement | null)?.isContentEditable) return null;
  }
  const [r, style] = [e!.getBoundingClientRect(), getComputedStyle(e!)];
  const pen = document.createElement("canvas").getContext("2d");
  if (pen) pen.font = style.font;
  const lines = "the quick brown fox jumps";
  const high = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.3;
  const kind = (e as HTMLInputElement).type;
  const plain =
    e!.tagName === "TEXTAREA" ||
    (e!.tagName === "INPUT" &&
      /^(text|search|email|url|tel|password)$/.test(kind));
  // Half of a number is another number, or none: "12." is empty to the page, and some pages write a 0 for that.
  const whole = kind === "number" || (e as HTMLElement).isContentEditable;
  return {
    x: left + r.x + r.width / 2,
    y: top + r.y + Math.min(r.height / 2, parseFloat(style.paddingTop) + high / 2),
    width: r.width,
    letter: pen ? pen.measureText(lines).width / lines.length : 7,
    text: plain ? "plain" : whole ? "rich" : "none",
  };
}

interface Bounds {
  left: number;
  top: number;
  width: number;
  height: number;
  windowState?: string;
}

/**
 * From the corner of a window to the corner of its page: the bars are above it, thin borders around it. On Linux the window
 * may count its shadow: 22 points at each side and 25 below with GNOME 46.
 */
export function inside(
  bounds: Bounds,
  view: Pick<View, "w" | "h" | "mouse">,
  zoom: number,
  widest = process.platform === "linux" ? 40 : 12,
): Point | undefined {
  if (view.mouse) {
    const { inWindow, inPage } = view.mouse;
    return { x: inWindow.x - inPage.x * zoom, y: inWindow.y - inPage.y * zoom };
  }
  const side = (bounds.width - view.w * zoom) / 2;
  const bars = bounds.height - view.h * zoom - side;
  // Otherwise the page has a size of its own (emulated), or something lies beside it.
  if (side > -1 && side <= widest && bars > -1 && bars < 260)
    return { x: Math.max(0, side), y: Math.max(0, bars) };
}

export class Places {
  readonly #eye: Eye;
  /** where the page begins in each window, for tabs whose page has a size of its own */
  readonly #corners = new Map<number, Point>();
  /** the tab that we have put in front, in each window; nobody knows any more once another one has opened */
  readonly #front = new Map<number, string>();
  #pid?: Promise<number | undefined>;

  /** With `reveal` a tab behind another one comes to the front of its window as soon as the agent does something there. */
  constructor(
    eye: Eye,
    private readonly reveal: boolean,
    private readonly tabs?: Tabs,
  ) {
    this.#eye = eye;
    eye.opened.add(() => this.#front.clear());
  }

  /** Calls one of the functions above in the page's other world, which the page cannot see. */
  async #call<A extends unknown[], T>(
    target: string,
    code: (...args: A) => T,
    ...args: A
  ): Promise<Awaited<T>> {
    for (let again = false; ; again = true) {
      // In the same document this gives back the same world. Its number is not worth keeping: the next page counts anew,
      // and there it may belong to a frame, or to the page itself.
      const made = await this.#eye.at(target, "Page.createIsolatedWorld", {
        frameId: target,
        worldName: "paperhands",
      });
      try {
        return await this.#eye.call({ target, world: made.executionContextId as number }, code, args);
      } catch (e) {
        // The page has gone on to another address.
        if (again || !/context/i.test((e as Error).message)) throw e;
      }
    }
  }

  async look(target: string): Promise<Sight> {
    this.#pid ??= this.#eye.ask("SystemInfo.getProcessInfo").then(
      (r) => r.processInfo?.find((p: { type: string }) => p.type === "browser")?.id,
      // Busy just now. The next act asks again.
      () => void (this.#pid = undefined),
    );
    const [seen, sizes, frame, pid] = await Promise.all([
      this.#call(target, view),
      this.#eye.at(target, "Page.getLayoutMetrics"),
      this.#eye.ask("Browser.getWindowForTarget", { targetId: target }).catch(() => undefined),
      this.#pid,
    ]);
    const { zoom = 1, scale = 1, offsetX = 0, offsetY = 0, clientWidth = seen.w, clientHeight = seen.h } = sizes.cssVisualViewport ?? {};
    const shift = { x: offsetX, y: offsetY };
    const id: number = frame?.windowId ?? 0;
    const bounds: Bounds = frame?.bounds?.width
      ? frame.bounds
      : { left: seen.x, top: seen.y, width: seen.ow, height: seen.oh };
    const { mouse } = seen;
    if (mouse) mouse.inPage = { x: (mouse.inPage.x - offsetX) * scale, y: (mouse.inPage.y - offsetY) * scale };
    const known = inside(bounds, seen, zoom);
    if (known) this.#corners.set(id, known);
    const at =
      known ?? this.#corners.get(id) ?? [...this.#corners.values()].at(-1) ?? { x: 0, y: 87 };
    const away = bounds.windowState === "minimized";
    const hidden = away || !(await this.#shows(target, id, seen.hidden));
    return {
      target,
      view: seen,
      corner: { x: bounds.left + at.x, y: bounds.top + at.y },
      zoom: zoom * scale,
      size: { w: clientWidth, h: clientHeight },
      shift,
      window: {
        pid,
        title: seen.title,
        rect: [bounds.left, bounds.top, bounds.width, bounds.height],
      },
      hidden,
    };
  }

  /**
   * Whether this tab is the one that its window shows, and with `reveal` makes it so. Tools tell every page that it is
   * visible, and a tab that has opened in the background is the latest one in the browser's list, so neither is proof.
   */
  async #shows(target: string, window: number, hidden: boolean): Promise<boolean> {
    const shown = await this.tabs?.shown(target);
    if (shown !== undefined && (shown || !this.reveal)) return shown;
    if (shown === false) {
      await this.tabs!.show(target);
      await sleep(120);
      return true;
    }
    const all = await Promise.all(
      (await this.#eye.tabs()).map(async (tab) => {
        const at = await this.#eye.ask("Browser.getWindowForTarget", { targetId: tab }).catch(() => undefined);
        return at?.windowId === window ? [tab] : [];
      }),
    );
    const beside = all.flat();
    const first = !hidden && (!beside.length || beside[0] === target);
    if (!this.reveal || (first && (beside.length < 2 || this.#front.get(window) === target))) return first;
    this.tabs?.door?.back();
    await this.#eye.ask("Target.activateTarget", { targetId: target });
    this.#front.set(window, target);
    await sleep(120);
    return true;
  }

  thing = ({ target, shift }: Sight, at: Point) => this.#call(target, thing, at.x + shift.x, at.y + shift.y);

  /** Where letters go now, in a tab or in a frame that has a process of its own. */
  async field(target: string): Promise<Field | undefined> {
    const own = await this.#call(target, field);
    if (!own || !("frame" in own)) return own ?? undefined;
    // Frames of other sites remember what had the focus in them, so only the place tells which one has it now.
    const { targetInfos } = await this.#eye.ask("Target.getTargets");
    for (const { targetId, type } of targetInfos) {
      if (type !== "iframe") continue;
      // One that is hidden has no place, and one may close just now.
      const parent = await this.#eye.parent(targetId).catch(() => undefined);
      const corner = parent === target ? await this.#corner(targetId, target).catch(() => undefined) : undefined;
      if (!corner || Math.hypot(corner.x - own.frame.x, corner.y - own.frame.y) > 2) continue;
      const inner = await this.field(targetId);
      if (inner) return { ...inner, x: inner.x + corner.x, y: inner.y + corner.y };
    }
  }

  /** Where a frame begins in the page around it. */
  async #corner(frame: string, parent: string): Promise<Point> {
    const { backendNodeId } = await this.#eye.at(parent, "DOM.getFrameOwner", { frameId: frame });
    const { model } = await this.#eye.at(parent, "DOM.getBoxModel", { backendNodeId });
    return { x: model.content[0], y: model.content[1] };
  }

  /** The tab a frame belongs to, and where in it the frame begins. A tab is its own. */
  async top(target: string): Promise<{ target: string; corner: Point }> {
    const corner = { x: 0, y: 0 };
    for (let depth = 0; depth < 8; depth++) {
      const parent = await this.#eye.parent(target);
      if (!parent) break;
      const at = await this.#corner(target, parent);
      corner.x += at.x;
      corner.y += at.y;
      target = parent;
    }
    return { target, corner };
  }
}

/** A place in the page, on the screen. */
export const onScreen = ({ corner, zoom }: Sight, { x, y }: Point): Point => ({
  x: corner.x + x * zoom,
  y: corner.y + y * zoom,
});
