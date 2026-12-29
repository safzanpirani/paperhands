// desk DESKTOP node series.mjs: one press on a window, a picture every 100 ms, to see when the hand comes
import { spawn } from "node:child_process";
import { connect } from "node:net";
import { look, open, press, wait } from "./desk.mjs";
const a = await open("x11", "Alpha", "#ffeecc", 100, 80, 700, 500);
const app = spawn(`${import.meta.dirname}/../app/node_modules/.bin/paperhands`, ["app"], { stdio: "ignore" });
let line;
for (let i = 0; !line && i < 300; i++) { await wait(100); line = await new Promise((r) => { const c = connect(`${process.env.XDG_RUNTIME_DIR}/paperhands.sock`, () => r(c)).on("error", () => r()); }); }
const from = Date.now();
line.on("data", (d) => console.log(Date.now() - from, "answer", JSON.stringify(String(d))));
line.write('{"agent":"rig"}\n');
for (const [x, y] of [[260, 237], [600, 430], [300, 300]]) {
  line.write(JSON.stringify({ act: "press", x, y, ms: 450, hold: true, window: { title: "Alpha" } }) + "\n");
  console.log(Date.now() - from, "asked", x, y);
  for (let i = 0; i < 12; i++) { const t = Date.now() - from, h = look(`series-${process.env.RIG}`, "s").hand; console.log(t, h?.n ?? 0, h?.box?.join(" ") ?? ""); }
  line.write('{"lift":true}\n');
}
console.log((await import("node:fs")).readFileSync(`${process.env.HOME}/.paperhands/log`, "utf8").split("\n").filter((l) => !/dbus/.test(l)).join("\n").slice(0, 2500));
app.kill(); process.exit(0);
