// A hand packs a bag on a page of our own. It takes the same way as every agent: it says over the socket what it is
// about to do, waits for the hand, and then sends the page a real press, letter or turn of the wheel.
import { once as event } from "node:events";
import { join } from "node:path";
import { BrowserWindow, screen } from "electron";
import type { Act } from "../protocol.ts";
import { Hand } from "./client.ts";

const WAY = 520;
const BEAT = 105;
const pause = (ms: number) => new Promise((go) => setTimeout(go, ms));

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** What the demo needs of a hand. */
type Paw = Pick<Hand, "go" | "lift" | "end">;

/** A hand inside the page, for a screen on which it cannot lie: the page of the hand in a frame over ours. */
async function inside(window: BrowserWindow): Promise<Paw> {
  const page = window.webContents;
  await page.executeJavaScript(
    `new Promise((go) => { const f = document.createElement("iframe"); f.src = "index.html"; f.style.cssText = "position:fixed;inset:0;width:100%;height:100%;border:0;pointer-events:none;color-scheme:normal"; f.onload = go; document.body.append(f); }).then(() => 0)`,
  );
  const run = (code: string) => page.mainFrame.frames[0]?.executeJavaScript(code).catch(() => {});
  await run(`arrived = {}; window.webkit = { messageHandlers: { hand: { postMessage: (m) => arrived[m.arrived]?.() } } }; paperWarm("blue"); 0`);
  let seq = 0;
  return {
    async go({ width = 2, x, y, ...act }) {
      const inner = window.getContentBounds();
      const job = { amount: 0, side: "bottom", ...act, seq: ++seq, x: x - inner.x, y: y - inner.y, w: width, colour: "blue", stay: act.act !== "bye" };
      await Promise.race([run(`new Promise((go) => { arrived[${seq}] = () => go(0); paperGo(${JSON.stringify(job)}); })`), pause(act.ms + 2000)]);
    },
    lift: () => void run("paperLift(); 0"),
    end: () => {},
  };
}

/** Shows the demo until its window is closed, or only one time. */
export async function demo(once: boolean, inPage = false) {
  const { workArea } = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const [width, height] = [620, Math.min(640, workArea.height - 60)];
  const window = new BrowserWindow({ width, height, x: Math.round(workArea.x + (workArea.width - width) / 2), y: Math.round(workArea.y + (workArea.height - height) / 2),  show: false, resizable: false, fullscreenable: false, maximizable: false, autoHideMenuBar: true, title: "Weekend by the sea", backgroundColor: "#efe9dc", webPreferences: { backgroundThrottling: false } });
  const { promise: closed, resolve } = Promise.withResolvers<void>();
  window.once("closed", resolve);
  const page = join(import.meta.dirname, "web/demo.html");
  const painted = event(window, "ready-to-show");
  await window.loadFile(page);
  await painted;
  // It comes into sight, but whoever is typing somewhere goes on typing there.
  window.showInactive();
  // Started by a program that is not in front, Windows puts it behind all others.
  if (process.platform === "win32") window.moveTop();
  const own = async (): Promise<Paw> => (inPage ? inside(window) : Hand.open({ agent: `demo ${process.pid}` }));
  let hand = await own();
  if (hand instanceof Hand && hand.off) console.error(hand.off);
  let busy = false;
  const play = async () => {
    if (busy) return;
    busy = true;
    try {
      await pack(window, hand);
    } catch (error) {
      if (!window.isDestroyed()) throw error;
    } finally {
      busy = false;
    }
  };
  window.webContents.on("did-navigate-in-page", async () => {
    if (busy) return;
    await window.loadFile(page);
    if (inPage) hand = await own();
    await play();
  });
  await pause(500);
  await play();
  if (once) {
    await pause(2600);
    if (!window.isDestroyed()) window.close();
  }
  await closed;
  hand.end();
}

async function pack(window: BrowserWindow, hand: Paw) {
  const { webContents: page } = window;
  const lines = page.debugger;
  if (!lines.isAttached()) lines.attach();
  const mouse = (type: string, x: number, y: number, more = {}) => lines.sendCommand("Input.dispatchMouseEvent", { type, x, y, ...more });
  const box = (code: string): Promise<Box> => page.executeJavaScript(`(({ x, y, width, height }) => ({ x, y, width, height }))((${code}).getBoundingClientRect())`);
  const go = (act: Omit<Act, "x" | "y" | "ms">, x: number, y: number) => {
    const inner = window.getContentBounds();
    const { x: left, y: top, width, height } = window.getBounds();
    return hand.go({ ...act, x: inner.x + x, y: inner.y + y, ms: WAY, window: { pid: process.pid, title: window.getTitle(), rect: [left, top, width, height] } });
  };

  const press = async (code: string, act: "press" | "toggle" = "press", at = 0.5) => {
    const { x, y, width, height } = await box(code);
    const [px, py] = [x + width * at, y + height / 2];
    await go({ act, hold: true, width }, px, py);
    await mouse("mouseMoved", px, py);
    await mouse("mousePressed", px, py, { button: "left", clickCount: 1 });
    await pause(70);
    await mouse("mouseReleased", px, py, { button: "left", clickCount: 1 });
    hand.lift();
    await pause(act === "toggle" ? 330 : 240);
  };
  const type = async (code: string, text: string) => {
    const { x, y, width, height } = await box(code);
    await go({ act: "type", hold: true, width, amount: text.length, letter: 8.4, beat: BEAT }, x + width / 2, y + height / 2 - 6);
    for (const letter of text) {
      await lines.sendCommand("Input.insertText", { text: letter });
      await pause(BEAT);
    }
    hand.lift();
    await pause(260);
  };
  const scroll = async (code: string, far: number) => {
    const { x, y, width, height } = await box(code);
    const [px, py] = [x + width * 0.72, y + height / 2];
    const push = 480;
    await go({ act: "scroll", hold: true, amount: far, push }, px, py + (Math.sign(far) * Math.min(260, Math.abs(far))) / 2);
    // The page goes with the finger: the same curve as in the hand's page.
    let gone = 0;
    for (const begun = Date.now(); gone < far; ) {
      const t = Math.min(1, (Date.now() - begun) / push);
      const now = Math.round(far * (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2));
      if (now > gone) await mouse("mouseWheel", px, py, { deltaX: 0, deltaY: now - gone });
      gone = now;
      await pause(14);
    }
    hand.lift();
    await pause(240);
  };
  const row = (name: string) => `[...document.querySelectorAll("li")].find((li) => li.textContent === ${JSON.stringify(name)}).querySelector("input")`;

  await press(`document.getElementById("thing")`, "press", 0.12);
  await type(`document.getElementById("thing")`, "Paper plane");
  await press(`document.querySelector("form button")`);
  await press(row("Paper plane"), "toggle");
  await press(row("Towels"), "toggle");
  await scroll(`document.getElementById("list")`, 240);
  await press(row("Beach ball"), "toggle");
  await press(`document.getElementById("done")`);
  await hand.go({ act: "bye", sign: "wave", x: 0, y: 0, ms: 0 });
}
