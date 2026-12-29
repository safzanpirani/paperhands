// desk DESKTOP node late.mjs: a frame whose time lies before the goodbye; the hand must leave all the same. Takes the page of the hands in app/.
import { chromium } from "playwright-core";
const b = await chromium.launch({ executablePath: "/usr/bin/chromium", args: ["--no-sandbox", "--ignore-gpu-blocklist", "--enable-unsafe-swiftshader"] });
const p = await b.newPage({ viewport: { width: 900, height: 700 } });
const errors = [];
p.on("pageerror", (e) => errors.push(e.message.slice(0, 80)));
await p.addInitScript(() => {
  window.told = []; window.webkit = { messageHandlers: { hand: { postMessage: (m) => told.push(m) } } };
  const raf = requestAnimationFrame.bind(window); window.requestAnimationFrame = (f) => raf((t) => f(window.late ? (window.late = 0, performance.now() - 5000) : t));
});
await p.goto(`file://${import.meta.dirname}/../app/node_modules/paperhands/dist/app/web/index.html`);
await p.waitForFunction(() => window.paperGo);
await p.evaluate(() => paperGo({ act: "press", seq: 1, x: 400, y: 300, w: 0, ms: 300, colour: "blue", stay: true, amount: 0, hold: true }));
await p.waitForFunction(() => told.some((m) => m.arrived === 1), null, { timeout: 20000 });
await p.evaluate(() => { paperLift(); window.late = 1; paperGo({ act: "bye", seq: 2, x: 0, y: 0, w: 0, ms: 300, colour: "blue", stay: false, amount: 0 }); });
const gone = await p.waitForFunction(() => told.some((m) => m.gone), null, { timeout: 15000 }).then(() => true, () => false);
console.log("gone:", gone, errors);
process.exit(gone && !errors.length ? 0 : 1);
