// What can.mjs and hands.mjs share: pictures that are looked at by colour, presses, and windows of Chrome with a button.
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync } from "node:fs";
import { chromium } from "playwright-core";

export const out = process.env.OUT ?? "/tmp";
mkdirSync(out, { recursive: true });
export const wait = (ms) => new Promise((r) => setTimeout(r, ms));

let shots = 0;
/** A picture, and for each colour the box around it and how much of it there is */
export const look = (name, what) => {
  const file = `${out}/${name}-${++shots}-${what}.png`;
  execFileSync("shot", [file]);
  const [w, h] = execFileSync("magick", ["identify", "-format", "%w %h", file]).toString().split(" ").map(Number);
  const raw = execFileSync("magick", [file, "-depth", "8", "rgb:-"], { maxBuffer: 1 << 28 });
  const boxes = {};
  for (const [colour, is] of Object.entries({
    square: (r, g, b) => r > 240 && g < 20 && b > 240,
    hand: (r, g, b) => r < 135 && g > 100 && g < 185 && b > 225,
    button: (r, g, b) => r < 20 && g > 180 && g < 220 && b < 20,
    page: (r, g, b) => r > 250 && Math.abs(g - 238) < 4 && Math.abs(b - 204) < 4,
    other: (r, g, b) => Math.abs(r - 170) < 4 && Math.abs(g - 204) < 4 && b > 250,
  })) {
    let n = 0, x0 = w, x1 = 0, y0 = h, y1 = 0;
    for (let i = 0; i < w * h; i++)
      if (is(raw[i * 3], raw[i * 3 + 1], raw[i * 3 + 2])) {
        const x = i % w, y = (i / w) | 0;
        n++; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      }
    boxes[colour] = n < 100 ? null : { n, at: [Math.round((x0 + x1) / 2), Math.round((y0 + y1) / 2)], box: [x0, y0, x1, y1] };
  }
  return boxes;
};
export const press = (x, y, how = "") => execFileSync("press", [x, y, how].filter((s) => s !== "").map((s) => String(typeof s === "number" ? Math.round(s) : s)));

export const open = async (browser, title, colour, x, y, w, h) => {
  const html = `<title>${title}</title><body style="margin:0;background:${colour}"><button style="position:absolute;left:60px;top:80px;width:200px;height:80px;border:0;background:rgb(0,200,0)" onclick="n++">`;
  const context = await chromium.launchPersistentContext(mkdtempSync("/tmp/profile-"), {
    executablePath: "/usr/bin/chromium", headless: false, viewport: null, ignoreDefaultArgs: ["--enable-automation"],
    args: [`--app=data:text/html,${encodeURIComponent(html + "<script>n=0</script>")}`, `--ozone-platform=${browser}`, `--window-position=${x},${y}`, `--window-size=${w},${h}`, "--no-sandbox", "--test-type", "--disable-gpu"],
  });
  const page = context.pages()[0] ?? (await context.waitForEvent("page"));
  await wait(1200);
  if (process.env.RIG === "sway") execFileSync("swaymsg", [`[title="^${title}"] floating enable, border none, resize set ${w} ${h}, move absolute position ${x} ${y}`]);
  if (process.env.RIG === "hyprland") for (const c of [`togglefloating title:^${title}`, `resizewindowpixel exact ${w} ${h},title:^${title}`, `movewindowpixel exact ${x} ${y},title:^${title}`]) execFileSync("hyprctl", ["dispatch", ...c.split(/ (.*)/s).filter(Boolean)]);
  await wait(500);
  return Object.assign(context, { state: () => page.evaluate(() => ({ clicks: n, focus: document.hasFocus(), x: screenX + (outerWidth - innerWidth) / 2, y: screenY + outerHeight - innerHeight, ratio: devicePixelRatio })) });
};

