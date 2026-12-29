import { expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fetchInto } from "../../app/launch.ts";
import { wrapped } from "../config.ts";
import { local, me, version } from "../me.ts";

test("what we tell an agent to call names the version, because npx of npm 10 installs anything else anew at every call", () => {
  expect(me()).toBe(`${process.platform === "win32" ? "npx.cmd" : "npx"} -y paperhands@${version()}`);
  expect(local("`npx -y paperhands undo` or npx paperhands demo, see npx -y paperhands-other")).toBe(`\`${me()} undo\` or ${me()} demo, see npx -y paperhands-other`);
  expect(local(local("npx -y paperhands with"))).toBe(`${me()} with`);
});

test("a tool that goes through an older version is known as ours, a folder with that name is not", () => {
  expect(wrapped(["npx", "-y", "paperhands", "with", "npx", "x"])).toBe(true);
  expect(wrapped(["npx", "-y", "paperhands@0.0.9", "with", "npx", "x"])).toBe(true);
  expect(wrapped(["npx", "x", "--dir", "paperhands", "--also", "with"])).toBe(false);
});

// On Windows it needs a part that only the build makes.
test.skipIf(process.platform === "win32")("Electron comes whole into a folder of ours, also from a package that nobody may write to, and only once", () => {
  const dir = mkdtempSync(join(tmpdir(), "paperhands-fetch-"));
  const home = join(dir, "node_modules/electron");
  const own = join(dir, "own/electron-1");
  mkdirSync(join(dir, "node_modules/helper"), { recursive: true });
  writeFileSync(join(dir, "node_modules/helper/index.js"), "module.exports = 'electron';");
  mkdirSync(home);
  for (const file of ["package.json", "checksums.json"]) writeFileSync(join(home, file), "{}");
  // As Electron's own: it finds its helpers by name and unpacks beside itself.
  const install = (then: string) => writeFileSync(join(home, "install.js"), `const { mkdirSync, writeFileSync } = require("node:fs"), name = require("helper");
    mkdirSync(__dirname + "/dist"); writeFileSync(__dirname + "/dist/" + name, ""); ${then}; writeFileSync(__dirname + "/path.txt", name);`);
  install("process.exit(1)");
  chmodSync(home, 0o500);
  fetchInto(home, own);
  expect(existsSync(own)).toBe(false);
  chmodSync(home, 0o700);
  install("");
  chmodSync(home, 0o500);
  fetchInto(home, own);
  writeFileSync(join(own, "dist/electron"), "first");
  fetchInto(home, own);
  expect(readFileSync(join(own, "dist/electron"), "utf8")).toBe("first");
  expect(readdirSync(join(dir, "own"))).toEqual(["electron-1"]);
  // A virus scanner has taken the program and left the rest.
  rmSync(join(own, "dist/electron"));
  fetchInto(home, own);
  expect(existsSync(join(own, "dist/electron"))).toBe(true);
  chmodSync(home, 0o700);
  rmSync(dir, { recursive: true, force: true });
}, 30_000);

test.skipIf(process.platform === "win32")("of two first starts one fetches and the other waits for it; one that has gone is not waited for", async () => {
  const dir = mkdtempSync(join(tmpdir(), "paperhands-turn-"));
  const home = join(dir, "electron");
  const own = join(dir, "own/electron-1");
  mkdirSync(home);
  for (const file of ["package.json", "checksums.json"]) writeFileSync(join(home, file), "{}");
  writeFileSync(join(home, "install.js"), `const { appendFileSync, mkdirSync, writeFileSync } = require("node:fs");
    appendFileSync(${JSON.stringify(join(dir, "count"))}, "fetched\\n"); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 700);
    mkdirSync(__dirname + "/dist"); writeFileSync(__dirname + "/dist/electron", ""); writeFileSync(__dirname + "/path.txt", "electron");`);
  const script = `const { fetchInto } = await import(${JSON.stringify(join(import.meta.dir, "../../app/launch.ts"))}); fetchInto(${JSON.stringify(home)}, ${JSON.stringify(own)});`;
  const start = () => Bun.spawn([process.execPath, "-e", script], { stderr: "pipe" });
  const both = [start(), start()];
  const said = await Promise.all(both.map(async (one) => [await new Response(one.stderr).text(), await one.exited] as const));
  expect(said.map(([, code]) => code)).toEqual([0, 0]);
  expect(said.filter(([text]) => text.includes("waiting for it"))).toHaveLength(1);
  const count = () => readFileSync(join(dir, "count"), "utf8").trim().split("\n").length;
  expect(count()).toBe(1);
  expect(readdirSync(join(dir, "own"))).toEqual(["electron-1"]);

  // The computer went off in the middle. The number belongs to another program now, one that never ends.
  rmSync(own, { recursive: true });
  mkdirSync(`${own}.turn`);
  writeFileSync(`${own}.turn/pid`, "1");
  utimesSync(`${own}.turn`, 0, 0);
  expect(await start().exited).toBe(0);
  expect(count()).toBe(2);
  expect(readdirSync(join(dir, "own"))).toEqual(["electron-1"]);
  rmSync(dir, { recursive: true, force: true });
}, 30_000);
