// `paperhands report`: what a stranger needs to find the fault, and nothing about the person or their pages.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { hostname, userInfo } from "node:os";
import { join } from "node:path";
import { logPath } from "../protocol.ts";
import type { Place } from "./agents.ts";
import { folder } from "./config.ts";
import { examine, line } from "./doctor.ts";
import { machine } from "./look.ts";
import { version } from "./me.ts";
import { chromeLog } from "./with.ts";

const ISSUES = "https://github.com/safzanpirani/paperhands/issues/new";

/** Words that may stay in quotation marks: the doctor's own, for the names that browser tools usually have. */
const TOOLS = /^"[\w.-]*(playwright|chrome-devtools|agent-browser|browser-use|puppeteer|paperhands)[\w.@-]*"$/i;

/** Takes out what belongs to the person: folders, names, addresses, and the words of pages. */
export function clean(text: string, me: { home: string; user: string; host: string }): string {
  const plain = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  let out = text;
  for (const home of [me.home, me.home.replaceAll("\\", "/"), me.home.replaceAll("\\", "\\\\")]) out = out.replace(new RegExp(plain(home), "gi"), "~");
  out = out
    .replace(/\b(?:[a-z][a-z0-9+.-]*:\/\/|data:|file:|blob:)(?!(?:127\.0\.0\.1|localhost)(?:[:/?#\s"']|$))\S+/gi, "<address>")
    .replace(/\b(127\.0\.0\.1|localhost)(:\d+)?[/?#]\S+/gi, "$1$2/…")
    .replace(/\b[\w.+-]+@[\w.-]+\.[a-z]{2,}\b/g, "<mail>")
    .replace(/\b(?!127\.)\d{1,3}(?:\.\d{1,3}){3}\b/g, "<ip>")
    // Words in quotes can come from a page: names of buttons, titles, typed text.
    .replace(/"(title|text|name|value|url)":\s*"(?:\\.|[^"\\])*"/g, '"$1":"…"')
    // An apostrophe is no mark, and one that is still open at the end of a line hides the rest of it.
    .replace(/"(?:\\.|[^"\\\n])*(?:"|$)|“[^”\n]*(?:”|$)|(?<!\w)'(?:\\.|[^'\\\n])*(?:'(?!\w)|$)/gm, (words, at: number, all: string) =>
      TOOLS.test(words) || /^\s*:/.test(all.slice(at + words.length)) ? words : `${words[0]}…${words[0]}`,
    );
  // Another person's folder, then the bare names.
  out = out.replace(/(\/home\/|\/Users\/|\\{1,2}Users\\{1,2})(?:[^/\\:"'\n]+(?=[/\\"'])|[^/\\\s:"']+)/gi, "$1someone");
  for (const name of [me.host, me.host.split(".")[0]!, me.user]) if (name.length > 1) out = out.replace(new RegExp(`(?<![\\w])${plain(name)}(?![\\w])`, "gi"), "someone");
  return out;
}

export async function report(at: Place): Promise<number> {
  const m = machine(at);
  const checks = await examine(at);
  const tail = (file: string) => (existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").slice(-25).join("\n") : "(none)");
  const bad = checks.find((c) => c.ok === false);
  const me = { home: at.home, user: userInfo().username, host: hostname() };
  const text = clean(
    [
      `paperhands ${version()}, ${m.system}${m.desktop === m.system ? "" : `, ${m.desktop ?? "no desktop"}`}, ${process.arch}, Node ${m.node}`,
      "",
      "```",
      ...checks.map(line),
      "```",
      "",
      "Log of the hands:",
      "```",
      tail(logPath()),
      "```",
      "Log of the line to Chrome:",
      "```",
      tail(chromeLog(at)),
      "```",
    ].join("\n"),
    me,
  )
    // Only now: a text that is cut has no closing mark any more.
    .split("\n")
    .map((l) => l.slice(0, 300))
    .join("\n");
  mkdirSync(folder(at), { recursive: true, mode: 0o700 });
  const file = join(folder(at), "report.md");
  writeFileSync(file, `${text}\n`, { mode: 0o600 });
  // GitHub takes about 8 kB in an address; the logs are the part that can go.
  let body = `What happened, and what did you expect?\n\n\n${text}`;
  while (encodeURIComponent(body).length > 6500) body = body.slice(0, -200);
  const title = bad ? `${bad.code} ${bad.what}: ${clean(bad.say, me)}` : "";
  console.log(`Written to ${file.replace(at.home, "~")}. Nothing has been sent.\nRead it, then the person can open this link and post it as an issue:\n${ISSUES}?title=${encodeURIComponent(title)}&body=${encodeURIComponent(body)}`);
  return 0;
}
