import { expect, test } from "bun:test";
import { unseen } from "./sway.ts";
import { type Found, pick, under } from "./windows.ts";

const window = (id: number, pid: number, x: number, y: number, title?: string, seen = true): Found => ({ id, pid, seen, x, y, width: 800, height: 600, ...(title !== undefined && { title }) });

test("of two windows of one browser the one with the right frame wins, also when it lies behind", () => {
  const all = [window(1, 7, 20, 20), window(2, 7, 60, 40)];
  expect(pick(all, { pid: 7, rect: [60, 40, 800, 600] }, 400, 300)?.id).toBe(2);
});

test("a title beats a frame that fits better", () => {
  const all = [window(1, 7, 0, 0, "Mail"), window(2, 7, 100, 0, "Shop - Google Chrome")];
  expect(pick(all, { pid: 7, title: "Shop", rect: [0, 0, 800, 600] }, 400, 300)?.id).toBe(2);
});

test("a window that does not hold the place is never meant", () => {
  expect(pick([window(1, 7, 0, 0)], { pid: 7 }, 2000, 300)).toBeUndefined();
});

test("without its owner a window must fit by name and place", () => {
  const all = [window(1, 7, 0, 0, "Mail")];
  expect(pick(all, { title: "Shop" }, 10, 10)).toBeUndefined();
  expect(pick(all, { rect: [500, 0, 800, 600] }, 600, 10)).toBeUndefined();
  expect(pick(all, { rect: [4, 0, 800, 600] }, 600, 10)?.id).toBe(1);
  // macOS does not tell titles: a name alone says nothing there.
  expect(pick([window(1, 7, 0, 0)], { title: "Shop" }, 10, 10)).toBeUndefined();
});

test("nothing said, nothing found", () => {
  expect(pick([window(1, 7, 0, 0, "Mail")], {}, 10, 10)).toBeUndefined();
});

test("a window on another Space gets no hand, not even above another window of the same browser", () => {
  const rect: [number, number, number, number] = [60, 40, 800, 600];
  const away = window(2, 7, 60, 40, undefined, false);
  expect(under([window(1, 9, 0, 0), away], { pid: 7, rect }, 400, 300)).toBeUndefined();
  // A window manager without such a list says nothing.
  expect(under([], { pid: 7, rect }, 400, 300)).toBe(0);
  // Chrome opens its second window a little beside the first one, and that one is in sight.
  expect(under([window(1, 7, 82, 62), away], { pid: 7, rect }, 400, 300)).toBeUndefined();
  expect(under([{ ...away, seen: true }], { pid: 7, rect }, 400, 300)).toMatchObject({ id: 2 });
  // Its program has no window here at all.
  expect(under([window(1, 9, 0, 0)], { pid: 7 }, 400, 300)).toBeUndefined();
});

test("above all windows only when nobody can tell which one is meant", () => {
  expect(under([window(1, 9, 0, 0)], undefined, 400, 300)).toBe(0);
  expect(under([window(1, 9, 0, 0)], {}, 400, 300)).toBe(0);
  // macOS does not tell titles.
  expect(under([window(1, 9, 0, 0)], { title: "Shop" }, 400, 300)).toBe(0);
  expect(under([window(1, 9, 0, 0, "Mail")], { title: "Shop" }, 400, 300)).toBeUndefined();
  // A browser that speaks Wayland itself is in no list; one that is in the list, but not in sight, is on another workspace.
  expect(under([window(1, 9, 0, 0, "Mail")], { pid: 7 }, 400, 300, true)).toBe(0);
  expect(under([window(1, 7, 0, 0, "Shop", false)], { pid: 7 }, 400, 300, true)).toBeUndefined();
});

test("sway's tree tells which X11 windows are on another workspace", () => {
  const tree = { nodes: [{ nodes: [{ window: 11, visible: true }, { window: null, visible: false }] }, { floating_nodes: [{ window: 12, visible: false }], nodes: [{ window: 13, visible: false }] }] };
  expect([...unseen(tree)].sort()).toEqual([12, 13]);
});
