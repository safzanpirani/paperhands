// A program that goes on after us must not hold on to the pipes of whoever started us: an agent reads our output to its
// end, and that would never come. On Windows a child gets every handle that is marked for it, also those that cmd and
// PowerShell have left us without a word, and Node cannot say no. So the marks go before such a start. What Node gives
// the child on purpose it marks itself.
import { native } from "./native.ts";

const INHERIT = 1;
/** Handles count in steps of four; a program like ours has a few hundred. */
const MOST = 0x4000;

export function letGo() {
  if (process.platform !== "win32") return;
  try {
    const kernel = native().load("kernel32.dll");
    const ask = kernel.func("int __stdcall GetHandleInformation(intptr_t, _Out_ uint32_t *)");
    const set = kernel.func("int __stdcall SetHandleInformation(intptr_t, uint32_t, uint32_t)");
    const marks = [0];
    for (let handle = 4; handle < MOST; handle += 4) if (ask(handle, marks) && marks[0]! & INHERIT) set(handle, INHERIT, 0);
  } catch {
    // Then the agent waits for us to end. That is all that is lost.
  }
}
