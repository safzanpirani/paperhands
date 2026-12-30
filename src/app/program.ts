// The program that draws the hands (Electron). `--stay` keeps it when no agent is left, `--demo` shows the demo too,
// `--page` has the hand of the demo inside its page.
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { app } from "electron";
import { logPath } from "../protocol.ts";
import { demo } from "./demo.ts";
import { fail } from "./fail.ts";
import { giveUp, refusal } from "./give-up.ts";
import { Hands } from "./hands.ts";
import { missing } from "./native.ts";
import processes from "./processes-mac.ts";
import { Shown, SHOW } from "./shown.ts";
import { type Door, listen, open } from "./socket.ts";
import { NO_GRAPHICS, nowhere } from "./launch.ts";
import { system } from "./windows.ts";

/** So long the hands wait for another agent, in milliseconds. */
const ALONE = 60_000;
/** The process of the graphics card may end once in so long: a new driver, a screen plugged in, Remote Desktop. */
const ONCE = 10 * 60_000;

let [stay, show, once, page] = ["--stay", "--demo", "--once", "--page"].map((flag) => process.argv.includes(flag));

// Before anything else: a program with a face in the Dock would come to the front.
if (process.platform === "darwin") app.setActivationPolicy("accessory");
app.setPath("userData", join(logPath(), "..", "electron"));
// Hands lie above and behind other windows all day; Chromium must not stop drawing them for that.
app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");
app.commandLine.appendSwitch("disable-features", "CalculateNativeWinOcclusion,MacWebContentsOcclusion");
// Without a graphics card the processor draws. Chromium does that only for pages one trusts, and on Linux not at all
// unless it forgets its list of slow drivers. The page is ours.
app.commandLine.appendSwitch("enable-unsafe-swiftshader");
if (process.platform === "linux") app.commandLine.appendSwitch("ignore-gpu-blocklist");
app.on("window-all-closed", () => {});
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(signal, () => app.quit());

async function start() {
  await app.whenReady();
  // Where a window over everything would be a black box, the demo still works inside its own.
  if (show && (page || nowhere())) return void demo(once!, true).then(() => app.quit());
  const lost = missing();
  const others = lost ? undefined : system();
  const why = lost ?? refusal(others);
  if (why) {
    if (!show) return giveUp(why);
    console.error(`The hand works inside the page: ${why}.`);
    return void demo(once!, true).then(() => app.quit());
  }
  let end: NodeJS.Timeout | undefined;
  const changed = (agents: number) => {
    clearTimeout(end);
    if (!agents && !stay && !show) end = setTimeout(() => app.quit(), ALONE);
  };
  let hands: Hands | undefined;
  let apps: Door | undefined;
  let opening = false;
  // Only for `paperhands on`: whoever has hands in the browser alone did not ask for them. No fault here may end those.
  const showApps = async () => {
    if (process.platform !== "darwin" || apps || opening) return;
    opening = true;
    hands!.apps = undefined;
    let why = "";
    try {
      mkdirSync(dirname(SHOW), { recursive: true, mode: 0o700 });
      apps = (await open(SHOW, new Shown(processes()).serve, "PAPERHANDS_SHOW")) || undefined;
      if (!apps) why = "another program already shows what agents do in Mac apps";
    } catch (error) {
      why = (error as Error).message;
    }
    opening = false;
    console.log(why ? `no hands in Mac apps: ${why}` : "agents that use Mac apps get a hand");
    hands!.apps = why || true;
  };
  app.once("will-quit", () => apps?.close());
  const door = await listen((line) => hands!.serve(line));
  if (door) {
    let working = 0;
    hands = new Hands(others, (agents) => changed((working = agents)), (on) => {
      hands!.staying = stay = on;
      changed(working);
      if (on) void showApps();
    });
    hands.staying = stay!;
    changed(0);
    if (stay) void showApps();
    let ended = -Infinity;
    let over = false;
    app.once("before-quit", () => (over = true));
    app.on("child-process-gone", (_, { type, reason }) => {
      // Ctrl-C ends it together with us.
      if (type !== "GPU" || reason === "clean-exit" || over) return;
      console.error(`the process of the graphics card has ended: ${reason}`);
      if (Date.now() - ended < ONCE) return giveUp(NO_GRAPHICS);
      ended = Date.now();
      hands!.renew();
    });
    app.once("will-quit", () => door.close());
    console.log(`the hands listen on ${door.path}`);
  } else if (!show) {
    console.log("other hands are already at work");
    return app.quit();
  }
  if (show) {
    await demo(once!);
    app.quit();
  }
}

start().catch(fail);
