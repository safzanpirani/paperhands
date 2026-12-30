// `paperhands on` and `off`: hands that stay in the background until somebody ends them.
import { setTimeout as sleep } from "node:timers/promises";
import { dial, type Line, type State } from "../protocol.ts";
import { alive, launch, logSize, Plain, reason } from "./launch.ts";

/** Says one line to the hands and brings back their state; nothing when they do not run. */
function ask(...lines: Line[]): Promise<State | undefined> {
  const { promise, resolve } = Promise.withResolvers<State | undefined>();
  let text = "";
  const line = dial();
  line.setEncoding("utf8").once("connect", () => line.write([...lines, { ask: "state" } satisfies Line].map((l) => `${JSON.stringify(l)}\n`).join("")));
  line.on("data", (piece: string) => {
    if ((text += piece).includes("\n")) resolve(JSON.parse(text) as State);
  });
  line.once("error", () => resolve(undefined)).once("close", () => resolve(undefined));
  const late = setTimeout(() => resolve(undefined), 2000);
  return promise.finally(() => {
    clearTimeout(late);
    line.destroy();
  });
}

/** Whether somebody listens there, even one that does not answer any more. */
function there(): Promise<boolean> {
  const { promise, resolve } = Promise.withResolvers<boolean>();
  const line = dial();
  line.once("connect", () => resolve(true)).once("error", () => resolve(false));
  return promise.finally(() => line.destroy());
}

const MAC = process.platform === "darwin";
const WHO = MAC ? "Every agent that uses Mac apps through hands gets a paper hand now." : "The hands are here and wait for agents.";

export async function on(): Promise<number> {
  let state = await ask({ stay: true });
  if (!state) {
    const before = logSize();
    const child = launch(["--stay"], true);
    let ended = false;
    child.once("exit", () => (ended = true)).once("error", () => (ended = true));
    for (const end = Date.now() + 20_000; ; await sleep(100)) {
      // It ends also when another one was quicker, and then that one answers.
      const over = ended || Date.now() > end;
      if ((state = await ask({ stay: true }))) break;
      if (over) throw new Plain(reason(before) ?? "The hands did not start. npx paperhands doctor finds out why.");
    }
  }
  if (!state.stay) throw new Plain(`Paper hands of version ${state.version} run already and cannot do this. End them with npx paperhands off, then say on again.`);
  for (const end = Date.now() + 5000; MAC && state && state.apps === undefined && Date.now() < end; state = await ask()) await sleep(50);
  if (MAC && state?.apps !== true) throw new Plain(`Agents in Mac apps get no hand: ${state ? (state.apps ?? "the hands do not say why") : "the hands have ended"}`.replace(/\.?$/, "."));
  console.log(`${WHO}\nnpx paperhands off ends that.`);
  return 0;
}

export async function off(): Promise<number> {
  const state = await ask();
  if (!state && (await there())) throw new Plain("The paper hands run but do not answer. Try once more, or end the program Electron yourself.");
  if (state) {
    const end = (signal: NodeJS.Signals) => {
      try {
        process.kill(state.pid, signal);
      } catch (error) {
        // Somebody else was quicker.
        if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
      }
    };
    end("SIGTERM");
    // An `on` that comes right after this must not meet them while they go.
    const late = Date.now() + 3000;
    while (alive(state.pid) && Date.now() < late) await sleep(20);
    if (alive(state.pid)) end("SIGKILL");
  }
  console.log(state ? "The paper hands are gone. Your agents work on without them. One in the browser of npx paperhands chrome calls its own hand back." : "There were no paper hands.");
  return 0;
}
