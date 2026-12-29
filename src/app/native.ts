// koffi speaks to the system's own libraries. Its native part is a package of its own for each system, and npm leaves such
// packages out when it is told to omit optional ones, or by a fault of its own.
import { createRequire } from "node:module";

type Koffi = typeof import("koffi").default;

export const native = (): Koffi => createRequire(import.meta.url)("koffi");

let why: string | undefined;
let asked = false;
/** Why no window can be found on this computer, when that part is missing or does not load. */
export function missing(): string | undefined {
  if (asked) return why;
  asked = true;
  try {
    native();
  } catch (error) {
    const part = `@koromix/koffi-${process.platform}-${process.arch}`;
    why = `a part of this package is missing or does not load, ${part}; npm leaves it out with omit=optional, so install once more without that (${(error as Error).message.split("\n")[0]})`;
  }
  return why;
}
