import { expect, test } from "bun:test";
import { nowhere } from "./launch.ts";

test("a hand lies on a screen only where windows are see-through and let clicks through", () => {
  expect(nowhere({}, "darwin")).toBeUndefined();
  expect(nowhere({ SESSIONNAME: "Console" }, "win32")).toBeUndefined();
  expect(nowhere({ DISPLAY: ":0", WAYLAND_DISPLAY: "wayland-0" }, "linux")).toBeUndefined();
  expect(nowhere({ SESSIONNAME: "RDP-Tcp#3" }, "win32")).toContain("Remote Desktop");
  // WSL has a display of its own, and still no hand can lie there.
  expect(nowhere({ DISPLAY: ":0", WSL_DISTRO_NAME: "Ubuntu" }, "linux")).toContain("WSL");
  expect(nowhere({ WAYLAND_DISPLAY: "wayland-0" }, "linux")).toContain("XWayland");
  expect(nowhere({}, "linux")).toContain("no display");
});
