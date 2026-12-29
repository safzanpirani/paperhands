// Does the hand lie between two windows of another program? Run it with Electron while `paperhands app` runs:
//
//   OUT=/tmp electron rigs/between.mjs
//
// The hand reaches to the blue window at a place beside the orange one, which covers it. Its arm must go behind the
// orange window. Then the blue one comes to the front, and the hand with it. It takes a picture each time;
// SHOT names a program that does, for macOS ("screencapture -x") and Wayland, which do not let us.
// Where windows cannot lie between others (Wayland), the hand stays above both.
import { execSync } from "node:child_process";
import { connect } from "node:net";
import { homedir } from "node:os";
import { readFileSync, writeFileSync } from "node:fs";
import { app, BrowserWindow, desktopCapturer, screen } from "electron";

if (process.platform === "darwin") app.setActivationPolicy("accessory");
const pause = (ms) => new Promise((go) => setTimeout(go, ms));
const socket =
  process.env.PAPERHANDS_SOCKET ??
  (process.platform === "win32" ? readFileSync(`${homedir()}/.paperhands/pipe`, "utf8").split("\n")[0] : process.env.XDG_RUNTIME_DIR ? `${process.env.XDG_RUNTIME_DIR}/paperhands.sock` : `${homedir()}/.paperhands/sock`);
async function picture(name) {
  const file = `${process.env.OUT ?? "."}/${name}.png`;
  if (process.env.SHOT) return execSync(`${process.env.SHOT} ${file}`, { stdio: "inherit", windowsHide: true });
  const { size, scaleFactor } = screen.getPrimaryDisplay();
  const [seen] = await desktopCapturer.getSources({ types: ["screen"], thumbnailSize: { width: size.width * scaleFactor, height: size.height * scaleFactor } });
  writeFileSync(file, seen.thumbnail.toPNG());
}
const paint = (colour, text) => `data:text/html,<title>${text}</title><body style="margin:0;background:${colour};font:700 30px sans-serif;color:white;padding:24px">${text}`;

app.on("window-all-closed", () => {});
// Not awaited here: Electron gets ready only when this file has been read to its end.
app.whenReady().then(async () => {
  const { x, y } = screen.getPrimaryDisplay().workArea;
  const open = async (colour, text, bounds) => {
    const window = new BrowserWindow({ ...bounds, show: false, title: text });
    await window.loadURL(paint(colour, text));
    window.showInactive();
    return window;
  };
  const blue = await open("steelblue", "blue", { x: x + 80, y: y + 60, width: 620, height: 420 });
  const orange = await open("darkorange", "orange", { x: x + 330, y: y + 330, width: 560, height: 330 });
  orange.moveAbove(blue.getMediaSourceId());
  await pause(400);

  const line = connect(socket).setEncoding("utf8");
  let heard;
  line.on("data", (text) => heard?.(text));
  const say = (what) => line.write(`${JSON.stringify(what)}\n`);
  const ask = (what) => new Promise((go) => ((heard = go), say(what)));
  const frame = blue.getBounds();
  const at = { x: frame.x + 400, y: frame.y + 200 };
  say({ agent: "between", colour: "coral", name: "between" });
  // PRESS="press" is a program that presses the mouse at X Y for real. The hand must let it through.
  const press = async (when) => {
    if (!process.env.PRESS) return;
    await blue.webContents.executeJavaScript("clicks = 0; onclick = () => clicks++; 0");
    execSync(`${process.env.PRESS} ${at.x} ${at.y}`);
    await pause(400);
    console.log(`a click ${when}: ${await blue.webContents.executeJavaScript("clicks")}`);
  };
  await press("before the hand comes");
  const begun = Date.now();
  await ask({ act: "press", ...at, ms: 500, hold: true, window: { pid: process.pid, title: "blue", rect: [frame.x, frame.y, frame.width, frame.height] } });
  console.log(`arrived after ${Date.now() - begun} ms`);
  await pause(300);
  console.log(await ask({ ask: "state" }));
  await picture("between-1-behind");
  await press("with the hand");
  blue.moveAbove(orange.getMediaSourceId());
  await pause(600);
  await picture("between-2-follows");
  orange.moveAbove(blue.getMediaSourceId());
  await pause(600);
  await picture("between-3-behind-again");
  blue.hide();
  await pause(1300);
  await picture("between-4-gone");
  say({ lift: true });
  line.end();
  await pause(200);
  app.exit(0);
});
