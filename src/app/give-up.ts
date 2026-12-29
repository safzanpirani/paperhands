// When no hand can lie on this screen the program ends, with the reason as one plain sentence. Whoever started it then
// draws the hand inside the page. No hand is better than a black box over everything.
import { app, BrowserWindow } from "electron";
import type { System } from "./windows.ts";

/** What the program ends with. */
export const GAVE_UP = 3;

export function giveUp(why: string) {
  for (const window of BrowserWindow.getAllWindows()) window.hide();
  console.error(`paperhands: The hands cannot lie on this screen: ${why}.`);
  app.exit(GAVE_UP);
}

/** What only a program with a window can find out; the rest is in `nowhere` of launch.ts. */
export function refusal(system: System | undefined): string | undefined {
  if (process.platform === "linux") {
    if (!system) return "nobody tells where its windows are";
    if (!system.seeThrough!()) return "X11 runs without a compositor, so a see-through window is a black box. Desktops bring one; else start picom";
  }
  // Without a graphics card Windows draws it all the same, and well (seen on Server 2025, Basic Display Adapter).
  if (process.platform === "win32" && system?.seeThrough?.() === false) return "Remote Desktop shows see-through windows as black boxes";
}
