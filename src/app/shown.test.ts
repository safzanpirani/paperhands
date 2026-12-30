import { expect, test } from "bun:test";
import { agentOf, gesture } from "./shown.ts";

const all = new Map([
  [1, { pid: 1, parent: 0, name: "launchd" }],
  [300, { pid: 300, parent: 1, name: "ghostty" }],
  [310, { pid: 310, parent: 300, name: "zsh" }],
  [400, { pid: 400, parent: 310, name: "claude" }],
  [410, { pid: 410, parent: 400, name: "node" }],
  [420, { pid: 420, parent: 410, name: "bun" }],
  [430, { pid: 430, parent: 420, name: "machand" }],
  [500, { pid: 500, parent: 310, name: "python3.13" }],
  [510, { pid: 510, parent: 500, name: "machand" }],
]);
const look = (pid: number) => all.get(pid);

test("the agent is the first program above the helpers", () => {
  expect(agentOf(430, look)).toEqual({ pid: 400, name: "Claude" });
});

test("a script of one's own is the agent, not the terminal it runs in", () => {
  expect(agentOf(510, look).pid).toBe(310);
  expect(agentOf(99, look)).toEqual({ pid: 99 });
});

test("the hand is there before the sender stops waiting, and quicker after the first act", () => {
  const told = { act: "press", x: 10, y: 20, width: 40, window: 812, ms: 500 };
  expect(gesture(told)).toEqual({ act: "press", x: 10, y: 20, width: 40, ms: 200, window: { id: 812 } });
  expect(gesture(told, { x: 10, y: 70 })!.ms).toBe(85);
  expect(gesture(told, { x: 900, y: 700 })!.ms).toBe(150);
  expect(gesture({ ...told, ms: 60 }, { x: 10, y: 20 })!.ms).toBe(20);
  expect(gesture({ ...told, act: "explode" })).toBeUndefined();
});
