// Calls to machand, the daemon on a Mac: https://github.com/safzanpirani/machand
// Its command-line client talks to it over a socket that only its user can open, so a call always
// runs on that Mac itself.

import { homedir } from "node:os";
import { join } from "node:path";
import { BODY, BODY_END, callHere, reply, ssh, takeBody, type Ran } from "./client.ts";
import type { Hand, HandCall, HandReply } from "./computer.ts";

const CLIENT = ".local/bin/machand";

export function machandScript(op: string, deadlineMs: number, wantBody: boolean): string {
  const call = `printf %s '${Buffer.from(op).toString("base64")}' | base64 -d | "$HOME/${CLIENT}" call --op - --deadline-ms ${deadlineMs}`;
  if (!wantBody) return call;
  return [
    `body=$(mktemp) || exit 1`, `trap 'rm -f "$body"' EXIT`, `${call} --out-body "$body"; code=$?`,
    `if [ -s "$body" ]; then echo '${BODY}'; base64 < "$body"; echo '${BODY_END}'; fi`, `exit $code`,
  ].join("\n");
}

/** The daemon's reply, or its absence in words. */
export function readReply(stdout: string, stderr: string, body?: Uint8Array): HandReply {
  const said = reply(stdout, body);
  if (said) return said;
  const missing = /machand: (?:no such file|(?:command )?not found)/i.test(stderr);
  return { ok: false, error: { code: "no_reply", message: missing ? "machand is not installed on this Mac" : stderr.trim() || "machand gave no reply",
    ...(missing && { hint: "How to get it: https://github.com/safzanpirani/machand#install" }) } };
}

/** The processes in `ps -axo pid=,lstart=`: number and start. */
export function readProcesses(out: string): Map<number, string> {
  return new Map(out.split("\n").flatMap((l) => { const m = /^\s*(\d+)\s+(\S.*?)\s*$/.exec(l); return m ? [[Number(m[1]), m[2]!] as const] : []; }));
}

/** What the daemon does not say about processes: when each started, and how to end one. */
export function processes(sh: (script: string) => Promise<Ran>): Required<Pick<Hand, "processes" | "quit">> {
  const out = async (script: string) => { const r = await sh(script); return r.ok ? r.stdout : ""; };
  return {
    processes: async () => readProcesses(await out("ps -axo pid=,lstart=").catch(() => "")),
    quit: async (pid) => Number.isSafeInteger(pid) && pid > 1 && (await out(`kill ${pid}; for i in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15; do kill -0 ${pid} 2>/dev/null || { echo gone; exit; }; sleep 0.2; done`)).includes("gone"),
  };
}

/** machand on this Mac, or on the Mac that `ssh <host>` reaches. */
export function machand(host?: string, run = ssh): Hand {
  if (host === undefined) {
    const client = join(homedir(), CLIENT);
    const call: HandCall = async (op, { deadlineMs = 10_000, wantBody = false } = {}) => {
      if (!(await Bun.file(client).exists())) return readReply("", "machand: not found");
      const r = await callHere(client, JSON.stringify(op), deadlineMs, wantBody);
      return readReply(r.stdout, r.stderr, r.body);
    };
    return { os: "mac", call, ...processes(async (script) => {
      const child = Bun.spawn(["sh", "-c", script], { stdin: "ignore", stdout: "pipe", stderr: "ignore" });
      const [stdout, code] = await Promise.all([new Response(child.stdout).text(), child.exited]);
      return { ok: code === 0, stdout, stderr: "" };
    }) };
  }
  const call: HandCall = async (op, { deadlineMs = 10_000, wantBody = false } = {}) => {
    const r = await run(host, ["sh", "-s"], machandScript(JSON.stringify(op), deadlineMs, wantBody), deadlineMs + 20_000);
    const { body, rest } = takeBody(r.stdout);
    return readReply(rest, r.stderr, body);
  };
  return { os: "mac", call, ...processes((script) => run(host, ["sh", "-s"], script, 20_000)) };
}
