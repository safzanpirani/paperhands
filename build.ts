// Builds dist/: the command line for Node, the program for Electron, and the page that draws the hand.
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import type { BuildConfig } from "bun";
import { glass } from "./src/tap/build.ts";

process.chdir(import.meta.dir);
rmSync("dist", { recursive: true, force: true });
mkdirSync("dist/app/web", { recursive: true });

async function build(config: BuildConfig) {
  const { success, logs } = await Bun.build({ minify: { syntax: true }, ...config });
  if (!success) throw new AggregateError(logs, "the build failed");
}

const three = Bun.resolveSync("three", import.meta.dir);
await build({
  entrypoints: ["web/main.ts"],
  outdir: "dist/app/web",
  naming: "hand.js",
  target: "browser",
  format: "iife",
  minify: true,
  plugins: [{ name: "three", setup: (b) => void b.onResolve({ filter: /^three$/ }, () => ({ path: three })) }],
});
cpSync("web/index.html", "dist/app/web/index.html");
cpSync("src/app/demo.html", "dist/app/web/demo.html");

const external = ["electron", "koffi"];
await build({ entrypoints: ["src/app/main.ts", "src/app/program.ts"], outdir: "dist/app", target: "node", format: "esm", external });
await build({ entrypoints: ["src/app/unzip.ts"], outdir: "dist/app", naming: "unzip.cjs", target: "node", format: "cjs", external });
await build({ entrypoints: ["src/app/preload.ts"], outdir: "dist/app", naming: "preload.cjs", target: "node", format: "cjs", external });
const { version } = await Bun.file("package.json").json();
writeFileSync("dist/app/package.json", JSON.stringify({ name: "paperhands", version, main: "main.js", type: "module" }));

const others = ["src/tap/main.ts", "src/setup/main.ts"].filter((file) => existsSync(file));
// Each of these carries what it needs, so that dist/app is always next door.
await build({ entrypoints: ["src/app/cli.ts", ...others], root: "src", outdir: "dist", target: "node", format: "esm", external });
// The hand of `--in-page` lies beside the program that puts it into pages.
await glass("dist/tap");
writeFileSync("dist/cli.js", '#!/usr/bin/env node\nimport "./app/cli.js";\n', { mode: 0o755 });
