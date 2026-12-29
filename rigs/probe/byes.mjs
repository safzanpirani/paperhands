// desk DESKTOP node byes.mjs: comes and leaves twelve times; how long does the hand stay after its goodbye?
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { connect } from "node:net";
import { look, open, wait } from "./desk.mjs";
await open("x11", "Alpha", "#ffeecc", 100, 80, 700, 500);
spawn(`${import.meta.dirname}/../app/node_modules/.bin/paperhands`, ["app"], { stdio: "ignore" });
let line;
const dial = () => new Promise((r) => { const c = connect(`${process.env.XDG_RUNTIME_DIR}/paperhands.sock`, () => r(c)).on("error", () => r()); });
for (let i = 0; !line && i < 300; i++) { await wait(100); line = await dial(); }
const tell = (o) => line.write(`${JSON.stringify(o)}\n`);
tell({ agent: "rig" });
const n = () => look("byes", "x").hand?.n ?? 0;
const got = [];
for (let i = 0; i < 12; i++) {
  const w = i % 2 ? { window: { title: "Alpha" } } : {};
  let t = performance.now();
  tell({ act: "press", x: 300 + 20 * i, y: 300, ms: 450, hold: true, ...w });
  const ok = await Promise.race([new Promise((r) => line.once("data", () => r(1))), wait(4000)]);
  const came = Math.round(performance.now() - t), there = n();
  tell({ lift: true }); await wait(200);
  tell({ act: "bye", x: 0, y: 0, ms: 300 });
  t = performance.now(); let k; const trace = [];
  while ((k = n()) > 1000 && performance.now() - t < 9000) trace.push(k);
  got.push([i % 2 ? "alpha" : "any", came, there, Math.round(performance.now() - t), trace.length > 6 ? trace.slice(-4).join("/") : ""]);
  await wait(i % 3 ? 300 : 1500);
}
console.log(JSON.stringify(got)); console.log(readFileSync(`${process.env.HOME}/.paperhands/log`, "utf8").split("\n").filter((l) => !/dbus/.test(l)).slice(-8).join("\n").slice(0, 1200));
process.exit(0);
