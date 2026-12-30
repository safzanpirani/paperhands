// The windows of other programs: which one an act belongs to, and what lies above it. Asking for their ids, owners and
// frames needs no permission anywhere; macOS keeps their titles to itself, so there the frame has to do.
import type { Target } from "../protocol.ts";
import mac from "./windows-mac.ts";
import win from "./windows-win.ts";
import x11 from "./windows-x11.ts";

export interface Found {
  id: number;
  pid: number;
  title?: string;
  /** not minimised, not hidden, and not on another Space, desktop or workspace */
  seen: boolean;
  /** in the system's own pixels */
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface System {
  /** the ordinary windows, those in sight first, and of these the front one first */
  list(): Found[];
  /** The ids of what lies above this window, the nearest first; nothing when it is closed or out of sight. */
  above(id: number): number[] | undefined;
  /** whether it is still open, in sight or not */
  open(id: number): boolean;
  /** false when this screen shows see-through windows as black boxes, now */
  seeThrough?(): boolean;
  /** whether the system keeps our windows below those of this program */
  barred?(pid: number): boolean;
  /** our windows must be ordinary ones: a window manager puts them in their place, and keeps them off its panels */
  managed?: boolean;
  /** what kind of window ours say they are */
  type?: string;
  /** makes a window of ours one that can lie between others; without this it is one already */
  adopt?(own: number): void;
  /** puts a window of ours right above another one, or above all; without this Electron does it */
  put?(own: number, above: number): void;
}

/** Nothing here when the system does not tell. Then the hands lie above everything. */
export function system(): System | undefined {
  try {
    if (process.platform === "darwin") return mac();
    if (process.platform === "win32") return win();
    return x11();
  } catch (error) {
    console.error(`the hands lie above all windows: ${(error as Error).message}`);
  }
}

/** Two frames of one window differ a little: some count its shadow or its title bar. */
const NEAR = 160;
/** The same when we know that the program is the right one. */
const NEAR_OWN = 400;

/** The window that fits the description best, in sight or not. All places in the same unit. */
export function pick(windows: Found[], { id, pid, title, rect }: Target, x: number, y: number): Found | undefined {
  if (id) return windows.find((w) => w.id === id);
  if (pid === undefined && !title && !rect) return;
  const rate = (w: Found) => {
    const inside = x >= w.x - 10 && x <= w.x + w.width + 10 && y >= w.y - 10 && y <= w.y + w.height + 10;
    if (!inside || (pid !== undefined && w.pid !== pid)) return Infinity;
    // The title may be long, and the browser adds its name; a system that keeps titles secret has no say.
    const named = !title || w.title === undefined || w.title.includes(title.slice(0, 60));
    const far = rect ? Math.abs(w.x - rect[0]) + Math.abs(w.y - rect[1]) + Math.abs(w.width - rect[2]) + Math.abs(w.height - rect[3]) : 0;
    if (far > (pid === undefined ? NEAR : NEAR_OWN)) return Infinity;
    // Without its owner a window must fit by name and by place.
    if (pid === undefined && (!named || (!rect && w.title === undefined))) return Infinity;
    // Without a frame one that is in sight is more likely meant than one that is not.
    return far + (named ? 0 : 10_000) + (rect || w.seen ? 0 : 1000);
  };
  let [best, least]: [Found | undefined, number] = [undefined, Infinity];
  for (const w of windows) {
    const rated = rate(w);
    if (rated < least) [best, least] = [w, rated];
  }
  return best;
}

/** Above which window a hand belongs: its id, 0 for "above all" when nobody can tell, nothing when it is out of sight. */
export function under(windows: Found[], target: Target | undefined, x: number, y: number, wayland = false): Found | 0 | undefined {
  if (!target || (!target.id && target.pid === undefined && !target.title && !target.rect)) return 0;
  // Some window managers have no such list. An empty one says nothing about any window.
  if (!windows.length) return 0;
  const found = pick(windows, target, x, y);
  if (found) return found.seen ? found : undefined;
  if (target.id) return;
  // A program that speaks Wayland itself is in no list of ours. One that is there speaks X11, and its window is not here.
  if (wayland && target.pid !== undefined) return windows.some((w) => w.pid === target.pid) ? undefined : 0;
  // macOS keeps titles to itself: a title alone says nothing there.
  const told = target.pid !== undefined || target.rect || windows.some((w) => w.title !== undefined);
  return told ? undefined : 0;
}
