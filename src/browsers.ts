// The browsers of the Chrome family that a computer may have, for the setup as well as for the line to Chrome.
import { existsSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

type Env = Record<string, string | undefined>;

/** Every place where one may be, the usual one first. */
export function candidates(platform: NodeJS.Platform = process.platform, env: Env = process.env, home = homedir()): string[] {
  if (platform === "darwin")
    return ["Google Chrome", "Microsoft Edge", "Brave Browser", "Chromium"].flatMap((name) =>
      ["/Applications", `${home}/Applications`].map((at) => `${at}/${name}.app/Contents/MacOS/${name}`),
    );
  if (platform === "win32") {
    // Windows itself takes these names in any writing, a copy of its environment does not.
    const folder = (name: string) => Object.entries(env).find(([key]) => key.toUpperCase() === name)?.[1];
    return [
      "Google\\Chrome\\Application\\chrome.exe",
      "Microsoft\\Edge\\Application\\msedge.exe",
      "BraveSoftware\\Brave-Browser\\Application\\brave.exe",
      "Chromium\\Application\\chrome.exe",
    ].flatMap((name) => ["PROGRAMFILES", "PROGRAMFILES(X86)", "LOCALAPPDATA"].flatMap((at) => (folder(at) ? [`${folder(at)}\\${name}`] : [])));
  }
  const names = "google-chrome-stable google-chrome microsoft-edge-stable microsoft-edge brave-browser brave chromium chromium-browser";
  return names.split(" ").flatMap((name) => (env.PATH ?? "").split(":").map((at) => join(at, name)));
}

/** Its name for people. */
export const nameOf = (program = "") => (/edge/i.test(program) ? "Edge" : /brave/i.test(program) ? "Brave" : /chromium/i.test(program) ? "Chromium" : "Chrome");

/** Whether it comes from the snap store. Ubuntu's own /usr/bin/chromium-browser is a script that starts that one. */
export const isSnap = (program: string) =>
  program.startsWith("/snap/") ||
  (/\/chromium(-browser)?$/.test(program) && existsSync(program) && statSync(program).size < 10_000 && readFileSync(program, "utf8").includes("/snap/bin/chromium"));

/** Where the agents' browser keeps its profile. Chromium from the snap store may not write into hidden folders. */
export const profile = (program = "", env: Env = process.env, home = homedir()) =>
  env.PAPERHANDS_PROFILE || (isSnap(program) ? join(home, "snap/chromium/common/chrome") : join(home, ".paperhands", "chrome"));
