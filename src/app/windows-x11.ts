// X11, also under Wayland for programs that still speak X11: what the window manager says on the root window. This goes
// through xcb, which Chromium needs as well, so it is always there; and unlike Xlib it does not end the program when a
// window has closed in the meantime.
import { native } from "./native.ts";
import { sway } from "./sway.ts";
import type { Found, System } from "./windows.ts";

const OVERRIDE_REDIRECT = 1 << 9;
const SIBLING_AND_MODE = (1 << 5) | (1 << 6);
const MODE = 1 << 6;
const ANY = 0;
const VIEWABLE = 2;
const CLIENT_MESSAGE = 33;
const TO_MANAGER = (1 << 20) | (1 << 19);
const [ABOVE, BELOW] = [0, 1];

export default function x11(): System {
  const koffi = native();
  if (!process.env.DISPLAY) throw new Error("there is no X11 display");
  const xcb = koffi.load("libxcb.so.1");
  const Cookie = koffi.struct("Cookie", { sequence: "uint" });
  const Screens = koffi.struct("Screens", { data: "uint32_t *", rem: "int", index: "int" });
  // Not the one of libc: Electron brings its own malloc, also for the libraries it loads.
  const free = koffi.load(null).func("void free(void *)");
  const connect = xcb.func("void *xcb_connect(const char *, _Out_ int *)");
  const failed = xcb.func("int xcb_connection_has_error(void *)");
  const setup = xcb.func("void *xcb_get_setup(void *)");
  const screens = xcb.func("xcb_setup_roots_iterator", Screens, ["void *"]);
  const askAtom = xcb.func("xcb_intern_atom", Cookie, ["void *", "uint8_t", "uint16_t", "str"]);
  const askProperty = xcb.func("xcb_get_property", Cookie, ["void *", "uint8_t", "uint32_t", "uint32_t", "uint32_t", "uint32_t", "uint32_t"]);
  const valueOf = xcb.func("void *xcb_get_property_value(void *)");
  const lengthOf = xcb.func("int xcb_get_property_value_length(void *)");
  const askPlace = xcb.func("xcb_translate_coordinates", Cookie, ["void *", "uint32_t", "uint32_t", "int16_t", "int16_t"]);
  const askSize = xcb.func("xcb_get_geometry", Cookie, ["void *", "uint32_t"]);
  const askState = xcb.func("xcb_get_window_attributes", Cookie, ["void *", "uint32_t"]);

  const askTree = xcb.func("xcb_query_tree", Cookie, ["void *", "uint32_t"]);
  const change = xcb.func("xcb_change_window_attributes", Cookie, ["void *", "uint32_t", "uint32_t", "uint32_t *"]);
  const configure = xcb.func("xcb_configure_window", Cookie, ["void *", "uint32_t", "uint16_t", "uint32_t *"]);
  const send = xcb.func("xcb_send_event", Cookie, ["void *", "uint8_t", "uint32_t", "uint32_t", "void *"]);
  const askOwner = xcb.func("xcb_get_selection_owner", Cookie, ["void *", "uint32_t"]);
  const flush = xcb.func("int xcb_flush(void *)");

  const number = [0];
  const line = connect(null, number);
  if (failed(line)) throw new Error(`no answer from the X11 display ${process.env.DISPLAY}`);
  const root = koffi.decode(screens(setup(line)).data, "uint32_t") as number;

  /** Waits for one answer and hands it on; nothing when the window is gone. */
  const answer = (name: string) => {
    const reply = xcb.func(`${name}_reply`, "void *", ["void *", Cookie, koffi.out(koffi.pointer("void *"))]);
    return <T>(cookie: unknown, read: (reply: unknown) => T): T | undefined => {
      // Without a place for the error it would go to the event queue, which nobody reads.
      const error: unknown[] = [null];
      const got = reply(line, cookie, error);
      if (error[0]) free(error[0]);
      if (!got) return;
      try {
        return read(got);
      } finally {
        free(got);
      }
    };
  };
  const atomOf = answer("xcb_intern_atom");
  const propertyOf = answer("xcb_get_property");
  const placeOf = answer("xcb_translate_coordinates");
  const sizeOf = answer("xcb_get_geometry");
  const stateOf = answer("xcb_get_window_attributes");
  const treeOf = answer("xcb_query_tree");
  const ownerOf = answer("xcb_get_selection_owner");
  const atom = (name: string) => atomOf(askAtom(line, 0, name.length, name), (r) => koffi.decode(r, 8, "uint32_t") as number)!;
  const [STACK, PID, NAME, EXTENTS] = [atom("_NET_CLIENT_LIST_STACKING"), atom("_NET_WM_PID"), atom("_NET_WM_NAME"), atom("_NET_FRAME_EXTENTS")];
  // Whoever mixes the windows owns this name. Without him nothing is see-through on X11, and Chromium looks here too.
  const COMPOSITOR = atom(`_NET_WM_CM_S${number[0]}`);
  const seeThrough = () => ownerOf(askOwner(line, COMPOSITOR), (r) => koffi.decode(r, 8, "uint32_t") as number) !== 0;
  const numbers = (window: number, name: number) =>
    propertyOf(askProperty(line, 0, window, name, ANY, 0, 4096), (r) => {
      const n = lengthOf(r) >> 2;
      return n ? [...(koffi.decode(valueOf(r), koffi.array("uint32_t", n)) as Uint32Array)] : [];
    }) ?? [];
  const title = (window: number) =>
    propertyOf(askProperty(line, 0, window, NAME, ANY, 0, 256), (r) => {
      const n = lengthOf(r);
      return n ? Buffer.from(koffi.decode(valueOf(r), koffi.array("uint8_t", n)) as Uint8Array).toString() : "";
    });
  const mapped = (window: number) => stateOf(askState(line, window), (r) => koffi.decode(r, 26, "uint8_t") === VIEWABLE) ?? false;
  const [DESKTOP, CURRENT, STATE, HIDDEN] = [atom("_NET_WM_DESKTOP"), atom("_NET_CURRENT_DESKTOP"), atom("_NET_WM_STATE"), atom("_NET_WM_STATE_HIDDEN")];
  const EVERYWHERE = 0xffffffff;
  const shows = sway();
  const [manager] = numbers(root, atom("_NET_SUPPORTING_WM_CHECK"));
  const managerName = (manager && title(manager)) || "";
  /** With these, windows of other workspaces stay mapped, so they are asked for the workspace too. Others take such windows
   *  off the screen, and some have a workspace of its own on every screen: there the current one says nothing. */
  const keeps = /gnome shell|mutter|muffin|gala|kwin|compiz/i.test(managerName);
  const seen = (window: number) => {
    if (!mapped(window) || numbers(window, STATE).includes(HIDDEN) || shows?.(window) === false) return false;
    if (!keeps) return true;
    const [desktop] = numbers(window, DESKTOP);
    const [current] = numbers(root, CURRENT);
    return desktop === undefined || current === undefined || desktop === EVERYWHERE || desktop === current;
  };
  const look = (id: number): Found[] => {
    const place = placeOf(askPlace(line, id, root, 0, 0), (r) => [koffi.decode(r, 12, "int16_t") as number, koffi.decode(r, 14, "int16_t") as number] as const);
    const size = sizeOf(askSize(line, id), (r) => [koffi.decode(r, 16, "uint16_t") as number, koffi.decode(r, 18, "uint16_t") as number] as const);
    if (!place || !size) return [];
    const [left = 0, right = 0, top = 0, bottom = 0] = numbers(id, EXTENTS);
    return [{ id, pid: numbers(id, PID)[0] ?? 0, title: title(id), seen: seen(id), x: place[0] - left, y: place[1] - top, width: size[0] + left + right, height: size[1] + top + bottom }];
  };
  /** The windows right on the root, from the front to the back. A window manager wraps each program's window in one. */
  const tops = () =>
    treeOf(askTree(line, root), (r) => {
      const n = koffi.decode(r, 16, "uint16_t") as number;
      return n ? [...(koffi.decode(r, 32, koffi.array("uint32_t", n)) as Uint32Array)].reverse() : [];
    }) ?? [];
  const top = (window: number) => {
    for (let i = 0; i < 9; i++) {
      const parent = treeOf(askTree(line, window), (r) => koffi.decode(r, 12, "uint32_t") as number);
      if (!parent) return;
      if (parent === root) return window;
      window = parent;
    }
  };

  const list = () => numbers(root, STACK).reverse();
  const all = () => list().flatMap(look).sort((a, b) => Number(b.seen) - Number(a.seen));
  const open = (id: number) => list().includes(id);
  const ours = new Set<number>();
  // Under Wayland a compositor keeps every window that it does not manage above all others. These two can put a managed
  // one between two others; the rest (wlroots) cannot, and there the hands stay above everything.
  const name = process.env.WAYLAND_DISPLAY ? managerName : "";
  const gnome = /gnome shell|mutter/i.test(name);
  const managed = gnome || /kwin/i.test(name);
  if (managed) {
    const RESTACK = atom("_NET_RESTACK_WINDOW");
    const above = (id: number) => {
      const all = list();
      const at = all.indexOf(id);
      return at < 0 || !seen(id) ? undefined : all.slice(0, at).reverse().filter(seen);
    };
    return {
      managed,
      open,
      // GNOME leaves out of its dock and its overview what is a toolbar, and does not hear "no button in the taskbar".
      // KDE hides the toolbars of a program that is not in front.
      ...(gnome && { type: "toolbar" }),
      seeThrough,
      list: all,
      above,
      adopt: (own) => void ours.add(own),
      put(own, target) {
        if (!target) return;
        // GNOME takes "above" only from a window that lies lower, so a covered one goes below what covers it.
        const cover = above(target)?.find((id) => !ours.has(id));
        const event = Buffer.alloc(32);
        event.writeUInt8(CLIENT_MESSAGE, 0);
        event.writeUInt8(32, 1);
        new Uint32Array(event.buffer, event.byteOffset + 4, 5).set([own, RESTACK, 2, cover ?? target, cover ? BELOW : ABOVE]);
        send(line, 0, root, TO_MANAGER, event);
        flush(line);
      },
    };
  }

  return {
    seeThrough,
    open,
    list: all,
    above(id) {
      const own = seen(id) && top(id);
      if (!own) return;
      const all = tops();
      const at = all.indexOf(own);
      // It has closed since the question before.
      return at < 0 ? undefined : all.slice(0, at).reverse().filter(seen);
    },
    // Many window managers know only "to the front" (openbox, for one). So they never get to see our windows, and the
    // X server puts them where they belong.
    adopt(own) {
      change(line, own, OVERRIDE_REDIRECT, [1]);
      flush(line);
    },
    put(own, above) {
      const sibling = above && top(above);
      if (sibling) configure(line, own, SIBLING_AND_MODE, [sibling, 0]);
      else configure(line, own, MODE, [0]);
      flush(line);
    },
  };
}
