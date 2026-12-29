import { expect, test } from "bun:test";
import { Door } from "../door.ts";

test.skipIf(process.platform !== "darwin")("the script that gives the front back understands us, and ends with us", async () => {
  // Not the browser of anybody: nothing comes to the front here.
  const door = new Door(process.pid);
  door.back();
  let over = false;
  void door.ended.then(() => (over = true));
  await Bun.sleep(1500);
  expect(over).toBe(false);
  door.end();
  expect(await door.ended).toBe(0);
}, 10_000);
