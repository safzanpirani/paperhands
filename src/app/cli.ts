// What `npx paperhands` does. It runs on Node and starts the rest.
import { existsSync, readFileSync } from "node:fs";
import { logPath } from "../protocol.ts";
import { isSet, NODE, nodeFits } from "../variables.ts";
import { off, on } from "./switch.ts";
import { atEnd } from "./terminal.ts";
import { electron, IN_PAGE, launch, logSize, nowhere, Plain, reason } from "./launch.ts";

const HELP = `paperhands: a paper hand on your screen that reaches for every control your agent presses

  npx paperhands demo           a hand works on a small page, so that you see it at once
  npx paperhands chrome         opens Chrome; an agent that connects to it gets a hand
  npx paperhands setup          tells the agents on this computer about it; undo takes that back
  npx paperhands doctor         checks what a hand needs here
  npx paperhands on             a hand for every agent that uses the apps of this Mac; off ends it
  npx paperhands app            only the hands, for programs that speak to their socket
  npx paperhands fetch          fetches Electron now (120 MB) and not at the first start

The hands only draw: they never click, type or take the focus.
https://github.com/safzanpirani/paperhands`;

/** Parts that come as programs of their own: the words, and the file that has `run(args)`. */
const PARTS: Record<string, string> = { chrome: "tap", with: "setup", setup: "setup", undo: "setup", doctor: "setup", guide: "setup", report: "setup" };

/** Ends when the program does, and takes it along when we are ended. */
async function follow(args: string[], greeting?: string): Promise<number> {
  const before = logSize();
  const child = launch(args);
  if (greeting) console.log(greeting);
  atEnd(() => child.kill());
  const [code, signal] = await new Promise<[number | null, string | null]>((resolve, reject) => child.once("error", reject).once("exit", (...how) => resolve(how)));
  if (!code && (!signal || signal === "SIGTERM")) return 0;
  // What was there before is not about this time.
  const log = readFileSync(logPath()).subarray(logSize() < before ? 0 : before).toString();
  const library = /loading shared libraries: (\S+):/.exec(log)?.[1];
  const why = reason(before) ?? (library
    ? `The hands need ${library}, which this system does not have. Install the package that brings it.`
    : `The hands stopped (${signal ?? code}). ${logPath()} says:\n${log.trim().split("\n").slice(-8).join("\n")}`);
  throw new Plain(`${why}\n${IN_PAGE}`);
}

async function main([word = "help", ...args]: string[]): Promise<number> {
  if (!nodeFits()) throw new Plain(`${NODE}, and this is ${process.versions.node}. Get a newer one from https://nodejs.org.`);
  const part = PARTS[word];
  if (part) {
    const file = new URL(`../${part}/main.js`, import.meta.url);
    if (!existsSync(file)) throw new Plain(`paperhands ${word} is not in this version.`);
    const { run } = (await import(file.href)) as { run(args: string[]): Promise<number | void> };
    // The setup answers to several words and gets the one that was said.
    return (await run(part === "setup" ? [word, ...args] : args)) ?? 0;
  }
  if (args.some((arg) => arg === "--help" || arg === "-h")) word = "help";
  switch (word) {
    case "demo": {
      const why = isSet("PAPERHANDS_IN_PAGE") ? "PAPERHANDS_IN_PAGE says so" : nowhere();
      if (why && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY && process.platform === "linux") throw new Plain(`The demo needs a desktop: ${why}.`);
      if (why) console.error(`The hand works inside the page: ${why}.`);
      return follow(["--demo", ...(why ? ["--page"] : []), ...args]);
    }
    case "on":
      return on();
    case "off":
      return off();
    // For whoever wants the wait now and not at the first start.
    case "fetch":
      electron();
      return 0;
    case "app":
      return follow(["--stay", ...args], "The hands wait for agents. Ctrl-C ends them.");
    case "version":
    case "--version":
    case "-v":
      console.log(JSON.parse(readFileSync(new URL("package.json", import.meta.url), "utf8")).version);
      return 0;
    case "help":
    case "--help":
    case "-h":
      console.log(HELP);
      return 0;
  }
  console.error(`paperhands does not know "${word}".\n\n${HELP}`);
  return 2;
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (error: Error) => {
    console.error(error.name === "Plain" ? error.message : error.stack);
    process.exit(1);
  },
);
