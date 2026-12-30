// A daemon's own command-line client, run on this computer or on another one over SSH.
// machand and winhand take the same words: call --op - --deadline-ms N [--out-body FILE].

import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import type { HandReply } from "./computer.ts";

export interface Ran { ok: boolean; stdout: string; stderr: string }
/** Runs `command` on `host` with `input` on its stdin. */
export type Ssh = (host: string, command: string[], input: string, timeoutMs: number) => Promise<Ran>;

/** Where hands keeps what has to outlive a call: connections, and what a session has open. */
export const STATE = join(homedir(), ".hands");

/** Marks around the picture that a script prints after the reply. */
export const BODY = "__HANDS_BODY__", BODY_END = "__HANDS_BODY_END__";

/** The picture in what a script printed, and the rest. */
export function takeBody(stdout: string): { body?: Uint8Array; rest: string } {
  const lines = stdout.split(/\r?\n/), from = lines.indexOf(BODY), to = lines.indexOf(BODY_END, from);
  if (from < 0 || to < 0) return { rest: stdout };
  return { body: Uint8Array.from(Buffer.from(lines.slice(from + 1, to).join(""), "base64")), rest: lines.toSpliced(from, to - from + 1).join("\n") };
}

/** The daemon's reply in what its client printed. */
export function reply(stdout: string, body?: Uint8Array): HandReply | undefined {
  const line = stdout.split("\n").findLast((l) => l.startsWith("{"));
  return line ? { ...(JSON.parse(line) as HandReply), ...(body && { body }) } : undefined;
}

/** Sends one request through the client on this computer. */
export async function callHere(client: string, op: string, deadlineMs: number, wantBody: boolean): Promise<Ran & { body?: Uint8Array }> {
  const dir = wantBody ? await mkdtemp(join(tmpdir(), "hands-")) : undefined;
  try {
    const out = dir && join(dir, "body");
    const p = Bun.spawn([client, "call", "--op", "-", "--deadline-ms", String(deadlineMs), ...(out ? ["--out-body", out] : [])],
      { stdin: new Blob([op]), stdout: "pipe", stderr: "pipe", timeout: deadlineMs + 5_000, windowsHide: true });
    const [stdout, stderr, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
    const body = out && (await Bun.file(out).exists()) ? await Bun.file(out).bytes() : undefined;
    return { ok: code === 0, stdout, stderr, body };
  } finally {
    if (dir) await rm(dir, { recursive: true, force: true });
  }
}

/** One connection serves the calls of a minute. Windows has no such thing in its ssh. */
async function shared(): Promise<string[]> {
  if (process.platform === "win32") return [];
  await mkdir(STATE, { recursive: true, mode: 0o700 });
  return ["ControlMaster=auto", `ControlPath=${join(STATE, "ssh-%C")}`, "ControlPersist=60"].flatMap((o) => ["-o", o]);
}

export const ssh: Ssh = async (host, command, input, timeoutMs) => {
  const p = Bun.spawn(["ssh", ...(await shared()), "-o", "BatchMode=yes", "-o", "ConnectTimeout=15", "-o", "ServerAliveInterval=5", "-o", "ServerAliveCountMax=2",
    "--", host, ...command], { stdin: new Blob([input]), stdout: "pipe", stderr: "pipe", windowsHide: true });
  const stderr = new Response(p.stderr).text();
  const done = (async (): Promise<Ran> => {
    const [stdout, code] = await Promise.all([new Response(p.stdout).text(), p.exited]);
    // An older ssh leaves this pipe to the shared connection, which stays.
    return { ok: code === 0, stdout, stderr: await Promise.race([stderr, Bun.sleep(300).then(() => "")]) };
  })();
  const late = Promise.withResolvers<Ran>();
  const timer = setTimeout(() => {
    p.kill();
    late.resolve({ ok: false, stdout: "", stderr: `no answer from ${host} in ${Math.round(timeoutMs / 1000)} s; whether the request ran is unknown` });
  }, timeoutMs);
  return Promise.race([done, late.promise]).finally(() => clearTimeout(timer));
};
