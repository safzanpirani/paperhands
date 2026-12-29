// A fault of the hands' own program ends it, with the reason for whoever waits: never a box over everything, which is
// what Electron does by itself, and never a program that stays.
import { afterAll, expect, test } from "bun:test";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = join(import.meta.dir, "../..");
const electron = join(root, "node_modules/electron");
// It needs a screen and a fetched Electron: node node_modules/electron/install.js
const can = existsSync(join(electron, "path.txt")) && (process.platform !== "linux" || !!process.env.DISPLAY);
const program = can ? join(electron, "dist", readFileSync(join(electron, "path.txt"), "utf8")) : "";
const flags = process.platform === "linux" ? ["--no-sandbox", "--ozone-platform=x11"] : [];

const dir = mkdtempSync(join(tmpdir(), "ph-fault-"));
afterAll(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));

/** Runs a program with a home of its own. It must end by itself. */
async function run(command: string[]) {
  const home = mkdtempSync(join(dir, "h"));
  // Editors that are made with Electron leave the first of these to the programs in their terminals.
  const { ELECTRON_RUN_AS_NODE: _, NODE_OPTIONS: __, ...own } = process.env;
  const env = { ...own, HOME: home, USERPROFILE: home, PAPERHANDS_SOCKET: join(home, "s"), PAPERHANDS_IN_PAGE: "" };
  const one = Bun.spawn(command, { env, stdout: "pipe", stderr: "pipe", timeout: 25_000, killSignal: "SIGKILL" });
  const [out, err] = await Promise.all([new Response(one.stdout).text(), new Response(one.stderr).text()]);
  return { code: await one.exited, said: out + err };
}

test.skipIf(!can)("a fault at the start, and one in the middle of the day", async () => {
  for (const [name, code, wanted] of [
    ["start", `throw new Error("no such thing");`, 1],
    ["later", `import { app } from "electron"; app.whenReady().then(() => setTimeout(() => { throw new Error("no such thing"); }, 300));`, 1],
    ["unasked", `import { app } from "electron"; void Promise.reject(new Error("no such thing")); app.whenReady().then(() => setTimeout(() => app.exit(0), 600));`, 0],
  ] as const) {
    const folder = join(dir, name);
    mkdirSync(folder);
    cpSync(join(root, "dist/app/main.js"), join(folder, "main.js"));
    writeFileSync(join(folder, "package.json"), JSON.stringify({ name, main: "main.js", type: "module" }));
    writeFileSync(join(folder, "program.js"), code);
    const { code: ended, said } = await run([program, ...flags, folder]);
    expect(ended, said).toBe(wanted);
    if (name === "start") {
      // With an agent it may start once more, and not at every act.
      const script = `const { launch } = await import(${JSON.stringify(join(import.meta.dir, "launch.ts"))});
        for (let i = 0; i < 3; i++) try { await new Promise((ended) => launch(["--stay"], true, ${JSON.stringify(folder)}).once("exit", ended)); console.log("ended"); } catch (error) { console.log(error.message); }`;
      const { said } = await run([process.execPath, "-e", script]);
      expect(said.trim().split("\n")).toEqual(["ended", "ended", "The hands cannot lie on this screen: their program has failed twice within ten minutes. The program that draws the hands has failed: no such thing."]);
    }
    if (wanted) expect(said).toMatch(/^paperhands: The program that draws the hands has failed: no such thing$/m);
    else expect(said).toContain("no such thing");
  }
}, 80_000);

test.skipIf(!can)("without koffi's native part the hand works inside the page, and the reason is said", async () => {
  // As npm leaves it with omit=optional.
  const copy = join(dir, "copy");
  cpSync(join(root, "dist"), join(copy, "dist"), { recursive: true });
  cpSync(join(root, "package.json"), join(copy, "package.json"));
  cpSync(join(root, "node_modules/koffi"), join(copy, "node_modules/koffi"), { recursive: true });
  const words = `a part of this package is missing or does not load, @koromix/koffi-${process.platform}-${process.arch}`;
  // The command line sees it before it starts anything.
  const app = await run(["node", join(copy, "dist/cli.js"), "app"]);
  expect(app.code, app.said).not.toBe(0);
  expect(app.said).toContain(`The hands cannot lie on this screen: ${words}`);
  // The program itself ends in the same way.
  const itself = await run([program, ...flags, join(copy, "dist/app"), "--stay"]);
  expect(itself.code, itself.said).toBe(3);
  expect(itself.said).toContain(`paperhands: The hands cannot lie on this screen: ${words}`);
}, 60_000);
