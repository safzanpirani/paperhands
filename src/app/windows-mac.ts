// macOS: CGWindowList. Nothing of this asks for Screen Recording, as long as nobody reads titles.
import { native } from "./native.ts";
import type { Found, System } from "./windows.ts";

const ON_SCREEN = 1;
const NO_DESKTOP = 16;
const ALL = 0;
const INT32 = 3;
const UTF8 = 0x08000100;

export default function mac(): System {
  const koffi = native();
  const cf = koffi.load("/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation");
  const cg = koffi.load("/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics");
  const release = cf.func("void CFRelease(void *)");
  const count = cf.func("intptr_t CFArrayGetCount(void *)");
  const at = cf.func("void *CFArrayGetValueAtIndex(void *, intptr_t)");
  const number = cf.func("intptr_t CFArrayGetValueAtIndex(void *, intptr_t)");
  const value = cf.func("void *CFDictionaryGetValue(void *, void *)");
  const text = cf.func("void *CFStringCreateWithCString(void *, const char *, uint32_t)");
  const int = cf.func("bool CFNumberGetValue(void *, intptr_t, _Out_ int32_t *)");
  const Frame = koffi.struct({ x: "double", y: "double", width: "double", height: "double" });
  const frame = cg.func("CGRectMakeWithDictionaryRepresentation", "bool", ["void *", koffi.out(koffi.pointer(Frame))]);
  const info = cg.func("void *CGWindowListCopyWindowInfo(uint32_t, uint32_t)");
  const ids = cg.func("void *CGWindowListCreate(uint32_t, uint32_t)");
  const truth = cf.func("bool CFBooleanGetValue(void *)");
  const key = (name: string) => text(null, name, UTF8);
  const [NUMBER, OWNER, LAYER, BOUNDS, SEEN] = [key("kCGWindowNumber"), key("kCGWindowOwnerPID"), key("kCGWindowLayer"), key("kCGWindowBounds"), key("kCGWindowIsOnscreen")];
  const out = [0];
  const read = (window: unknown, name: unknown) => (int(value(window, name), INT32, out), out[0]!);

  return {
    list() {
      const all = info(ALL | NO_DESKTOP, 0);
      if (!all) return [];
      const found: Found[] = [];
      for (let i = 0, n = Number(count(all)); i < n; i++) {
        const window = at(all, i);
        // Menus, notices and the Dock have layers of their own.
        if (read(window, LAYER) !== 0) continue;
        const place = {} as Pick<Found, "x" | "y" | "width" | "height">;
        frame(value(window, BOUNDS), place);
        // It leaves the key out for windows of other Spaces, and for those that are minimised or hidden.
        const seen = value(window, SEEN);
        found.push({ id: read(window, NUMBER), pid: read(window, OWNER), seen: !!seen && truth(seen), ...place });
      }
      release(all);
      return found.sort((a, b) => Number(b.seen) - Number(a.seen));
    },
    open(id) {
      const all = ids(ALL, 0);
      if (!all) return false;
      let there = false;
      for (let i = 0, n = Number(count(all)); i < n && !there; i++) there = Number(number(all, i)) === id;
      release(all);
      return there;
    },
    above(id) {
      const all = ids(ON_SCREEN, 0);
      if (!all) return;
      const over: number[] = [];
      let there = false;
      for (let i = 0, n = Number(count(all)); i < n && !there; i++) {
        const other = Number(number(all, i));
        if (other === id) there = true;
        else over.push(other);
      }
      release(all);
      return there ? over.reverse() : undefined;
    },
  };
}
