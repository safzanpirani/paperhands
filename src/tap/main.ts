import { spawn } from "node:child_process";
import { once } from "node:events";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { launch, logSize, nowhere, reason } from "../app/launch.ts";
import { chrome } from "./chrome.ts";
import { drawn } from "./hand.ts";

/** The first start on a busy computer takes this long, in milliseconds. */
const PATIENCE = 60_000;
/** After a start that failed, nobody tries again for so long. */
const PAUSE = 5000;
let coming: Promise<boolean> | undefined;

/** Fetches Electron when it is not there yet. In a program of its own: it takes minutes on a slow line, and meanwhile the
 *  agents want their answers from us. */
async function fetched() {
  const cli = fileURLToPath(new URL("../cli.js", import.meta.url));
  const get = spawn(process.execPath, [cli, "fetch"], { stdio: ["ignore", 2, 2], windowsHide: true });
  const [code] = await once(get, "exit");
  if (code) throw new Error("Electron, which draws the hands, could not be fetched. The log of the line to Chrome says why.");
}

/** Starts the program that draws the hands when it does not run. */
async function start(): Promise<boolean> {
  if (await drawn()) return false;
  if (!nowhere()) await fetched();
  const before = logSize();
  const program = launch([], true);
  let ended = false;
  const over = once(program, "exit").finally(() => (ended = true));
  over.catch(() => {});
  for (const end = Date.now() + PATIENCE; Date.now() < end; await sleep(100)) {
    if (await drawn()) return true;
    if (ended) throw new Error(reason(before) ?? "The hands stopped.");
  }
  throw new Error("The hands did not come.");
}

/** All agents wait for the same start. */
function app(): Promise<boolean> {
  if (!coming) {
    const own = (coming = start());
    own.then(
      () => (coming = undefined),
      () => setTimeout(() => (coming = undefined), PAUSE).unref(),
    );
  }
  return coming;
}

/** `paperhands chrome` (src/app/cli.ts calls it). */
export const run = (args: string[]): Promise<void> => chrome(args, app);
