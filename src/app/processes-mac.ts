// Who started whom, from libproc: at once, and without a permission.
import { native } from "./native.ts";
import type { Program } from "./shown.ts";

/** proc_bsdinfo in <sys/proc_info.h>: its size, the parent's number, the name. */
const [FLAVOUR, SIZE, PARENT, NAME, LONG] = [3, 136, 16, 64, 32];

export default function processes(): (pid: number) => Program | undefined {
  const info = native().load("/usr/lib/libproc.dylib").func("int proc_pidinfo(int pid, int flavor, uint64_t arg, _Out_ uint8_t *buffer, int size)");
  return (pid) => {
    const about = Buffer.alloc(SIZE);
    if (info(pid, FLAVOUR, 0, about, SIZE) !== SIZE) return;
    const name = about.subarray(NAME, NAME + LONG).toString("utf8");
    return { pid, parent: about.readUInt32LE(PARENT), name: name.slice(0, name.indexOf("\0")) };
  };
}
