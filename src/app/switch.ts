// `paperhands on` and `off`: hands that stay in the background until somebody ends them.
import { setTimeout as sleep } from "node:timers/promises";
import { dial, type Line, type State } from "../protocol.ts";
import { launch, logSize, Plain, reason } from "./launch.ts";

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

const WHO = process.platform === "darwin" ? "Every agent that uses Mac apps through hands gets a paper hand now." : "The hands are here and wait for agents.";

export async function on(): Promise<number> {
  if (!(await ask({ stay: true }))) {
    const before = logSize();
    const child = launch(["--stay"], true);
    let ended = false;
    child.once("exit", () => (ended = true)).once("error", () => (ended = true));
    for (const end = Date.now() + 20_000; !(await ask({ stay: true })); await sleep(100)) {
      if (ended || Date.now() > end) throw new Plain(reason(before) ?? "The hands did not start. npx paperhands doctor finds out why.");
    }
  }
  console.log(`${WHO}\nnpx paperhands off ends that.`);
  return 0;
}

export async function off(): Promise<number> {
  const state = await ask();
  if (state) process.kill(state.pid);
  console.log(state ? "The paper hands are gone. Your agents work on without them." : "There were no paper hands.");
  return 0;
}
