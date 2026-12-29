// How one calls this program.
import { readFileSync } from "node:fs";

export const version = () => (JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as { version: string }).version;

/**
 * With its version: npx of npm 10 installs a package without one anew at every call, also while it runs. And what stands
 * in the settings of an agent stays the same until the next `setup`.
 */
export const pack = () => `paperhands@${version()}`;
/** PowerShell of a fresh Windows 11 refuses the script `npx` and takes this one, as every other shell there does. */
export const me = () => `${process.platform === "win32" ? "npx.cmd" : "npx"} -y ${pack()}`;

/** A text that is written for everybody, with the call for this computer. */
export const local = (text: string) => text.replaceAll(/npx (-y )?paperhands(?=[\s`"])/g, me());

/** Whether a word names this program, in any version. */
export const isMe = (word: string) => /^paperhands(@.*)?$/.test(word);
