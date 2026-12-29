// Windows: user32. Windows of other desktops and sleeping store apps are "cloaked": there, but not to be seen.
import { native } from "./native.ts";
import type { Found, System } from "./windows.ts";

const PREVIOUS = 3;
const CLOAKED = 14;
const REMOTE_SESSION = 0x1000;
const QUERY_LIMITED = 0x1000;
const TOKEN_QUERY = 8;
const ELEVATION = 20;

export default function win(): System {
  const koffi = native();
  const user = koffi.load("user32.dll");
  const dwm = koffi.load("dwmapi.dll");
  const Rect = koffi.struct({ left: "int32_t", top: "int32_t", right: "int32_t", bottom: "int32_t" });
  const Each = koffi.proto("int __stdcall Each(intptr_t window, intptr_t data)");
  const each = user.func("__stdcall", "EnumWindows", "int", [koffi.pointer(Each), "intptr_t"]);
  const open = user.func("int __stdcall IsWindow(intptr_t)");
  const visible = user.func("int __stdcall IsWindowVisible(intptr_t)");
  const small = user.func("int __stdcall IsIconic(intptr_t)");
  const near = user.func("intptr_t __stdcall GetWindow(intptr_t, uint32_t)");
  const frame = user.func("__stdcall", "GetWindowRect", "int", ["intptr_t", koffi.out(koffi.pointer(Rect))]);
  const owner = user.func("uint32_t __stdcall GetWindowThreadProcessId(intptr_t, _Out_ uint32_t *)");
  const name = user.func("int __stdcall GetWindowTextW(intptr_t, _Out_ uint16_t *, int)");
  const attribute = dwm.func("int32_t __stdcall DwmGetWindowAttribute(intptr_t, uint32_t, _Out_ uint32_t *, uint32_t)");
  const shown = (id: number) => {
    const cloaked = [0];
    return visible(id) && !small(id) && !(attribute(id, CLOAKED, cloaked, 4) === 0 && cloaked[0]);
  };
  const letters = new Uint16Array(512);

  const kernel = koffi.load("kernel32.dll");
  const security = koffi.load("advapi32.dll");
  const metric = user.func("int __stdcall GetSystemMetrics(int)");
  const process_ = kernel.func("intptr_t __stdcall OpenProcess(uint32_t, int, uint32_t)");
  const close = kernel.func("int __stdcall CloseHandle(intptr_t)");
  const token = security.func("int __stdcall OpenProcessToken(intptr_t, uint32_t, _Out_ intptr_t *)");
  const tell = security.func("int __stdcall GetTokenInformation(intptr_t, int, _Out_ uint32_t *, uint32_t, _Out_ uint32_t *)");
  /** Whether a program runs as administrator. One that does not may not even ask about one that does. */
  const elevated = (pid: number) => {
    const program = Number(process_(QUERY_LIMITED, 0, pid));
    if (!program) return true;
    const own = [0];
    const asked = token(program, TOKEN_QUERY, own);
    close(program);
    if (!asked) return true;
    const yes = [0];
    const told = tell(own[0], ELEVATION, yes, 4, [0]);
    close(own[0]);
    return !told || yes[0] !== 0;
  };
  const free = elevated(process.pid);

  return {
    seeThrough: () => !metric(REMOTE_SESSION),
    barred: (pid) => !free && elevated(pid),
    list() {
      const found: Found[] = [];
      // It names them from the front to the back.
      each((window: number | bigint) => {
        const id = Number(window);
        if (!visible(id)) return 1;
        const place = {} as { left: number; top: number; right: number; bottom: number };
        const pid = [0];
        frame(id, place);
        owner(id, pid);
        const title = String.fromCharCode(...letters.subarray(0, name(id, letters, letters.length)));
        found.push({ id, pid: pid[0]!, title, seen: shown(id), x: place.left, y: place.top, width: place.right - place.left, height: place.bottom - place.top });
        return 1;
      }, 0);
      return found.sort((a, b) => Number(b.seen) - Number(a.seen));
    },
    open: (id) => !!open(id),
    above(id) {
      if (!shown(id)) return;
      const over: number[] = [];
      // The order may change while it is read; no desktop has thousands of windows above one.
      for (let other = Number(near(id, PREVIOUS)); other && over.length < 2000; other = Number(near(other, PREVIOUS))) if (shown(other)) over.push(other);
      return over;
    },
  };
}
