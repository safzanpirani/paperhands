// Packs this folder, installs the package with npm in an empty one and lets the doctor press a button in a headless Chrome.
//
//   node rigs/smoke.mjs        needs a built dist/, npm and a Chrome, and no screen
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const dir = mkdtempSync(join(tmpdir(), "paperhands-smoke-"));
const port = await new Promise((resolve) => {
  const server = createServer().listen(0, "127.0.0.1", () => {
    const { port } = server.address();
    server.close(() => resolve(port));
  });
});
// npm is a script on Windows, and only a shell starts those.
const npm = (command, cwd) => execFileSync(command, { cwd, shell: true, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
// A home of its own, so that nothing of the person at this computer changes. On Windows Chrome does not start with one.
const env = { ...process.env, HOME: dir, PAPERHANDS_PROFILE: join(dir, "chrome"), PAPERHANDS_IN_PAGE: "1", PAPERHANDS_PORT: String(port) };
const paperhands = (...args) => [process.execPath, [join(dir, "node_modules/paperhands/dist/cli.js"), ...args], { env, cwd: dir }];

const [{ filename }] = JSON.parse(npm(`npm pack --ignore-scripts --json --pack-destination "${dir}"`, root));
writeFileSync(join(dir, "package.json"), '{"private":true}');
npm(`npm install --no-fund --no-audit "./${filename}"`, dir);

const [node, args, options] = paperhands("chrome", "--headless");
const chrome = spawn(node, args, { ...options, stdio: ["ignore", "pipe", "inherit"] });
const ended = new Promise((resolve) => chrome.once("exit", resolve));
try {
  await new Promise((resolve, reject) => {
    chrome.stdout.on("data", (text) => String(text).includes("is ready") && resolve());
    void ended.then((code) => reject(new Error(`paperhands chrome ended with ${code}`)));
    setTimeout(() => reject(new Error("Chrome was not ready within a minute")), 60_000).unref();
  });
  const checks = await new Promise((resolve) => {
    const [node, args, options] = paperhands("doctor", "--json");
    // The doctor stops at a computer without a desktop. Here it need not be there, for the Chrome is headless and runs already.
    const doctor = spawn(node, args, { ...options, env: { ...env, DISPLAY: env.DISPLAY || ":0" }, stdio: ["ignore", "pipe", "inherit"] });
    let out = "";
    doctor.stdout.on("data", (text) => (out += text));
    doctor.once("close", () => resolve(JSON.parse(out)));
  });
  for (const { ok, code, what, say } of checks) console.log(`${ok ? "ok" : ok === false ? "no" : "--"}  ${code} ${what}: ${say}`);
  const missing = ["PH01", "PH02", "PH03", "PH04", "PH05", "PH06", "PH07"].filter((code) => !checks.find((c) => c.code === code)?.ok);
  if (missing.length) throw new Error(`the doctor found a fault: ${missing.join(", ")}`);
  console.log(`${filename} works`);
} finally {
  // On every system the door takes this word; a signal would leave Chrome open on Windows.
  await fetch(`http://127.0.0.1:${port}/paperhands/end`, { method: "PUT" }).catch(() => chrome.kill());
  await ended;
  // Chrome writes into its profile until the very end.
  for (let i = 0; existsSync(dir) && i < 40; i++) {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }
}
