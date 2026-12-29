// Which program a number belongs to. Numbers are given out again, and one that somebody else tells us can be anything,
// so nothing is ended before its command line says that it is ours.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

/** The command line of a running program, or nothing when there is none or it cannot be read. */
export function commandLine(pid: number, platform: NodeJS.Platform = process.platform): string | undefined {
  // 0 and negative numbers mean whole groups of programs, -1 even all of them.
  if (!Number.isSafeInteger(pid) || pid <= 1) return;
  try {
    if (platform === "linux") return readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0").join(" ").trim() || undefined;
    const ask: [string, string[]] =
      platform === "win32" ? ["powershell", ["-NoProfile", "-Command", `[Console]::OutputEncoding=[Text.Encoding]::UTF8; (Get-CimInstance Win32_Process -Filter 'ProcessId=${pid}').CommandLine`]] : ["/bin/ps", ["-ww", "-o", "command=", "-p", String(pid)]];
    return execFileSync(...ask, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim() || undefined;
  } catch {}
}

/** Whether the command line of a program holds all of these words. */
export function runs(pid: number, words: string[]): boolean {
  if (!words.length || words.some((word) => word.trim().length < 5)) return false;
  const line = commandLine(pid);
  return !!line && words.every((word) => line.includes(word));
}

/** Ends one program with SIGTERM, but only when its command line holds all of these words. Returns whether it did. */
export function end(pid: number, words: string[]): boolean {
  if (!runs(pid, words)) return false;
  try {
    process.kill(pid, "SIGTERM");
    return true;
  } catch {
    return false;
  }
}
