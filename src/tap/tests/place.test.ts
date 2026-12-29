// Where a page begins in its window, as far as the sizes tell.
import { expect, test } from "bun:test";
import { inside } from "../place.ts";

const window = (width: number, height: number) => ({ left: 0, top: 0, width, height });

test("a window with thin borders, and one that fills the screen", () => {
  expect(inside(window(1280, 800), { w: 1280, h: 713 }, 1)).toEqual({ x: 0, y: 87 });
  expect(inside(window(1296, 808), { w: 1280, h: 713 }, 1)).toEqual({ x: 8, y: 87 });
});

test("GNOME counts a wide shadow to the window, normal, resized and maximised", () => {
  // Measured on Ubuntu 24.04; the page really begins at 22,106, and at 0,87 when the window is maximised.
  for (const [w, h, inW, inH] of [[1050, 848, 1006, 717], [864, 684, 820, 553]] as const) {
    const at = inside(window(w, h), { w: inW, h: inH }, 1, 40)!;
    expect(Math.hypot(at.x - 22, at.y - 106)).toBeLessThanOrEqual(3);
  }
  expect(inside(window(1374, 868), { w: 1374, h: 781 }, 1, 40)).toEqual({ x: 0, y: 87 });
});

test("a page of another size, or one with a panel beside it, says nothing", () => {
  expect(inside(window(1280, 800), { w: 390, h: 844 }, 1, 40)).toBeUndefined();
  expect(inside(window(1280, 800), { w: 920, h: 713 }, 1, 40)).toBeUndefined();
  expect(inside(window(1050, 848), { w: 1006, h: 717 }, 1, 12)).toBeUndefined();
});

test("a mouse event knows better than the sizes", () => {
  const mouse = { inWindow: { x: 122, y: 206 }, inPage: { x: 100, y: 100 } };
  expect(inside(window(1050, 848), { w: 1006, h: 717, mouse }, 1)).toEqual({ x: 22, y: 106 });
});
