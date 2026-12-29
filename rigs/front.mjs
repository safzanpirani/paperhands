// Who has the front and the keyboard while an agent works: `node rigs/front.mjs`, on an X11 desktop with a window manager,
// xterm, xdotool and Chromium. The person sits in the xterm. A link that opens a tab takes them out of it, which is
// Chrome's doing; everything else may not. For a Mac see front-mac.mjs.
import { execFileSync, execSync, spawn } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const sh = (c) => execSync(c, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
const xterm = spawn("xterm", ["-geometry", "100x40+0+0"], { stdio: "ignore" });
await sleep(1500);
const person = sh("xdotool search --class xterm | tail -1");
const sits = () => sh("xdotool getactivewindow || echo none") === person;
let wrong = 0;
const see = async (what, wanted) => {
  await sleep(1500);
  const there = sits();
  if (there !== wanted) wrong++;
  console.log(`${there === wanted ? "ok  " : "FAIL"} ${what}: the person ${there ? "types on" : "is taken away"}`);
  sh(`xdotool windowactivate --sync ${person}`);
};

for (const behind of ["", "1"]) {
  const at = "http://127.0.0.1:9666";
  const env = { ...process.env, PAPERHANDS_IN_PAGE: "1", PAPERHANDS_BEHIND: behind, PAPERHANDS_PORT: "9666", PAPERHANDS_PROFILE: mkdtempSync(join(tmpdir(), "front-")) };
  console.log(behind ? "PAPERHANDS_BEHIND=1" : "as usual");
  const cli = join(import.meta.dirname, "../dist/cli.js");
  // As an agent starts it.
  execFileSync(process.execPath, [cli, "with"], { env, stdio: "inherit" });
  const agent = async () => {
    const { webSocketDebuggerUrl } = await (await fetch(`${at}/json/version`)).json();
    const line = new WebSocket(webSocketDebuggerUrl);
    await new Promise((up, no) => ((line.onopen = up), (line.onerror = no)));
    let id = 0;
    const open = new Map();
    line.onmessage = ({ data }) => (({ id, result }) => open.get(id)?.(result))(JSON.parse(data));
    return { line, ask: (method, params, sessionId) => new Promise((done) => (open.set(++id, done), line.send(JSON.stringify({ id, method, params, sessionId })))) };
  };
  await see("the browser opens", !!behind);
  const first = await agent();
  const tabs = [];
  for (const background of [false, true]) {
    const { targetId } = await first.ask("Target.createTarget", { url: "data:text/html,<input autofocus>", background });
    await see(`a new tab${background ? " in the background" : ""}`, true);
    const { sessionId } = await first.ask("Target.attachToTarget", { targetId, flatten: true });
    await first.ask("Input.insertText", { text: "Sam" }, sessionId);
    await see("a text in it", true);
    tabs.push(targetId);
  }
  await first.ask("Target.activateTarget", { targetId: tabs[0] });
  await see("the first tab again", true);
  const { sessionId } = await first.ask("Target.attachToTarget", { targetId: tabs[0], flatten: true });
  await first.ask("Runtime.evaluate", { expression: "document.body.innerHTML = '<a target=_blank href=about:blank style=\"position:fixed;inset:0\">A</a>'" }, sessionId);
  for (const type of ["mousePressed", "mouseReleased"]) await first.ask("Input.dispatchMouseEvent", { type, x: 90, y: 90, button: "left", clickCount: 1 }, sessionId);
  await see("a link to a new tab", false);
  await first.ask("Target.createTarget", { url: "data:text/html,two", newWindow: true });
  await see("a new window", true);
  // Somebody closes the browser, and the agent goes on.
  const [port, path] = readFileSync(join(env.PAPERHANDS_PROFILE, "DevToolsActivePort"), "utf8").split("\n");
  const past = new WebSocket(`ws://127.0.0.1:${port}${path}`);
  await new Promise((up) => (past.onopen = up));
  past.send('{"id":1,"method":"Browser.close"}');
  await sleep(2500);
  await agent();
  await see("the browser opens again", true);
  process.kill((await (await fetch(`${at}/paperhands`)).json()).pid);
  await sleep(2500);
}
xterm.kill();
process.exit(wrong ? 1 : 0);
