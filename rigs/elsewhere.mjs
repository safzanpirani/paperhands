// Is there no hand where nobody can see its window? Run it with Electron while `paperhands app` runs:
//
//   OUT=/tmp AWAY="…" BACK="…" electron rigs/elsewhere.mjs
//
// The hand works in the blue window. Then the person goes to another desktop (AWAY), and comes back (BACK). On macOS
// a full-screen window of our own does that, and takes the front for these seconds. SHOT names a program that takes a picture.
import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { connect } from "node:net";
import { homedir } from "node:os";
import { app, BrowserWindow, screen } from "electron";

const mac = process.platform === "darwin";
const pause = (ms) => new Promise((go) => setTimeout(go, ms));
const socket =
  process.env.PAPERHANDS_SOCKET ??
  (process.platform === "win32" ? readFileSync(`${homedir()}/.paperhands/pipe`, "utf8").split("\n")[0] : process.env.XDG_RUNTIME_DIR ? `${process.env.XDG_RUNTIME_DIR}/paperhands.sock` : `${homedir()}/.paperhands/sock`);
const picture = (name) => process.env.SHOT && execSync(`${process.env.SHOT} ${process.env.OUT ?? "."}/${name}.png`, { stdio: "inherit", windowsHide: true });
const paint = (colour, text) => `data:text/html,<title>${text}</title><body style="margin:0;background:${colour};font:700 30px sans-serif;color:white;padding:24px">${text}`;
let wrong = 0;
function check(what, good, more = "") {
  if (!good) wrong++;
  console.log(`${good ? "ok   " : "WRONG"} ${what} ${more}`);
}

app.on("window-all-closed", () => {});
app.whenReady().then(async () => {
  const { x, y } = screen.getPrimaryDisplay().workArea;
  const open = async (colour, text, bounds) => {
    const window = new BrowserWindow({ ...bounds, show: false, title: text });
    await window.loadURL(paint(colour, text));
    window.showInactive();
    if (process.platform === "win32") window.moveTop();
    return window;
  };
  const blue = await open("steelblue", "blue", { x: x + 80, y: y + 60, width: 620, height: 420 });
  await pause(500);
  const line = connect(socket).setEncoding("utf8");
  let heard;
  line.on("data", (text) => heard?.(text));
  const say = (what) => line.write(`${JSON.stringify(what)}\n`);
  const ask = (what) => new Promise((go) => ((heard = go), say(what)));
  const press = async (hold = true, on = blue) => {
    const { x: left, y: top, width, height } = on.getBounds();
    const began = Date.now();
    await ask({ act: "press", x: left + 400, y: top + 200, ms: 500, hold, window: { pid: process.pid, title: on.getTitle(), rect: [left, top, width, height] } });
    return Date.now() - began;
  };
  const visible = async () => JSON.parse(await ask({ ask: "state" })).hands.find((h) => h.agent === "elsewhere").visible;
  let green;
  const away = async () => {
    if (process.env.AWAY) return void execSync(process.env.AWAY, { stdio: "ignore", windowsHide: true });
    green = await open("seagreen", "green", { x: x + 200, y: y + 100, width: 600, height: 400 });
    const there = new Promise((go) => green.once("enter-full-screen", go));
    app.focus({ steal: true });
    green.focus();
    green.setFullScreen(true);
    await there;
  };
  const back = async () => {
    if (process.env.BACK) return void execSync(process.env.BACK, { stdio: "ignore", windowsHide: true });
    const there = new Promise((go) => green.once("leave-full-screen", go));
    green.setFullScreen(false);
    await there;
    green.destroy();
  };

  say({ agent: "elsewhere", colour: "coral" });
  await press();
  check("a window in sight has a hand", await visible());
  await away();
  await pause(700);
  check("it goes with its window to the other desktop", !(await visible()));
  picture("elsewhere-1-away");
  const quick = await press();
  await pause(300);
  check("an act out of sight is answered at once", quick < 100, `${quick} ms`);
  check("and shows no hand", !(await visible()));
  picture("elsewhere-2-act-away");
  // An agent whose window is on this desktop gets its hand here.
  const here = green ?? (await open("firebrick", "red", { x: x + 200, y: y + 100, width: 600, height: 400 }));
  await pause(300);
  await press(true, here);
  await pause(300);
  check("a window on the other desktop has a hand there", await visible());
  picture("elsewhere-2b-there");
  await press(false);
  if (here !== green) here.destroy();
  await back();
  await pause(1200);
  await press();
  check("back in sight the next act has a hand", await visible());
  picture("elsewhere-3-back");
  await pause(800);
  picture("elsewhere-3b-back");
  // The hand holds something, and the person only looks away.
  await away();
  await pause(700);
  await back();
  await pause(1200);
  check("a hand that is still at work comes back with its window", await visible());
  picture("elsewhere-4-still-there");
  await pause(1500);
  picture("elsewhere-5-and-later");
  blue.minimize();
  await pause(1000);
  const small = await press();
  check("a minimised window has none either", !(await visible()) && small < 100, `${small} ms`);
  blue.restore();
  await pause(1000);
  await press();
  check("restored it has one", await visible());
  if (mac) {
    app.hide();
    await pause(700);
    check("a hidden program has none", !(await visible()) && (await press()) < 100);
  }
  line.end();
  await pause(200);
  app.exit(wrong ? 1 : 0);
});
