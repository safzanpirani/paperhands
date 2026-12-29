// What this computer has: its desktop, its Node, its Chrome.
import { existsSync, readFileSync } from "node:fs";
import { release } from "node:os";
import { candidates } from "../browsers.ts";
import type { Place } from "./agents.ts";

export interface Machine {
  system: string;
  /** what draws the windows; missing when there is no desktop to draw on */
  desktop?: string;
  node: string;
  chrome?: string;
}

/** The browser that the agents get. */
export function chrome(at: Place): string | undefined {
  // What a person has named is not replaced by another one behind their back.
  if (at.env.PAPERHANDS_BROWSER) return existsSync(at.env.PAPERHANDS_BROWSER) ? at.env.PAPERHANDS_BROWSER : undefined;
  return candidates(at.platform, at.env, at.home).find((file) => existsSync(file));
}

function desktop(at: Place): string | undefined {
  if (at.platform !== "linux") return at.platform === "darwin" ? "macOS" : "Windows";
  const { WAYLAND_DISPLAY, DISPLAY, XDG_CURRENT_DESKTOP } = at.env;
  if (!WAYLAND_DISPLAY && !DISPLAY) return;
  return `${XDG_CURRENT_DESKTOP ? `${XDG_CURRENT_DESKTOP} on ` : ""}${WAYLAND_DISPLAY ? "Wayland" : "X11"}`;
}

export function machine(at: Place): Machine {
  let system = at.platform === "darwin" ? "macOS" : at.platform === "win32" ? "Windows" : "Linux";
  if (at.platform === "linux") {
    try {
      system = /^PRETTY_NAME="?([^"\n]+)/m.exec(readFileSync("/etc/os-release", "utf8"))?.[1] ?? system;
    } catch {}
    if (/microsoft/i.test(release())) system += " in Windows (WSL)";
  }
  return { system, desktop: desktop(at), node: process.versions.node, chrome: chrome(at) };
}
