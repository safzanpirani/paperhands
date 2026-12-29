import { expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

test("a system that does not let the hands' program start is named, and whoever waits hears of the end", async () => {
  const home = mkdtempSync(join(tmpdir(), "hands-refused-"));
  const manifest = createRequire(import.meta.url).resolve("electron/package.json");
  // A program of ours that is there and may not run, as Smart App Control of Windows 11 leaves it.
  const own = join(home, ".paperhands", "program", `electron-${JSON.parse(readFileSync(manifest, "utf8")).version}`);
  const path = { darwin: "Electron.app/Contents/MacOS/Electron", win32: "electron.exe" }[process.platform as string] ?? "electron";
  const binary = join(own, "dist", path);
  mkdirSync(dirname(binary), { recursive: true });
  writeFileSync(binary, "");
  chmodSync(binary, 0o600);
  writeFileSync(join(own, "path.txt"), path);
  writeFileSync(join(home, "main.js"), "");
  const script = `const { launch, reason } = await import(${JSON.stringify(join(import.meta.dir, "launch.ts"))});
    // Some refusals come as an event, others are thrown at once.
    try { launch([], true, ${JSON.stringify(home)}).once("exit", (code) => { console.log(code, reason(0)); process.exit(0); }); } catch (error) { console.log(1, error.message); }`;
  const run = Bun.spawn([process.execPath, "-e", script], { env: { ...process.env, HOME: home, USERPROFILE: home, DISPLAY: ":0" }, stderr: "pipe" });
  expect(await new Response(run.stdout).text(), await new Response(run.stderr).text()).toStartWith("1 The hands cannot lie on this screen: the system did not let their program start");
});
