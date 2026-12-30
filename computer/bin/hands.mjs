#!/usr/bin/env node
// hands runs on Bun, which comes along as a dependency. This starts it from Node.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const cli = join(dirname(fileURLToPath(import.meta.url)), "../src/cli.ts");

// An older Bun cannot shrink pictures, so only one that can runs this itself.
if (globalThis.Bun?.Image) await import(cli);
else {
  const windows = process.platform === "win32";
  const name = `@oven/bun-${windows ? "windows" : process.platform}-${process.arch === "arm64" ? "aarch64" : process.arch}`;
  let bun;
  try {
    bun = join(dirname(createRequire(import.meta.url).resolve(`${name}/package.json`)), "bin", windows ? "bun.exe" : "bun");
  } catch { /* said below */ }
  if (!bun || !existsSync(bun)) {
    console.error(`hands: ${name} is missing. Install hands again without --omit=optional; there is none for every system.`);
    process.exit(1);
  }
  const child = spawn(bun, [cli, ...process.argv.slice(2)], { stdio: "inherit" });
  // The child still closes what the agent opened, so this waits for it.
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => child.kill(signal));
  child.on("error", (error) => { console.error(`hands: ${error.message}`); process.exit(1); });
  child.on("exit", (code) => process.exit(code ?? 1));
}
