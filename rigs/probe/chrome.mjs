// desk DESKTOP node chrome.mjs: `paperhands chrome` (app/, see app.sh) with Playwright as the agent. Did every input arrive, and with a hand?
import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { chromium } from "playwright-core";
import { look, out, wait } from "./desk.mjs";

const name = `chrome-${process.env.RIG}${process.env.PROBE_TAG ?? ""}`;
const said = { desktop: process.env.RIG };
// PLAIN=1: the same without paperhands, for comparison
const program = process.env.PLAIN ? spawn("sh", ["-c", "echo 9333; exec chromium --remote-debugging-port=9333 --no-first-run --ozone-platform=x11 --user-data-dir=/tmp/plain about:blank"]) : spawn(`${import.meta.dirname}/../app/node_modules/.bin/paperhands`, ["chrome", ...process.argv.slice(2)], { stdio: ["ignore", "pipe", "pipe"] });
const heard = [];
const ready = new Promise((r) => createInterface({ input: program.stdout }).on("line", (l) => (heard.push(l), l.includes("9333") && r())));
createInterface({ input: program.stderr }).on("line", (l) => heard.push(`! ${l}`));
const from = Date.now();
await Promise.race([ready, wait(30000)]);
if (process.env.PLAIN) await wait(4000);
said.ready = Date.now() - from;
try {
  const browser = await chromium.connectOverCDP("http://127.0.0.1:9333", { timeout: 20000 });
  const page = browser.contexts()[0].pages()[0] ?? (await browser.contexts()[0].newPage());
  await page.goto("about:blank"); // the page of a new tab lets nobody write into it
  await page.setContent(`<title>Order</title><style>body{font:18px sans-serif;margin:40px;background:#ffeecc}*{margin:6px}#l{height:120px;overflow:auto;background:white;width:300px}#l p{height:40px}</style>
    <h2>A kite, please</h2><input id=who placeholder=Name> <label><input type=checkbox id=gift>as a gift</label> <select id=c><option>red<option>blue</select>
    <button id=buy onclick="n.textContent=+n.textContent+1">Order</button> <b id=n>0</b> <input type=range id=r value=0 style="width:300px"><div id=l>${"<p>line</p>".repeat(30)}</div><script>moves = 0; r.addEventListener("pointermove", (e) => (moves += e.buttons)); addEventListener("click", (e) => (window.at ??= []).push([e.screenX, e.screenY, e.isTrusted]), true)</script>`);
  let watching = !process.env.BLIND, most = 0; // BLIND=1: no pictures, which cost this process time of its own
  const watch = (async () => { while (watching) { most = Math.max(most, look(name, "at").hand?.n ?? 0); await wait(150); } })();
  const steps = {
    click: () => page.click("#buy"), type: () => page.type("#who", "Mia", { delay: 40 }), fill: () => page.fill("#who", "Mia Paper"), check: () => page.check("#gift"),
    scroll: async () => { await page.hover("#l"); await page.mouse.wheel(0, 200); await wait(300); },
    drag: async () => { const b = await page.locator("#r").boundingBox(); await page.mouse.move(b.x + 8, b.y + b.height / 2); await page.mouse.down(); await page.mouse.move(b.x + 200, b.y + b.height / 2, { steps: 10 }); await page.mouse.up(); },
    again: () => page.click("#buy"),
  };
  said.ms = {};
  for (const [what, run] of Object.entries(steps)) { const t = Date.now(); await run(); said.ms[what] = Date.now() - t; await wait(250); }
  said.page = await page.evaluate(() => ({ n: n.textContent, who: who.value, gift: gift.checked, scrolled: l.scrollTop, at, moves, screen: [screenX, screenY], ratio: devicePixelRatio }));
  watching = false; await watch;
  said.mostHand = most;
  if (process.env.PLAIN) throw "plain";
  const { drawn, hands, presses, inputs } = await (await fetch("http://127.0.0.1:9333/paperhands")).json();
  Object.assign(said, { drawn, hands, presses, inputs });
  await browser.close();
} catch (e) { said.error = String(e).slice(0, 600); look(name, "error"); }
said.heard = heard;
writeFileSync(`${out}/${name}.json`, JSON.stringify(said, null, 1));
console.log(JSON.stringify(said));
program.kill("SIGINT");
await Promise.race([new Promise((r) => program.on("exit", r)), wait(4000)]);
process.exit(0);
