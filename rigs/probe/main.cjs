// A see-through window over the whole screen with a square that turns, and a line of commands on stdin: what can Electron do here?
const electron = require("electron");
const { app, BrowserWindow, desktopCapturer, screen } = electron;
const say = (o) => process.stdout.write(`@${JSON.stringify(o)}\n`);
const X11 = app.commandLine.getSwitchValue("ozone-platform") === "x11";

app.whenReady().then(async () => {
  const bounds = screen.getPrimaryDisplay().bounds;
  const win = new BrowserWindow({
    ...bounds,
    title: "probe",
    transparent: true,
    frame: false,
    hasShadow: false,
    resizable: false,
    // Under X11 a window that takes no focus is one that the window manager never gets to see
    focusable: process.env.PROBE_FOCUS === "1",
    skipTaskbar: true,
    show: false,
    enableLargerThanScreen: true,
    ...(process.env.PROBE_TYPE ? { type: process.env.PROBE_TYPE } : {}),
    webPreferences: { backgroundThrottling: false },
  });
  win.setIgnoreMouseEvents(true);
  if (process.env.PROBE_TOP !== "0") win.setAlwaysOnTop(true, "screen-saver");
  win.setVisibleOnAllWorkspaces(true);
  await win.loadFile(`${__dirname}/probe.html`);
  win.showInactive();
  if (X11) win.setBounds(bounds);
  const windows = async () =>
    (await desktopCapturer.getSources({ types: ["window"], thumbnailSize: { width: 0, height: 0 } })).map((s) => [s.id, s.name]);
  const page = (code) => win.webContents.executeJavaScript(code);
  setTimeout(async () => say({ ready: true, bounds: win.getBounds(), display: bounds, page: await page("seen()") }), 1500);
  let rest = "";
  process.stdin.on("data", async (chunk) => {
    rest += chunk;
    for (let end; (end = rest.indexOf("\n")) >= 0; ) {
      const code = rest.slice(0, end);
      rest = rest.slice(end + 1);
      try {
        const run = new Function("win", "electron", "windows", "page", `return (async () => (${code}))()`);
        say({ value: (await run(win, electron, windows, page)) ?? null });
      } catch (e) {
        say({ error: String(e) });
      }
    }
  });
  process.stdin.on("end", () => app.quit());
});
