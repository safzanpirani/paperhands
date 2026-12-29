// desk DESKTOP node can.mjs [x11|wayland of the probe] [x11|wayland of Chrome] [more switches for Electron]: what can a see-through Electron window do on this desktop?
import { spawn, execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import * as desk from "./desk.mjs";

const [hand = "x11", browser = "x11", ...more] = process.argv.slice(2);
const { out, wait, press } = desk;
const name = `${process.env.RIG}-${hand}-${browser}${process.env.PROBE_TAG ?? ""}`;
const look = (what) => desk.look(name, what);
const open = (...a) => desk.open(browser, ...a);
const said = { desktop: process.env.RIG, probe: hand, chrome: browser, more };

const a = await open("Alpha", "#ffeecc", 100, 80, 700, 500);
let seen = look("browser");
const at = seen.button?.at ?? [260, 200];
press(...at);
let state = await a.state();
said.press = state.clicks === 1;
said.pageKnowsWhere = { itSays: [state.x + 160, state.y + 120], itIs: at };

const probe = spawn(`${import.meta.dirname}/node_modules/electron/dist/electron`, [import.meta.dirname, `--ozone-platform=${hand}`, "--no-sandbox", ...more], { stdio: ["pipe", "pipe", "pipe"] });
const lines = createInterface({ input: probe.stdout });
let answer;
const answers = [];
lines.on("line", (l) => l[0] === "@" && (answer ? answer(JSON.parse(l.slice(1))) : answers.push(JSON.parse(l.slice(1)))));
let log = "";
probe.stderr.on("data", (d) => (log += d));
const next = () => answers.length ? answers.shift() : Promise.race([new Promise((r) => (answer = r)), wait(20000).then(() => ({ error: "no answer" }))]).finally(() => (answer = undefined));
const ask = (code) => (probe.stdin.write(code.replaceAll("\n", " ") + "\n"), next());

said.start = await next();
said.focusKept = (await a.state()).focus;
await wait(700);
seen = look("over");
said.seeThrough = (seen.page?.n ?? 0) > 50000;
said.shown = seen.square && { wanted: [400, 300], is: seen.square.at };
await ask(`page("x=${at[0]};y=${at[1]};0")`);
await wait(300);
press(...at);
state = await a.state();
said.clickThrough = state.clicks === 2;
await wait(300);
seen = look("pressed");
said.staysAbove = !!seen.square && Math.abs(seen.square.at[0] - at[0]) < 12;
const id = (list, title) => list?.value?.find?.((w) => w[1].startsWith(title))?.[0];
const list = await ask("windows()");
said.windows = list.value ?? list.error;

// a second window over the first: the hand above everything, then right above the first one
const b = await open("Beta", "#aaccff", 420, 260, 700, 480);
await ask(`page("x=560;y=400;0")`);
await wait(400);
said.aboveNewWindow = !!look("two").square;
// on Wayland desktops desktopCapturer asks the portal even under XWayland; X11 itself tells the number of a window
let alpha = id(list, "Alpha");
if (hand === "x11" && browser === "x11") alpha = `window:${execFileSync("xdotool", ["search", "--name", "^Alpha$"]).toString().trim().split("\n").at(-1)}:0`;
if (alpha) {
  said.moveAbove = await ask(`(win.setAlwaysOnTop(false), win.moveAbove("${alpha}"), 1)`);
  await wait(700);
  const under = look("between-covered");
  await ask(`page("x=300;y=250;0")`);
  await wait(400);
  const on = look("between-free");
  said.between = { hiddenByTheOther: !under.square, shownOnItsOwn: !!on.square, pageStillSeen: !!on.page };
}
said.end = (await ask("page('seen()')")).value;
writeFileSync(`${out}/${name}.log`, log);
writeFileSync(`${out}/${name}.json`, JSON.stringify(said, null, 1));
console.log(JSON.stringify(said));
probe.kill();
await Promise.race([Promise.all([a.close(), b.close()]), wait(3000)]);
process.exit(0);
