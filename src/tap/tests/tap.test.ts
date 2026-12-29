// The proxy between a real headless Chrome and an agent, with a stand-in for the app that draws.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { createServer, type Server } from "node:net";
import { join } from "node:path";
import type { Act, Follow, Hello, Lift } from "../../protocol.ts";
import { Eye, type Params } from "../eye.ts";
import { Agent, free, type Seen, until } from "./agent.ts";

type Said = Partial<Act & Hello & Follow & Lift> & { time: number };
const said: Said[] = [];
const acts = (kind: string) => said.filter((s) => s.act === kind);
/** The stand-in answers when the hand is there, or never. */
let late = false;
let app: Server;
let agent: Agent;

beforeAll(async () => {
  app = createServer((line) => {
    let rest = "";
    line.on("error", () => {}).on("data", (bytes) => {
      const lines = (rest + bytes).split("\n");
      rest = lines.pop()!;
      for (const text of lines) {
        const what: Said = { ...JSON.parse(text), time: Date.now() };
        said.push(what);
        if (what.act && !late) setTimeout(() => line.write("\n"), what.ms);
      }
    });
  });
  agent = await Agent.start(["--no-in-page"], app);
}, 30_000);

afterAll(async () => {
  await agent?.stop();
  app?.close();
});

test("the hand is on the button before the page is touched", async () => {
  await agent.click(await agent.middle("#go"));
  const [down] = (await agent.seen("go", "mousedown"));
  const press = acts("press").at(-1)!;
  const [x, y, w, h] = down!.box;
  expect(press.x!).toBeGreaterThan(x);
  expect(press.x!).toBeLessThan(x + w);
  expect(press.y!).toBeGreaterThan(y);
  expect(press.y!).toBeLessThan(y + h);
  // The place that the page got is the place of the hand.
  expect(Math.hypot(press.x! - down!.x, press.y! - down!.y)).toBeLessThan(1.5);
  expect(down!.time - press.time).toBeGreaterThanOrEqual(press.ms! - 5);
  expect(down!.time - press.time).toBeLessThan(press.ms! + 200);
  expect(press.window!.pid).toBeGreaterThan(0);
  expect(press.window!.title).toBe("Things to do");
  await until(() => said.some((s) => s.lift && s.time >= press.time));
  expect(await agent.read<string>("go.textContent")).toBe("Pressed");
});

test("a double click goes back to the same place at once", async () => {
  const place = await agent.middle("#go");
  const before = acts("press").length;
  await agent.click(place);
  await agent.mouse("mousePressed", place, { clickCount: 2 });
  await agent.mouse("mouseReleased", place, { clickCount: 2 });
  const [first, second] = acts("press").slice(before);
  expect(second!.ms).toBeLessThan(first!.ms! / 2);
});

test("a tick is flicked", async () => {
  await agent.click(await agent.middle("#tick"));
  expect(acts("toggle")).toHaveLength(1);
  expect(await agent.read<boolean>("tick.checked")).toBe(true);
});

test("a page with another size than its window", async () => {
  await agent.at("Emulation.setDeviceMetricsOverride", { width: 900, height: 500, deviceScaleFactor: 2, mobile: false });
  await agent.click(await agent.middle("#go"));
  const down = (await agent.seen("go", "mousedown")).at(-1)!;
  const press = acts("press").at(-1)!;
  expect(Math.hypot(press.x! - down.x, press.y! - down.y)).toBeLessThan(1.5);
  await agent.at("Emulation.clearDeviceMetricsOverride", {});
});

test("a text is typed where it goes, and arrives whole", async () => {
  const text = "Ada Lovelace 👩‍💻, and quite a few more words than fingers want to type";
  await agent.click(await agent.middle("#name"));
  await agent.at("Input.insertText", { text });
  const type = acts("type").at(-1)!;
  expect(await agent.read<string>("document.querySelector('#name').value")).toBe(text);
  const [down] = await agent.seen("name", "mousedown");
  expect(Math.abs(type.y! - down!.y)).toBeLessThan(12);
  expect((await agent.seen("name", "input")).length).toBeGreaterThan(10);
});

test("keys keep their order and the pace of fingers", async () => {
  await agent.click(await agent.middle("#note"));
  const start = Date.now();
  const before = acts("type").length;
  await Promise.all(
    [..."hello there"].flatMap((text) => [
      agent.at("Input.dispatchKeyEvent", { type: "keyDown", key: text, text }),
      agent.at("Input.dispatchKeyEvent", { type: "keyUp", key: text }),
    ]),
  );
  expect(await agent.read<string>("document.querySelector('#note').value")).toBe("hello there");
  expect(acts("type")).toHaveLength(before + 1);
  expect(Date.now() - start).toBeGreaterThan(500);
  expect(Date.now() - start).toBeLessThan(1600);
});

test("the hand goes along when the letters go on in the next field", async () => {
  const before = acts("type").length;
  const press = acts("press").length;
  for (const selector of ["#name", "#note", "#day"]) {
    await agent.read(`document.querySelector("${selector}").focus()`);
    for (const text of "123") {
      await agent.at("Input.dispatchKeyEvent", { type: "keyDown", key: text, text });
      await agent.at("Input.dispatchKeyEvent", { type: "keyUp", key: text });
    }
  }
  expect(acts("type")).toHaveLength(before + 2);
  expect(acts("press")).toHaveLength(press + 1);
});

test("a dragged thing stays in the hand", async () => {
  const from = await agent.middle("#knob");
  await agent.mouse("mouseMoved", from, { button: "none" });
  await agent.mouse("mousePressed", from);
  await agent.mouse("mouseMoved", { x: from.x + 200, y: from.y }, { buttons: 1 });
  await agent.mouse("mouseReleased", { x: from.x + 200, y: from.y });
  expect(await agent.read<string>("knob.style.left")).toBe("200px");
  const grab = acts("grab").at(-1)!;
  const way = said.filter((s) => s.follow && s.time >= grab.time);
  expect(way.length).toBeGreaterThan(8);
  expect(way.at(-1)!.follow![0] - grab.x!).toBeCloseTo(200, 0);
});

test("a frame with a process of its own counts from its own corner", async () => {
  const { targetInfos } = await agent.line.ask("Target.getTargets");
  const frame = targetInfos.find((t: Params) => t.type === "iframe").targetId;
  await agent.click(await agent.middle("#in", frame), frame);
  const down = await until(async () => (await agent.seen("frame in", "mousedown"))[0]);
  const press = acts("press").at(-1)!;
  expect(Math.hypot(press.x! - down.x, press.y! - down.y)).toBeLessThan(1.5);
});

test("a click by script gets a hand when the element is known", async () => {
  const { result } = await agent.at("Runtime.evaluate", { expression: "document.querySelector('#go')" });
  let before = acts("press").length;
  await agent.at("Runtime.callFunctionOn", { objectId: result.objectId, functionDeclaration: "function() { this.click() }" });
  expect(acts("press")).toHaveLength(++before);
  await agent.at("Runtime.evaluate", { expression: "document.querySelector('#go').click()" });
  expect(acts("press")).toHaveLength(++before);
  await agent.at("Runtime.evaluate", { expression: "somewhere?.click()" }).catch(() => {});
  expect(acts("press")).toHaveLength(before);
});

test("a value set by script gets the hand that fits the field", async () => {
  const set = (value: string) => `function() { this.value = ${JSON.stringify(value)}; this.dispatchEvent(new Event("change", { bubbles: true })) }`;
  const start = said.length;
  for (const [selector, value] of [["#day", "2027-01-02"], ["#pick", "A5"], ["#note", "x".repeat(200)]] as const) {
    const { result } = await agent.at("Runtime.evaluate", { expression: `document.querySelector("${selector}")` });
    await agent.at("Runtime.callFunctionOn", { objectId: result.objectId, functionDeclaration: set(value) });
    expect(await agent.read<string>(`document.querySelector("${selector}").value`)).toBe(value);
  }
  expect(said.slice(start).flatMap((s) => s.act ?? [])).toEqual(["press", "press", "type"]);
});

test("other sessions do not wait, and one session keeps its order", async () => {
  const order: string[] = [];
  const place = await agent.middle("#bin");
  const { targetId: other } = await agent.line.ask("Target.createTarget", { url: "about:blank", background: true });
  // One command and not a whole click: what an agent sends only after an answer may well come later than "same".
  // Chrome itself may answer the press after what has come behind it.
  const mouse = (type: string) => agent.at("Input.dispatchMouseEvent", { type, ...place, button: "left", clickCount: 1 });
  try {
    await agent.read("1", other);
    await Promise.all([
      mouse("mousePressed").then(() => order.push("press")),
      agent.read("1").then(() => order.push("same")),
      agent.read("1", other).then(() => order.push("other")),
    ]);
    await mouse("mouseReleased");
    expect(order[0]).toBe("other");
    expect(order.toSorted()).toEqual(["other", "press", "same"]);
  } finally {
    // The next tests count the tabs.
    await agent.line.ask("Target.closeTarget", { targetId: other });
  }
});

test("a tab behind another one comes to the front when the agent works there", async () => {
  const { targetId } = await agent.line.ask("Target.createTarget", { url: "about:blank" });
  await until(async () => (await agent.read<string>("document.visibilityState")) === "hidden");
  const before = acts("press").length;
  await agent.click(await agent.middle("#go"));
  expect(acts("press")).toHaveLength(before + 1);
  expect(await agent.read<string>("document.visibilityState")).toBe("visible");
  expect(await agent.read<string>("document.visibilityState", targetId)).toBe("hidden");
  await agent.line.ask("Target.closeTarget", { targetId });
});

test("the window shows a new tab at once, also one that was meant for the background", async () => {
  const url = await agent.read<string>("location.href");
  for (const background of [false, true]) {
    await agent.click(await agent.middle("#go"));
    const { targetId } = await agent.line.ask("Target.createTarget", { url, background });
    await agent.at("Emulation.setFocusEmulationEnabled", { enabled: true }, targetId);
    await until(() => agent.read<boolean>("document.readyState === 'complete' && !!globalThis.go", targetId));
    expect(await agent.read<string>("document.visibilityState")).toBe("hidden");
    const before = acts("press").length;
    await agent.click(await agent.middle("#go", targetId), targetId);
    expect(acts("press")).toHaveLength(before + 1);
    await agent.line.ask("Target.closeTarget", { targetId });
  }
});

test("each way to another tab shows exactly that one, also among tabs that look the same", async () => {
  const seen = (tabs: string[]) => Promise.all(tabs.map((tab) => agent.read<string>("document.visibilityState", tab)));
  const only = async (tab: string, tabs: string[]) => {
    await until(async () => (await seen([tab]))[0] === "visible");
    expect(await seen(tabs)).toEqual(tabs.map((t) => (t === tab ? "visible" : "hidden")));
  };
  const tabs: string[] = [agent.tab];
  for (const params of [{}, { background: true }, { focus: false }]) {
    const { targetId } = await agent.line.ask("Target.createTarget", { url: "about:blank", ...params }, undefined, 5000);
    tabs.push(targetId);
    await only(targetId, tabs);
  }
  for (const tab of [tabs[2]!, tabs[1]!, tabs[3]!, tabs[0]!]) {
    await agent.line.ask("Target.activateTarget", { targetId: tab }, undefined, 5000);
    await only(tab, tabs);
  }
  await agent.at("Page.bringToFront", {}, tabs[1]);
  await only(tabs[1]!, tabs);
  expect(await (await fetch(`${agent.http}/json/activate/${tabs[2]}`)).text()).toBe("Target activated");
  await only(tabs[2]!, tabs);
  const made = (await (await fetch(`${agent.http}/json/new?about:blank`, { method: "PUT" })).json()) as { id: string; webSocketDebuggerUrl: string };
  expect(made.webSocketDebuggerUrl).toBe(`ws://127.0.0.1:${agent.port}/devtools/page/${made.id}`);
  tabs.push(made.id);
  await only(made.id, tabs);
  await expect(agent.line.ask("Target.activateTarget", { targetId: "nobody" })).rejects.toThrow("No target");

  // A context of its own has other windows, and our page in the browser's own does not see them.
  const { browserContextId } = await agent.line.ask("Target.createBrowserContext");
  const own: string[] = [];
  for (let i = 0; i < 2; i++) own.push((await agent.line.ask("Target.createTarget", { url: "about:blank", browserContextId }, undefined, 5000)).targetId);
  await only(own[1]!, own);
  await agent.line.ask("Target.activateTarget", { targetId: own[0] }, undefined, 5000);
  await only(own[0]!, own);
  await agent.line.ask("Target.disposeBrowserContext", { browserContextId }, undefined, 5000);
  // Chrome ends itself a minute later when a page is still in the context, and ours is one that nobody else closes.
  const past = await agent.past();
  const left = async () => (await past.ask("Target.getTargets", { filter: [{}] })).targetInfos.filter((t: Params) => t.browserContextId === browserContextId);
  for (const end = Date.now() + 12_000; (await left()).length && Date.now() < end; ) await Bun.sleep(200);
  expect(await left()).toEqual([]);
  past.close();
  for (const targetId of tabs.slice(1)) await agent.line.ask("Target.closeTarget", { targetId });
  await until(async () => (await seen([agent.tab]))[0] === "visible");
}, 30_000);

test("a tab that somebody else has opened in the background comes to the front with the first act in it", async () => {
  const url = await agent.read<string>("location.href");
  const past = await agent.past();
  const { targetId } = await past.ask("Target.createTarget", { url, background: true });
  past.close();
  await agent.at("Emulation.setFocusEmulationEnabled", { enabled: true }, targetId);
  await until(() => agent.read<boolean>("document.readyState === 'complete' && !!globalThis.go", targetId));
  expect(await agent.read<string>("document.visibilityState")).toBe("visible");
  const before = acts("press").length;
  await agent.click(await agent.middle("#go", targetId), targetId);
  expect(acts("press")).toHaveLength(before + 1);
  expect(await agent.read<string>("document.visibilityState")).toBe("hidden");
  // As omp's own browser tool does it: a text by script, a tick and a button right after each other.
  const { result } = await agent.at("Runtime.evaluate", { expression: "document.querySelector('#name')" }, targetId);
  const start = said.length;
  const fill = "function() { this.value = 'Sam'; this.dispatchEvent(new Event('input', { bubbles: true })) }";
  await agent.at("Runtime.callFunctionOn", { objectId: result.objectId, functionDeclaration: fill }, targetId);
  await agent.click(await agent.middle("#tick", targetId), targetId);
  await agent.click(await agent.middle("#go", targetId), targetId);
  expect(said.slice(start).flatMap((s) => s.act ?? [])).toEqual(["type", "toggle", "press"]);
  await agent.click(await agent.middle("#go"));
  expect(await agent.read<string>("document.visibilityState")).toBe("visible");
  await agent.line.ask("Target.closeTarget", { targetId });
});

test("what is out of sight is scrolled to", async () => {
  const { result } = await agent.at("Runtime.evaluate", { expression: "document.querySelector('#deep')" });
  await agent.at("DOM.scrollIntoViewIfNeeded", { objectId: result.objectId });
  expect(acts("scroll").at(-1)!.amount).toBeGreaterThan(500);
  const again = acts("scroll").length;
  await agent.at("DOM.scrollIntoViewIfNeeded", { objectId: result.objectId });
  expect(acts("scroll")).toHaveLength(again);
  await agent.read("scrollTo(0, 0)");
});

test("a pinch shows a part of the page, and the hand finds its place there", async () => {
  await agent.at("Emulation.setPageScaleFactor", { pageScaleFactor: 2 });
  await agent.click({ x: 60, y: 60 });
  const down = (await agent.read<Seen[]>("seen")).filter((s) => s.kind === "mousedown").at(-1)!;
  const press = said.filter((s) => s.act).at(-1)!;
  expect(Math.hypot(press.x! - down.x, press.y! - down.y)).toBeLessThan(1.5);
  await agent.at("Emulation.setPageScaleFactor", { pageScaleFactor: 1 });
});

test("after a drop or a cancelled drag the pointer is free again", async () => {
  const data = { items: [], dragOperationsMask: 1 };
  for (const end of ["drop", "dragCancel"]) {
    const card = await agent.middle("#card");
    await agent.mouse("mousePressed", card);
    await agent.at("Input.dispatchDragEvent", { type: "dragOver", ...(await agent.middle("#bin")), data });
    // The page never began this drag, so the browser may refuse to end it.
    await agent.at("Input.dispatchDragEvent", { type: end, ...(await agent.middle("#bin")), data }).catch(() => {});
    const start = Date.now();
    await agent.mouse("mouseMoved", { x: 700, y: 20 }, { button: "none" });
    expect(Date.now() - start).toBeLessThan(100);
    const before = acts("press").length;
    await agent.mouse("mouseReleased", card);
    await agent.click(await agent.middle("#go"));
    expect(acts("press")).toHaveLength(before + 1);
  }
});

test("a press that closes its own tab lets go", async () => {
  const { targetId } = await agent.line.ask("Target.createTarget", { url: "about:blank" });
  await agent.read("document.documentElement.innerHTML = '<button id=end>End</button>', onmousedown = () => close(), 0", targetId);
  const start = said.length;
  // The button never comes up: there is no page any more that it could come up in.
  await agent.mouse("mousePressed", await agent.middle("#end", targetId), {}, targetId).catch(() => {});
  await until(async () => !(await agent.line.tabs()).includes(targetId));
  await until(() => said.slice(start).some((s) => s.lift));
  const before = acts("press").length;
  await agent.click(await agent.middle("#go"));
  expect(acts("press")).toHaveLength(before + 1);
});

test("two sessions that work at the same time do not take each other's button", async () => {
  const { targetInfos } = await agent.line.ask("Target.getTargets");
  const frame = targetInfos.find((t: Params) => t.type === "iframe").targetId;
  const knob = await agent.middle("#knob");
  await agent.mouse("mousePressed", knob);
  const before = acts("press").length;
  await agent.click(await agent.middle("#in", frame), frame);
  expect(acts("press")).toHaveLength(before + 1);
  const start = said.length;
  await agent.mouse("mouseMoved", { x: knob.x - 60, y: knob.y }, { buttons: 1 });
  await agent.mouse("mouseReleased", { x: knob.x - 60, y: knob.y });
  expect(said.slice(start).filter((s) => s.follow).length).toBeGreaterThan(4);
});

test("what is taken in the page goes on into a frame of it, and is let go there", async () => {
  const { targetInfos } = await agent.line.ask("Target.getTargets");
  const frame = targetInfos.find((t: Params) => t.type === "iframe").targetId;
  const start = said.length;
  await agent.mouse("mousePressed", await agent.middle("#knob"));
  await agent.mouse("mouseMoved", { x: 20, y: 10 }, { buttons: 1 }, frame);
  const box = await agent.read<{ x: number; y: number }>("(({ x, y }) => ({ x, y }))(document.querySelector('iframe').getBoundingClientRect())");
  const follows = () => said.slice(start).filter((s) => s.follow);
  expect(follows().length).toBeGreaterThan(4);
  const press = said.slice(start).find((s) => s.act)!;
  const knob = await agent.middle("#knob");
  // Three points are the border of the frame.
  expect(follows().at(-1)!.follow![0] - press.x!).toBeCloseTo(box.x + 3 + 20 - knob.x, -1);
  await agent.at("Input.dispatchDragEvent", { type: "dragCancel", x: 20, y: 10, data: { items: [], dragOperationsMask: 1 } }, frame).catch(() => {});
  await until(() => said.slice(start).some((s) => s.lift));
  await agent.mouse("mouseReleased", await agent.middle("#knob"));
  await agent.click(await agent.middle("#go"));
  expect(said.slice(start).filter((s) => s.act === "press")).toHaveLength(1);
});

test("an agent that leaves in the middle takes its hand and its plans along", async () => {
  const guest = await Eye.open(`ws://127.0.0.1:${agent.port}/`);
  const place = await agent.middle("#go");
  const start = said.length;
  for (let i = 0; i < 4; i++)
    for (const type of ["mousePressed", "mouseReleased"])
      guest.at(agent.tab, "Input.dispatchMouseEvent", { type, x: place.x + i * 20, y: place.y, button: "left", clickCount: 1 }).catch(() => {});
  await until(() => said.slice(start).some((s) => s.act));
  guest.close();
  await Bun.sleep(1500);
  expect(said.slice(start).filter((s) => s.act)).toHaveLength(1);
});

test("a field in the shadow of an element, and one in a frame that nobody has clicked", async () => {
  const typed = () => acts("type").at(-1)!;
  await agent.read("shade.shadowRoot.querySelector('input').focus()");
  let before = acts("type").length;
  await agent.at("Input.insertText", { text: "in the shadow" });
  expect(acts("type")).toHaveLength(++before);
  expect(await agent.read<string>("shade.shadowRoot.querySelector('input').value")).toBe("in the shadow");
  const { targetInfos } = await agent.line.ask("Target.getTargets");
  const frame = targetInfos.find((t: Params) => t.type === "iframe").targetId;
  // A hidden one of another site, as many pages have.
  await agent.read("document.querySelector('iframe').insertAdjacentHTML('afterend', `<iframe id=hidden style='display:none' src='${document.querySelector('iframe').src}'></iframe>`)");
  await until(async () => (await agent.line.ask("Target.getTargets")).targetInfos.filter((t: Params) => t.type === "iframe").length > 1);
  await agent.read("document.querySelector('iframe').focus()");
  await agent.read("document.querySelector('#word').focus()", frame);
  for (const target of [frame, agent.tab]) {
    await Bun.sleep(600);
    await agent.at("Input.insertText", { text: "far" }, target);
    expect(acts("type")).toHaveLength(++before);
    const outer = await agent.read<{ x: number; y: number }>("(({ x, y }) => ({ x, y }))(document.querySelector('iframe').getBoundingClientRect())");
    const inner = await agent.middle("#word", frame);
    // From the last press we know where the page begins on the screen.
    const down = (await agent.seen("go", "mousedown")).at(-1)!;
    const go = await agent.middle("#go");
    expect(Math.abs(typed().y! - (down.y - go.y + outer.y + 3 + inner.y))).toBeLessThan(14);
  }
  expect(await agent.read<string>("document.querySelector('#word').value", frame)).toBe("farfar");
  await agent.read("document.querySelector('#hidden').remove()");
});

test("a hand that never comes does not stop the agent", async () => {
  late = true;
  const clicks: number[] = [];
  for (let i = 0; i < 5; i++) {
    const start = Date.now();
    await agent.click(await agent.middle(i % 2 ? "#go" : "#bin"));
    clicks.push(Date.now() - start);
  }
  // A few times it may only be slow, on a busy computer. After that nobody asks it any more.
  expect(Math.max(...clicks)).toBeLessThan(1500);
  expect(clicks.at(-1)).toBeLessThan(250);
  late = false;
}, 15_000);

test("a text arrives once when page and hand are slow", async () => {
  const field = "document.querySelector('#name')";
  await agent.read(`${field}.value = "", ${field}.focus(), ${field}.oninput = () => { for (const end = Date.now() + 700; Date.now() < end;); }, 0`);
  await agent.at("Input.insertText", { text: "Sam" });
  expect(await agent.read<string>(`${field}.value`)).toBe("Sam");
  late = true;
  await agent.at("Input.insertText", { text: " and Eve" });
  late = false;
  expect(await agent.read<string>(`${field}.oninput = null, ${field}.value`)).toBe("Sam and Eve");
}, 15_000);

test("says how things are, and only to programs on this computer", async () => {
  const state = (await (await fetch(`${agent.http}/paperhands`)).json()) as Params;
  expect(state.chrome).toMatchObject({ connected: true, startedByUs: true });
  expect(state.clients).toHaveLength(1);
  expect(state.inputs.withHand).toBeGreaterThan(8);
  expect(state.inputs.withoutHand).toBeGreaterThan(0);
  expect((await fetch(`${agent.http}/json/version`, { headers: { Host: "evil.example" } })).status).toBe(403);
  expect((await fetch(`${agent.http}/json/version`, { headers: { Origin: "https://evil.example" } })).status).toBe(403);
});

test("the hands are looked for again after they have stopped", async () => {
  await Bun.sleep(3000);
  const without = async () => ((await (await fetch(`${agent.http}/paperhands`)).json()) as Params).inputs.withoutHand;
  await agent.click(await agent.middle("#go"));
  const before = await without();
  await agent.click(await agent.middle("#tick"));
  expect(await without()).toBe(before);
}, 10_000);

test("tools with half an address or an old one get the browser's socket", async () => {
  const [port, path] = (await Bun.file(join(agent.dir, "connect/DevToolsActivePort")).text()).split("\n");
  expect(Number(port)).toBe(agent.port);
  for (const at of ["", "/", "/devtools/browser/of-yesterday", path]) {
    const line = await Eye.open(`ws://127.0.0.1:${port}${at}`);
    expect((await line.ask("Target.getTargets")).targetInfos.length).toBeGreaterThan(0);
    line.close();
  }
});

test("an agent that closes the browser only leaves it, for the others are still there", async () => {
  const guest = await Eye.open(`ws://127.0.0.1:${agent.port}/`);
  await expect(guest.ask("Browser.crashGpuProcess")).rejects.toThrow("others");
  const { browserContextId } = await agent.line.ask("Target.createBrowserContext");
  await expect(guest.ask("Target.disposeBrowserContext", { browserContextId })).rejects.toThrow("others");
  await agent.line.ask("Target.disposeBrowserContext", { browserContextId });
  const own = await guest.ask("Target.createBrowserContext");
  const other = await guest.ask("Target.createBrowserContext");
  await guest.ask("Target.disposeBrowserContext", own);
  expect(await guest.ask("Browser.close")).toEqual({});
  await guest.closed;
  // What it has left behind may go. The browser may have been faster.
  await agent.line.ask("Target.disposeBrowserContext", other).catch((e: Error) => expect(e.message).not.toContain("others"));
  // The old way to speak to a tab carries a message inside a message.
  const old = await Eye.open(`ws://127.0.0.1:${agent.port}/`);
  const { sessionId } = await old.ask("Target.attachToTarget", { targetId: agent.tab, flatten: false });
  await old.ask("Target.sendMessageToTarget", { sessionId, message: JSON.stringify({ id: 1, method: "Browser.close" }) });
  await Bun.sleep(500);
  expect(await agent.read<number>("1 + 1")).toBe(2);
  old.close();
  const crash = await Eye.open(`ws://127.0.0.1:${agent.port}/`);
  expect(await crash.ask("Browser.crash")).toEqual({});
  expect(await agent.read<number>("1 + 1")).toBe(2);
});

test("a second line on another port leaves the browser of the first one open", async () => {
  const port = await free();
  const second = agent.run(["--headless", "--no-in-page"], port);
  await until(async () => {
    const state = (await (await fetch(`http://127.0.0.1:${port}/paperhands`)).json()) as Params;
    return state.pid === second.pid && state.chrome.connected;
  });
  const guest = await Eye.open(`ws://127.0.0.1:${port}/`);
  const { targetInfos } = await guest.ask("Target.getTargets");
  expect(targetInfos.map((t: Params) => t.targetId)).toContain(agent.tab);
  expect(await agent.end(second, port)).toBe(0);
  await Bun.sleep(500);
  expect(await agent.read<number>("1 + 1")).toBe(2);
}, 15_000);

test("a second one finds the first, and a closed browser comes back", async () => {
  const second = agent.run(["--later"]);
  expect(await second.exited).toBe(0);
  // The file of a browser that has crashed stays, and another browser may get its port.
  const note = join(agent.dir, "chrome/DevToolsActivePort");
  let taken = 0;
  const stranger = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch(req, server) {
      if (req.headers.get("upgrade")) taken++;
      return Response.json({ webSocketDebuggerUrl: `ws://127.0.0.1:${server.port}/devtools/browser/stranger` });
    },
  });
  const past = await agent.past();
  await past.ask("Browser.close");
  await past.closed;
  await Bun.sleep(300);
  await Bun.write(note, `${stranger.port}\n/devtools/browser/ours`);
  await agent.line.closed;
  // agent-browser waits two seconds for this, others only one.
  const asked = Date.now();
  expect((await fetch(`${agent.http}/json/version`)).status).toBe(200);
  expect(Date.now() - asked).toBeLessThan(950);
  expect(await agent.connect()).toStartWith(`ws://127.0.0.1:${agent.port}/devtools/browser/`);
  expect(agent.tab).toBeString();
  expect(taken).toBe(0);
  expect(await Bun.file(note).text()).not.toStartWith(String(stranger.port));
  await stranger.stop(true);
}, 15_000);

test("the arm always comes from below, also to the address and to a place at another edge", () => {
  const moves = said.filter((s) => s.act && s.act !== "bye");
  expect(moves.length).toBeGreaterThan(20);
  expect(moves.filter((s) => (s as { side?: string }).side !== "bottom")).toEqual([]);
});

test("a number comes whole, because half of it is another number", async () => {
  await agent.read(`document.body.insertAdjacentHTML("afterbegin", '<input id=amount type=number value=0>'), amount.oninput = () => { if (Number(amount.value) !== amount.valueAsNumber) amount.value = Number(amount.value); }, amount.focus(), amount.select()`);
  await agent.at("Input.insertText", { text: "12.50" });
  expect(await agent.read<string>("amount.value")).toBe("12.50");
  await agent.read("amount.remove()");
});

test("a command that says null for its parameters is a command without them", async () => {
  const line = new WebSocket(`${agent.http.replace("http", "ws")}/devtools/browser/x`);
  const { promise, resolve } = Promise.withResolvers<string>();
  line.onopen = () => line.send('{"id":7,"method":"Browser.getVersion","params":null}');
  line.onmessage = ({ data }) => resolve(String(data));
  line.onclose = () => resolve("closed");
  expect(JSON.parse(await promise).id).toBe(7);
  line.close();
});
