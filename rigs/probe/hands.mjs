// desk DESKTOP node hands.mjs: the hands themselves (app/, see app.sh) between two windows of Chrome, spoken to through their socket
import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import { connect } from "node:net";
import { look, open, out, press, wait } from "./desk.mjs";

const name = `hands-${process.env.RIG}`;
const said = { desktop: process.env.RIG };
const a = await open("x11", "Alpha", "#ffeecc", 100, 80, 700, 500);
const s = await a.state();
const at = [s.x + 160, s.y + 120];
press(...at);

const app = spawn(`${import.meta.dirname}/../app/node_modules/.bin/paperhands`, ["app"], { stdio: "ignore" });
let line;
for (let i = 0; !line && i < 300; i++) {
  await wait(100);
  line = await new Promise((r) => { const c = connect(`${process.env.XDG_RUNTIME_DIR}/paperhands.sock`, () => r(c)).on("error", () => r()); });
}
const tell = (o) => line.write(`${JSON.stringify(o)}\n`);
/** Milliseconds until the hand is there */
const go = async (o) => {
  const from = performance.now();
  tell(o);
  await Promise.race([new Promise((r) => line.once("data", r)), wait(4000)]);
  return Math.round(performance.now() - from);
};
const alpha = { window: { title: "Alpha" } };
const count = (seen) => seen.hand?.n ?? 0;

tell({ agent: "rig" });
said.first = await go({ act: "press", x: at[0], y: at[1], ms: 450, hold: true, ...alpha });
said.focusKept = (await a.state()).focus;
let seen = look(name, "press");
said.shown = count(seen);
said.fingertip = { wanted: at, topOfHand: seen.hand && [seen.hand.box[0], seen.hand.box[1]] };
press(...at);
tell({ lift: true });
said.clickThrough = (await a.state()).clicks === 2;

const b = await open("x11", "Beta", "#aaccff", 420, 260, 700, 480);
said.second = await go({ act: "press", x: 600, y: 430, ms: 450, hold: true, ...alpha });
await wait(200);
const under = (seen = look(name, "under"));
said.underTheOther = { onBeta: count(under) };
tell({ lift: true });
await go({ act: "press", x: 300, y: 300, ms: 450, hold: true, ...alpha });
await wait(200);
said.onItsOwn = count(look(name, "own"));
press(180, 480); // Alpha comes to the front, and its hand stays on it
await wait(500);
said.afterItsWindowCameUp = count(look(name, "up"));
tell({ lift: true });
await go({ act: "press", x: 900, y: 600, ms: 450, hold: true });
await wait(200);
said.aboveEverything = count(look(name, "any"));
said.betaClicks = (await b.state()).clicks;
tell({ act: "bye", x: 0, y: 0, ms: 300 });
const left = performance.now();
let still;
while ((still = count(look(name, "bye"))) > 1000 && performance.now() - left < 9000) await wait(100);
said.gone = still > 1000 ? "never" : Math.round(performance.now() - left);
writeFileSync(`${out}/${name}.json`, JSON.stringify(said, null, 1));
console.log(JSON.stringify(said));
app.kill();
await Promise.race([Promise.all([a.close(), b.close()]), wait(3000)]);
process.exit(0);
