// `paperhands doctor`: goes along the chain from Node to the hand over a button, and names the first link that is broken.
import { readFileSync } from "node:fs";
import { launch, logSize, reason } from "../app/launch.ts";
import { dial, logPath, type State } from "../protocol.ts";
import { Eye } from "../tap/eye.ts";
import { isSet, NODE, nodeFits, port } from "../variables.ts";
import { agents, type Place } from "./agents.ts";
import { machine } from "./look.ts";
import { me, pack, version } from "./me.ts";
import { plan } from "./setup.ts";
import { address, ask, ready, warm } from "./with.ts";

export interface Check {
  code: string;
  what: string;
  /** missing: not looked at, because something before it is broken */
  ok?: boolean;
  /** what is wrong, or what was seen */
  say: string;
  /** a command or an act that repairs it */
  fix?: string;
}

const ME = me();
const pause = (ms: number) => new Promise((go) => setTimeout(go, ms));

/** What the program that draws the hands says about itself, or nothing when it does not run. */
export function hands(): Promise<State | undefined> {
  return new Promise((resolve) => {
    let text = "";
    const line = dial();
    line.once("connect", () => line.write('{"ask":"state"}\n'));
    line.setTimeout(2000, () => line.destroy());
    line.setEncoding("utf8").on("data", (part: string) => {
      text += part;
      if (!text.includes("\n")) return;
      resolve(JSON.parse(text.slice(0, text.indexOf("\n"))));
      line.destroy();
    });
    line.on("error", () => {}).once("close", () => resolve(undefined));
  });
}

const PAGE = `<!doctype html><title>paperhands doctor</title><body style="font:24px sans-serif;margin:120px 160px"><p>paperhands doctor</p><button style="font:inherit;padding:20px 40px" onclick="this.dataset.at=[event.screenX,event.screenY]">Press me</button>`;

export interface Proof {
  pressed: boolean;
  /** where the page felt the press, on the screen */
  button?: [number, number];
  hand?: { x: number; y: number; visible: boolean };
  /** how long after the press the hand was there, in milliseconds */
  late: number;
  /** drawn inside the page, where no window can lie on top */
  inPage: boolean;
  /** what our line to Chrome says about the hand at the last act */
  arrived: boolean;
  /** why it is in the page */
  why?: string;
}

const NOWHERE = "The hands cannot lie on this screen";

/** A finger is as wide as this, in points. */
const NEAR = 12;

/** Does what an agent does: opens a tab through our line, presses a button, and looks where the hand is. */
async function press(at: Place): Promise<Proof> {
  const eye = await Eye.open(await warm(at));
  const { targetId } = (await eye.ask("Target.createTarget", { url: `data:text/html,${encodeURIComponent(PAGE)}`, focus: false }, undefined, 10_000)) as { targetId: string };
  const see = async <T>(code: string): Promise<T | undefined> => (await eye.at(targetId, "Runtime.evaluate", { expression: code, returnByValue: true }, 5000)).result?.value;
  try {
    let button: { x: number; y: number } | undefined;
    for (let i = 0; !button && i < 50; i++) {
      await pause(100);
      button = await see<{ x: number; y: number }>(`(() => { const b = document.querySelector("button")?.getBoundingClientRect(); if (b && document.readyState === "complete") return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; })()`).catch(() => undefined);
    }
    if (!button) throw new Error("the page for the proof did not open");
    let tap: Awaited<ReturnType<typeof ask>>;
    // The first hand of all has to be folded first, and on a slow computer it comes too late. The next one is ready.
    for (let i = 0; i < 2; i++) {
      for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) await eye.at(targetId, "Input.dispatchMouseEvent", { type, ...button, button: "left", clickCount: 1 }, 10_000);
      tap = await ask(at);
      if (tap !== "other" && tap?.last?.handArrived) break;
    }
    const spot = await see<string>(`document.querySelector("button").dataset.at`);
    const felt = spot?.split(",").map(Number) as [number, number] | undefined;
    const inPage = tap !== "other" && tap?.drawn === "in the page";
    const why = tap !== "other" ? tap?.why : undefined;
    // Other agents may have hands here too. The newest is ours: tap-PID-1, tap-PID-2 …
    const age = (h: { agent: string }) => Number(/^tap-\d+-(\d+)/.exec(h.agent)?.[1] ?? 0);
    let hand: Proof["hand"];
    let late = 0;
    for (const began = Date.now(); felt && !inPage && (late = Date.now() - began) < 3000; await pause(100)) {
      hand = (await hands())?.hands.sort((a, b) => age(b) - age(a))[0];
      if (hand?.visible && Math.hypot(hand.x - felt[0], hand.y - felt[1]) <= NEAR) break;
    }
    const arrived = tap !== "other" && !!tap?.last?.handArrived;
    return { pressed: !!felt, button: felt, hand, late, inPage, arrived, why };
  } finally {
    await eye.ask("Target.closeTarget", { targetId }).catch(() => {});
    eye.close();
  }
}

const came = ({ pressed, inPage, arrived, hand, late }: Proof) => pressed && (inPage ? arrived : (!!hand?.visible && late < 3000));

/** The checks in the order of the chain. `see` hears of each one as soon as it is done. */
export async function examine(at: Place, see: (check: Check) => void = () => {}): Promise<Check[]> {
  const all: Check[] = [];
  let whole = true;
  const check = async (code: string, what: string, look: () => Promise<Omit<Check, "code" | "what">> | Omit<Check, "code" | "what">, alone = false) => {
    let done: Check;
    if (!whole && !alone) done = { code, what, say: "not checked, because of the fault above" };
    else {
      try {
        done = { code, what, ...(await look()) };
      } catch (error) {
        done = { code, what, ok: false, say: (error as Error).message };
      }
      if (done.ok === false && !alone) whole = false;
    }
    all.push(done);
    see(done);
  };
  const m = machine(at);

  await check("PH01", "Node", () => (nodeFits(m.node) ? { ok: true, say: m.node } : { ok: false, say: `${NODE}, and this is ${m.node}.`, fix: "Install the current Node from https://nodejs.org" }));
  await check("PH02", "Chrome", () => (m.chrome ? { ok: true, say: m.chrome } : { ok: false, say: at.env.PAPERHANDS_BROWSER ? `PAPERHANDS_BROWSER names ${at.env.PAPERHANDS_BROWSER}, and nothing is there.` : "There is no Chrome, Chromium or Edge in the usual places.", fix: "Install https://www.google.com/chrome/ or set PAPERHANDS_BROWSER to the program" }));
  await check("PH03", "Desktop", () => {
    if (!m.desktop) return { ok: false, say: "This terminal has no screen (neither DISPLAY nor WAYLAND_DISPLAY is set).", fix: "Run it in a terminal on the desktop, not over ssh, in a container or as a service. The guide says what to do when the agent has to stay there" };
    return { ok: true, say: m.desktop };
  });
  await check("PH04", "Hands", async () => {
    if (isSet("PAPERHANDS_IN_PAGE", at.env)) return { ok: true, say: "drawn inside the page, as PAPERHANDS_IN_PAGE says" };
    let began = Date.now();
    const before = logSize();
    let state = await hands();
    if (!state) {
      let ended = false;
      try {
        launch([], true).once("exit", () => (ended = true));
        // It may have fetched Electron first, which takes minutes on a slow line.
        began = Date.now();
      } catch (error) {
        // No window can lie on this screen, but there is a page.
        const { message } = error as Error;
        if (message.includes(NOWHERE)) return { ok: true, say: `${message} It is drawn inside the page instead.` };
        throw error;
      }
      // The first start of all reads 250 MB from the disk, which takes half a minute on a busy computer.
      while (!state && !ended && Date.now() - began < 90_000) {
        await pause(150);
        state = await hands();
      }
      if (!state) {
        const why = reason(before);
        if (why) return { ok: true, say: `${why} It is drawn inside the page instead.` };
        const last = readFileSync(logPath(), "utf8").trim().split("\n").findLast((l) => !l.includes("dbus"));
        return { ok: false, say: `The program that draws the hands ${ended ? "ended at once" : "does not answer"}${last ? `: ${last.slice(0, 200)}` : "."}`, fix: "Set PAPERHANDS_IN_PAGE=1, for the agent too: then the hand is drawn inside the page" };
      }
    }
    const { displays, between } = state;
    const took = Math.round((Date.now() - began) / 1000);
    return { ok: true, say: `ready on ${displays.length} display${displays.length === 1 ? "" : "s"}${took > 2 ? ` after ${took} s` : ""}${between ? "" : ", above all windows"}` };
  });
  await check("PH05", "Line to Chrome", async () => {
    const before = await ask(at);
    if (before === "other") return { ok: false, say: `Port ${port(at.env)} belongs to another program.`, fix: `Set PAPERHANDS_PORT to a free port, for the agent too` };
    const tap = await ready(at);
    // One that has agents is not ended for a newer one.
    return { ok: true, say: `${address(at.env)}${tap.version === version() ? "" : `, where paperhands ${tap.version} still works for an agent. This is ${version()}; end that agent and run the doctor again`}` };
  });
  let proof: Proof | undefined;
  // What agents have done until now, without our own press.
  const before = whole ? await ask(at) : undefined;
  await check("PH06", "Press", async () => {
    proof = await press(at);
    // The first hand of all can be late. What counts is whether the next one comes.
    if (!came(proof)) proof = await press(at);
    if (!proof.pressed) return { ok: false, say: "The press did not reach the button on the page.", fix: `${ME} report` };
    return { ok: true, say: "a button on a page of its own was pressed" };
  });
  await check("PH07", "Hand at the button", () => {
    const { hand, button, late, inPage, arrived, why } = proof!;
    if (inPage) return arrived ? { ok: true, say: `drawn inside the page${why ? `: ${why}` : ""}` } : { ok: false, say: "The button was pressed, but no hand could be drawn inside the page.", fix: `${ME} report` };
    if (!hand?.visible || !button) return { ok: false, say: "The button was pressed, but no hand came.", fix: `${ME} report` };
    const off = Math.round(Math.hypot(hand.x - button[0], hand.y - button[1]));
    if (off > NEAR) return { ok: false, say: `The hand was ${off} points beside the button.`, fix: `${ME} report` };
    return { ok: true, say: `${off} points from its middle${late > 300 ? `, ${(late / 1000).toFixed(1)} s after the press` : ""}` };
  });
  await check(
    "PH08",
    "Your agent",
    () => {
      const { me: mine, tools } = plan(at);
      const away = tools.filter((t) => !t.done);
      if (away.length) return { ok: false, say: `${away.map((t) => `"${t.server.name}" of ${t.agent.name}`).join(", ")} opens a browser of its own.`, fix: `${ME} setup --write, then start the agent again` };
      const old = tools.flatMap((t) => t.server.command.flatMap((word) => (/^paperhands@\d/.test(word) && word !== pack() ? [`"${t.server.name}" of ${t.agent.name} starts ${word}`] : [])));
      if (old.length) return { ok: false, say: `${old.join(", ")}, and this is ${version()}.`, fix: `${ME} setup --write, then start the agent again` };
      const own = mine ? mine.own : agents(at).find((a) => a.own)?.own;
      const beside = own ? `. ${own === "claude-in-chrome" ? "Claude in Chrome" : "The Playwright plugin"} is switched on as well and has no hand` : "";
      return { ok: true, say: `${tools.length ? `${tools.map((t) => `"${t.server.name}" of ${t.agent.name}`).join(", ")} goes through paperhands` : `no browser tool in its settings; ${ME} with agent-browser works everywhere, and a script of yours can connect to ${address(at.env)}`}${beside}` };
    },
    true,
  );
  const { withHand, withoutHand } = before && before !== "other" ? before.inputs : { withHand: 0, withoutHand: 0 };
  if (withHand + withoutHand > 3) {
    const all = withHand + withoutHand;
    const say = `${withHand} of ${all} acts of agents had a hand in time`;
    // Now and then a hand comes too late for an act; the act does not wait for it.
    await check("PH09", "So far", () => (withHand * 2 < all ? { ok: false, say } : { ok: true, say }));
  }
  return all;
}

export const line = (c: Check) => `${c.ok === undefined ? "  -  " : c.ok ? "  ok " : "FAIL "} ${c.code} ${c.what}: ${c.say}${c.fix ? `\n             Fix: ${c.fix}` : ""}${c.ok === false ? `\n             ${c.fix ? "More" : "Why"}: ${ME} guide ${c.code}` : ""}`;

export async function doctor(args: string[], at: Place): Promise<number> {
  const json = args.includes("--json");
  if (!json) console.log(`paperhands ${version()}`);
  const all = await examine(at, (c) => void (json || console.log(line(c))));
  const bad = all.filter((c) => c.ok === false);
  if (json) console.log(JSON.stringify(all, null, 2));
  else console.log(bad.length ? `\nNot yet. Begin with ${bad[0]!.code}. If the fix does not help: ${ME} report` : "\nIt works: a hand presses what the agent presses.");
  return bad.length ? 1 : 0;
}
