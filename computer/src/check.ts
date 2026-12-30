// `hands check`: whether the daemon on each computer answers and may do its work.

import type { Machine } from "./service.ts";

const older = (version: string, than: string) => Bun.semver.order(version, than) < 0;

/** One line about a computer, and whether the tool works there. */
export async function checkOne({ os, call }: Machine): Promise<{ ok: boolean; line: string }> {
  const daemon = os === "mac" ? "machand" : "winhand";
  const pong = await call({ method: "ping" });
  if (!pong.ok) return { ok: false, line: [pong.error?.message ?? pong.error?.code ?? `${daemon} gave no reply`, pong.error?.hint].filter(Boolean).join(". ") };
  const version = String(pong.result?.daemon_version ?? "of an unknown version");
  if (os === "mac") {
    const may = (await call({ method: "permissions" })).result;
    const missing = [!may?.accessibility && "Accessibility", !may?.screen_recording && "Screen & System Audio Recording"].filter(Boolean);
    if (missing.length) return { ok: false, line: `machand ${version} runs, but macOS does not let it work. Turn on MacHand in System Settings > Privacy & Security, under ${missing.join(" and ")}` };
    // hands leans on what came since: several requests in one trip, waiting for rest, reading a window's picture.
    if (older(version, "0.7.0")) return { ok: false, line: `machand ${version} is too old: hands was made with 0.7.0. How to update: https://github.com/safzanpirani/machand#install` };
  }
  return { ok: true, line: `works, ${daemon} ${version}` };
}

export async function check(machines: Machine[], here?: Machine): Promise<number> {
  if (!here) console.log(`this computer: neither a Mac nor a Windows PC${machines.length ? "" : ". To use one over SSH: hands check --mac NAME, or --windows NAME"}`);
  const said = await Promise.all(machines.map(async (m) => ({ m, ...(await checkOne(m)) })));
  for (const { m, line } of said) console.log(`${m === here ? "this computer" : m.name}: ${line}`);
  return machines.length && said.every((s) => s.ok) ? 0 : 1;
}
