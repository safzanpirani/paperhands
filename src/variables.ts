// What a person can set once for every command, because nobody types our flags when an agent starts us. A flag wins.
//   PAPERHANDS_PORT, PAPERHANDS_BROWSER, PAPERHANDS_PROFILE: a number and two paths
//   PAPERHANDS_FAST, PAPERHANDS_IN_PAGE, PAPERHANDS_BEHIND: 1, true or yes
import { createHash } from "node:crypto";
import { homedir } from "node:os";

type Env = Record<string, string | undefined>;

/** Electron's installer loads a part in a way that Node 21 and the first ones of 22 refuse. */
export function nodeFits(version = process.versions.node): boolean {
  const [major = 0, minor = 0] = version.split(".").map(Number);
  return major > 22 || (major === 22 && minor >= 12) || (major === 20 && minor >= 19);
}
export const NODE = "paperhands needs Node 22.12 or later, or 20.19 or later of Node 20";

export const isSet = (name: "PAPERHANDS_FAST" | "PAPERHANDS_IN_PAGE" | "PAPERHANDS_BEHIND", env: Env = process.env) => /^(1|true|yes)$/i.test(env[name] ?? "");

/** Where agents connect. Throws when somebody has named something that is no port, before a wrong one is taken. */
export function port(env: Env = process.env, flag?: string): number {
  const said = flag ?? (env.PAPERHANDS_PORT || "9333");
  if (/^\d+$/.test(said) && Number(said) > 0 && Number(said) < 65535) return Number(said);
  throw Object.assign(new Error(`${flag === undefined ? `PAPERHANDS_PORT=${said}` : `--port ${said}`} is no port. Take a number from 1024 to 65534.`), { name: "Plain" });
}

/** Whose line to Chrome it is. Two people can be signed in on one computer, and a port belongs to all of them. */
export const whose = (home = homedir()) => createHash("sha256").update(home).digest("hex").slice(0, 16);
