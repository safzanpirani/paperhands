// Calls to winhand, the daemon on a Windows PC: https://github.com/safzanpirani/winhand
// It listens on that PC only, and its key can be read by administrators only.

import { join } from "node:path";
import { BODY, BODY_END, callHere, reply, ssh, takeBody } from "./client.ts";
import type { Hand, HandCall, HandReply } from "./computer.ts";

/** PowerShell reads this from its stdin line by line, so every line is a whole statement. The request
 *  is in base64: Windows PowerShell 5.1 would read letters beyond ASCII wrongly. */
export function winhandScript(op: string, deadlineMs: number, wantBody: boolean): string {
  return [
    `$ProgressPreference = 'SilentlyContinue'`,
    `try { [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false) } catch {}`,
    `$OutputEncoding = New-Object System.Text.UTF8Encoding($false)`,
    `$exe = Join-Path $env:ProgramData 'winhand\\winhand.exe'`,
    `if (-not (Test-Path -LiteralPath $exe)) { [Console]::Error.WriteLine('winhand: not found'); exit 1 }`,
    `$op = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${Buffer.from(op).toString("base64")}'))`,
    `$body = Join-Path ([IO.Path]::GetTempPath()) ('hands-' + [guid]::NewGuid().ToString('N'))`,
    `$op | & $exe call --op - --deadline-ms ${deadlineMs}${wantBody ? " --out-body $body" : ""}`,
    `$code = $LASTEXITCODE`,
    ...(wantBody ? [`if (Test-Path -LiteralPath $body) { '${BODY}'; [Convert]::ToBase64String([IO.File]::ReadAllBytes($body), 'InsertLineBreaks'); '${BODY_END}'; Remove-Item -LiteralPath $body -Force }`] : []),
    `exit $code`,
  ].join("\n") + "\n\n";
}

/** The daemon's reply, or its absence in words. */
export function readReply(stdout: string, stderr: string, body?: Uint8Array): HandReply {
  const said = reply(stdout, body);
  if (said) return said;
  const [message, hint] = /winhand: not found/.test(stderr) ? ["winhand is not installed on this PC", "How to get it: https://github.com/safzanpirani/winhand#install"]
    // The key is there, and Windows refuses to show it.
    : /failed to read token file.*os error 5\b/s.test(stderr) ? ["only administrators may use winhand", "Start the program that runs this agent as administrator"]
    : /failed to (?:read token file|connect to)/.test(stderr) ? ["winhand is not running", "Start it with: schtasks /Run /TN Winhand"]
    : [stderr.trim() || "winhand gave no reply"];
  return { ok: false, error: { code: "no_reply", message, hint } };
}

/** winhand on this PC, or on the PC that `ssh <host>` reaches. */
export function winhand(host?: string, run = ssh): Hand {
  const call: HandCall = async (op, { deadlineMs = 10_000, wantBody = false } = {}) => {
    const json = JSON.stringify(op);
    if (host === undefined) {
      const client = join(process.env.ProgramData ?? "C:\\ProgramData", "winhand", "winhand.exe");
      if (!(await Bun.file(client).exists())) return readReply("", "winhand: not found");
      const r = await callHere(client, json, deadlineMs, wantBody);
      return readReply(r.stdout, r.stderr, r.body);
    }
    const r = await run(host, ["powershell", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-OutputFormat", "Text", "-Command", "-"],
      winhandScript(json, deadlineMs, wantBody), deadlineMs + 20_000);
    const { body, rest } = takeBody(r.stdout);
    return readReply(rest, r.stderr, body);
  };
  return { os: "windows", call };
}
