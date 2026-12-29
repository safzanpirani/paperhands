// The words of `paperhands` that get an agent ready and help it when something is wrong.
import { homedir } from "node:os";
import { isAbsolute } from "node:path";
import type { Place } from "./agents.ts";
import { doctor } from "./doctor.ts";
import { guide } from "./guide.ts";
import { local } from "./me.ts";
import { report } from "./report.ts";
import { setup, takeBack } from "./setup.ts";
import { run as runWith } from "./with.ts";

const HELP = `npx -y paperhands setup [--write] [--agent NAME] [--all] [--json]
    says what to do on this computer; --write changes the settings of your agent, of every agent with --all
npx -y paperhands undo
    takes these changes back and closes the Chrome of paperhands
npx -y paperhands with COMMAND …
    runs a browser tool so that it works in the Chrome with the hand: agent-browser, playwright-mcp,
    chrome-devtools-mcp, or a whole command such as npx @playwright/mcp@latest
npx -y paperhands with
    starts that Chrome's side and prints its address
npx -y paperhands doctor [--json]
    tests every part, from Node to a hand over a button
npx -y paperhands guide [CODE or a word]
    explains what can go wrong
npx -y paperhands report
    writes a report without private data and prints a link for an issue`;

export async function run([word, ...args]: string[]): Promise<number> {
  const at: Place = { home: homedir(), platform: process.platform, env: process.env, cwd: process.cwd() };
  // Everything that is written or removed lies below this folder.
  if (!isAbsolute(at.home)) {
    console.error("paperhands: this account has no home folder (HOME is empty).");
    return 1;
  }
  if (args[0] === "--help" || args[0] === "-h") {
    console.log(local(HELP));
    return 0;
  }
  try {
    switch (word) {
      case "setup":
        return await setup(args, at);
      case "undo":
        return await takeBack(at);
      case "doctor":
        return await doctor(args, at);
      case "guide":
        return guide(args);
      case "report":
        return await report(at);
      case "with":
        return await runWith(args, at);
    }
    throw new Error(`paperhands does not know "${word}"`);
  } catch (error) {
    console.error(`paperhands: ${(error as Error).message}`);
    return 1;
  }
}
