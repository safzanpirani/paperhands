// Who has the front and the keyboard on a Mac while an agent works: `node rigs/front-mac.mjs [browser.app]`, after a build.
// The person is the program that is in front when it begins. First what Chrome does by itself, for each way to start it,
// then the same through paperhands. It opens windows for some minutes and asks for no permission.
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const APP = process.argv[2] ?? "/Applications/Google Chrome.app";
const cocoa = (code) => ["-l", "JavaScript", "-e", `ObjC.import("AppKit");${code}`];
const put = (pid) => execFileSync("osascript", cocoa(`const app = $.NSRunningApplication.runningApplicationWithProcessIdentifier(${pid}); app.isNil() || app.activateWithOptions(3);`));

/** Each change of the program in front: when, and the number of its process. */
const seen = [];
const watch = spawn("osascript", cocoa(`
  const out = $.NSFileHandle.fileHandleWithStandardOutput;
  for (let was = 0; ; ) {
    $.NSRunLoop.currentRunLoop.runUntilDate($.NSDate.dateWithTimeIntervalSinceNow(0.004));
    const pid = $.NSWorkspace.sharedWorkspace.frontmostApplication.processIdentifier;
    if (pid !== was) out.writeData($(Math.round($.NSDate.date.timeIntervalSince1970 * 1000) + " " + pid + "\\n").dataUsingEncoding(4));
    was = pid;
  }`), { stdio: ["ignore", "pipe", "inherit"] });
watch.stdout.on("data", (text) => {
  for (const line of String(text).trim().split("\n")) seen.push(line.split(" ").map(Number));
});
while (!seen.length) await sleep(50);
const front = () => seen.at(-1)[1];
await sleep(2000);
const person = front();
const home = async () => {
  for (let i = 0; i < 6 && front() !== person; i++) {
    put(person);
    await sleep(400);
  }
  if (front() !== person) console.log(`     the person's program does not come back; in front is ${front()}`);
};

const site = createServer((req, res) => {
  const at = (top) => `style="position:absolute;left:0;top:${top}px;width:200px;height:80px"`;
  res.setHeader("content-type", "text/html");
  res.end(`<title>${req.url}</title><a ${at(0)} href="/link" target="_blank">A link</a><button ${at(100)} onclick="window.open('/open')">Open</button><button id="b" ${at(200)} onclick="this.textContent='Hit'">Hit</button>`);
});
await new Promise((up) => site.listen(0, "127.0.0.1", up));
const url = `http://127.0.0.1:${site.address().port}/`;

async function dial(address) {
  const line = new WebSocket(address);
  await new Promise((up, no) => ((line.onopen = up), (line.onerror = no)));
  let id = 0;
  const open = new Map();
  line.onmessage = ({ data }) => (({ id, result, error }) => open.get(id)?.(result ?? { failed: error?.message }))(JSON.parse(data));
  const ask = (method, params, sessionId) => new Promise((done) => (open.set(++id, done), line.send(JSON.stringify({ id, method, params, sessionId }))));
  const sessions = new Map();
  const at = async (target, method, params) => {
    if (!sessions.has(target)) sessions.set(target, (await ask("Target.attachToTarget", { targetId: target, flatten: true })).sessionId);
    return ask(method, params, sessions.get(target));
  };
  return { ask, at };
}
async function living(profile) {
  for (let i = 0; i < 400; i++) {
    try {
      const [port, path] = readFileSync(join(profile, "DevToolsActivePort"), "utf8").split("\n");
      return `ws://127.0.0.1:${port}${path}`;
    } catch {}
    await sleep(50);
  }
  throw new Error("the browser did not start");
}
const pidOf = async ({ ask }) => (await ask("SystemInfo.getProcessInfo")).processInfo.find((p) => p.type === "browser").id;

/** Does it from the person's program, and says for how long the browser was in front. */
let lost = 0;
async function row(what, browser, act, eye, wait = 1000) {
  await home();
  await sleep(1100);
  const count = async () => (await eye.ask("Target.getTargets")).targetInfos.filter((t) => t.type === "page").length;
  const tabs = await count();
  const from = seen.length;
  const began = Date.now();
  const target = await act();
  await sleep(wait);
  const ups = seen.slice(from).flatMap(([time, pid], i, all) => (pid === browser ? [[time, all[i + 1]?.[0]]] : []));
  const astray = ups.reduce((sum, [a, b]) => sum + (b ?? Infinity) - a, 0);
  lost = Math.max(lost, astray);
  const shown = target && (await eye.at(target, "Runtime.evaluate", { expression: "document.visibilityState" })).result?.value;
  console.log(`  ${what.padEnd(46)} ${astray === 0 ? "front stays" : astray === Infinity ? `TAKES THE FRONT after ${ups.at(-1)[0] - began} ms` : `in front for ${astray} ms, then back`}${shown ? `; its tab is ${shown}` : `; ${(await count()) - tabs} tab opened`}`);
  return target;
}
/** What has to end when we do, whatever happens. */
const ending = new Set([watch]);
/** Everything that opens a tab or turns to one. `eye` looks at the browser past paperhands. */
async function rows(agent, eye, browser) {
  const make = (params) => async () => (await agent.ask("Target.createTarget", { url, ...params })).targetId;
  const press = (target, y) => async () => {
    for (const type of ["mousePressed", "mouseReleased"]) await agent.at(target, "Input.dispatchMouseEvent", { type, x: 50, y, button: "left", clickCount: 1 });
  };
  const a = await row("a new tab", browser, make({}), eye);
  const b = await row("a new tab, focus: false", browser, make({ focus: false }), eye);
  await row("a new tab, background: true", browser, make({ background: true }), eye);
  await row("a press in another tab", browser, async () => (await press(a, 240)(), a), eye);
  await row("Page.navigate there", browser, async () => (await agent.at(a, "Page.navigate", { url: `${url}next` }), a), eye);
  await row("Target.activateTarget", browser, async () => (await agent.ask("Target.activateTarget", { targetId: b }), b), eye);
  await row("Page.bringToFront", browser, async () => (await agent.at(a, "Page.bringToFront"), a), eye);
  await row("a press on a link to a new tab", browser, press(a, 40), eye);
  await row("a press that calls window.open", browser, press(a, 140), eye);
  const { browserContextId } = await agent.ask("Target.createBrowserContext");
  await row("the first tab of a separate context", browser, make({ browserContextId }), eye);
  await row("its second tab", browser, make({ browserContextId }), eye);
  await row("a new window", browser, make({ newWindow: true }), eye);
  return a;
}

async function alone(how, options, args) {
  await home();
  const profile = mkdtempSync(join(tmpdir(), "front-"));
  execFileSync("open", [...options, "-n", "-a", APP, "--args", `--user-data-dir=${profile}`, "--remote-debugging-port=0", "--no-first-run", "--no-default-browser-check", "--use-mock-keychain", ...args]);
  const eye = await dial(await living(profile));
  await sleep(2000);
  const browser = await pidOf(eye);
  console.log(`\n${how}: ${front() === browser ? "it is in front" : "the person stays in front"}`);
  await rows(eye, eye, browser);
  await home();
  put(browser);
  await sleep(800);
  console.log(`the person looks at it (${front() === browser ? "in front" : "NOT in front"}) and goes back:`);
  await rows(eye, eye, browser);
  await eye.ask("Browser.close");
  await sleep(1500);
  rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
}

async function through(behind) {
  await home();
  const dir = mkdtempSync(join(tmpdir(), "front-"));
  const profile = join(dir, "chrome");
  const env = { ...process.env, PAPERHANDS_IN_PAGE: "1", PAPERHANDS_BEHIND: behind, PAPERHANDS_PROFILE: profile, PAPERHANDS_BROWSER: join(APP, "Contents/MacOS", APP.match(/([^/]+)\.app\/?$/)[1]) };
  const ours = spawn(process.execPath, [join(import.meta.dirname, "../dist/cli.js"), "chrome", "--port", "9667"], { env, stdio: ["ignore", "ignore", "inherit"] });
  ending.add(ours);
  const eye = await dial(await living(profile));
  for (let i = 0; i < 100 && !(await fetch("http://127.0.0.1:9667/json/version").catch(() => undefined)); i++) await sleep(100);
  await sleep(2500);
  const agent = await dial("ws://127.0.0.1:9667/");
  const browser = await pidOf(eye);
  console.log(`\nthrough paperhands${behind && ", PAPERHANDS_BEHIND=1"}: ${front() === browser ? "it is in front" : "the person stays in front"}`);
  lost = 0;
  put(browser);
  await sleep(800);
  const page = await rows(agent, eye, browser);
  for (let i = 1; i <= 10; i++) await row(`the link again, ${i}`, browser, async () => {
    for (const type of ["mousePressed", "mouseReleased"]) await agent.at(page, "Input.dispatchMouseEvent", { type, x: 50, y: 40, button: "left", clickCount: 1 });
  }, eye);
  console.log(`  the longest time away from the person's program: ${lost} ms`);
  await home();
  const ended = new Promise((done) => ours.once("exit", done));
  ours.kill();
  await ended;
  await sleep(1000);
  rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}

try {
  if (!process.argv.includes("--ours")) {
    await alone("open -n", [], ["about:blank"]);
    await alone("open -g -n", ["-g"], ["about:blank"]);
    await alone("open -g -n, --no-startup-window", ["-g"], ["--no-startup-window"]);
  }
  await through("");
  await through("1");
} finally {
  await home();
  for (const child of ending) child.kill();
  site.close();
}
process.exit();
