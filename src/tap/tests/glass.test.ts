// The hand inside the page: there for the eye, and for nobody else.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { join } from "node:path";
import { Eye } from "../eye.ts";
import { Agent, until } from "./agent.ts";

let agent: Agent;
/** A line of somebody who looks at the browser past the proxy. */
let watcher: Eye;

beforeAll(async () => {
  agent = await Agent.start();
  watcher = await agent.past();
}, 30_000);
afterAll(async () => {
  watcher?.close();
  await agent?.stop();
});

const picture = async (line: Eye) => (await line.at(agent.tab, "Page.captureScreenshot", {}, 5000)).data as string;

test("it comes before the press, and the page cannot tell", async () => {
  const words = () => agent.read<string>("document.body.innerText + document.body.children.length + document.title");
  const tree = async () => {
    const { nodes } = await agent.at("Accessibility.getFullAXTree", {});
    type Node = { ignored: boolean; role: { value: string } };
    return nodes.flatMap((n: Node) => (n.ignored ? [] : [n.role.value])).join();
  };
  await agent.click(await agent.middle("#go"));
  const [before, roles] = [await words(), await tree()];
  const start = Date.now();
  await agent.click(await agent.middle("#tick"));
  expect(Date.now() - start).toBeGreaterThan(250);
  expect(Date.now() - start).toBeLessThan(1500);
  expect(await agent.read<boolean>("tick.checked")).toBe(true);
  expect(await words()).toBe(before);
  expect(await tree()).toBe(roles);
  expect(await agent.read<string>("typeof glass + typeof webkit + typeof paperGo")).toBe("undefinedundefinedundefined");
  const { x, y } = await agent.middle("#tick");
  expect(await agent.read<string>(`document.elementFromPoint(${x}, ${y}).id`)).toBe("tick");
});

test("the agent's pictures show the page without it", async () => {
  await agent.click(await agent.middle("#bin"));
  const [mine, theirs] = [await picture(agent.line), await picture(watcher)];
  // Long after the last act the hand has gone.
  await Bun.sleep(3500);
  const empty = await picture(watcher);
  expect(theirs).not.toBe(empty);
  expect(mine).toBe(empty);
}, 15_000);

test("it comes along to the next page, and over a dialog", async () => {
  await agent.at("Page.reload", {});
  await Bun.sleep(300);
  await agent.read("document.body.insertAdjacentHTML('beforeend', '<dialog id=ask><button id=yes>Yes</button></dialog>'), ask.showModal()");
  await agent.click(await agent.middle("#yes"));
  expect(await agent.seen("yes", "click")).toHaveLength(1);
  const state = (await (await fetch(`${agent.http}/paperhands`)).json()) as { inputs: object };
  expect(state.inputs).toEqual({ withHand: 4, withoutHand: 0 });
});

test("nothing stays in the page after an agent has gone, and no picture shows another's hand", async () => {
  const sheets = "document.querySelectorAll('paper-hands').length";
  const guest = await Eye.open(`ws://127.0.0.1:${agent.port}/`);
  const place = await agent.middle("#bin");
  await agent.click(place);
  const empty = await picture(agent.line);
  const there = async (type: string) => guest.at(agent.tab, "Input.dispatchMouseEvent", { type, ...place, button: "left", clickCount: 1 }, 5000);
  await there("mousePressed");
  expect(await agent.read<number>(sheets)).toBeGreaterThan(0);
  expect(await picture(agent.line)).toBe(empty);
  expect(await picture(watcher)).not.toBe(empty);
  await there("mouseReleased");
  guest.close();
  await until(async () => (await agent.read<number>(sheets)) === 0);

  // This one leaves with half of its work still waiting.
  const hasty = await Eye.open(`ws://127.0.0.1:${agent.port}/`);
  for (let i = 0; i < 4; i++)
    for (const type of ["mousePressed", "mouseReleased"])
      hasty.at(agent.tab, "Input.dispatchMouseEvent", { type, x: place.x + i * 20, y: place.y, button: "left", clickCount: 1 }).catch(() => {});
  await until(async () => (await agent.read<number>(sheets)) > 0);
  hasty.close();
  await Bun.sleep(4000);
  expect(await agent.read<number>(sheets)).toBe(0);
}, 20_000);
