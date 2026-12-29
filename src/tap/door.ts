// Gives the front back on macOS. A link that opens a tab of its own brings the whole browser up, and nothing in the
// DevTools protocol keeps it from that. So we remember who was in front, and put them there again.
import { spawn } from "node:child_process";

/** Runs in macOS' own script language, where these calls need no permission. It sleeps until something happens. */
const SCRIPT = `
ObjC.import("AppKit");
ObjC.import("CoreGraphics");
ObjC.import("stdlib");
const [SOON, WAIT] = [1000, 400];
const space = $.NSWorkspace.sharedWorkspace;
const input = $.NSFileHandle.fileHandleWithStandardInput;
const now = () => $.NSDate.date.timeIntervalSince1970 * 1000;
let [browser, front, before, since, until] = [0, space.frontmostApplication.processIdentifier, 0, 0, 0];
// Whoever has just clicked wants to be there.
const clicked = () => $.CGEventSourceSecondsSinceLastEventType(1, 1) * 1000 < SOON;
const back = () => {
  until = 0;
  if (!clicked()) $.NSRunningApplication.runningApplicationWithProcessIdentifier(before).activateWithOptions(0);
};
ObjC.registerSubclass({ name: "Door", methods: {
  "came:": { types: ["void", ["id"]], implementation(note) {
    const app = note.userInfo.objectForKey("NSWorkspaceApplicationKey").processIdentifier;
    if (app === front) return;
    [before, front, since] = [front, app, now()];
    if (front === browser && since < until) back();
  } },
  "said:": { types: ["void", ["id"]], implementation() {
    const data = input.availableData;
    if (!Number(data.length)) $.exit(0);
    browser = Number(ObjC.unwrap($.NSString.alloc.initWithDataEncoding(data, 4)).trim().split("\\n").pop());
    if (front !== browser) until = now() + WAIT;
    else if (before && now() - since < SOON) back();
    input.waitForDataInBackgroundAndNotify;
  } },
} });
const door = $.Door.alloc.init;
space.notificationCenter.addObserverSelectorNameObject(door, "came:", "NSWorkspaceDidActivateApplicationNotification", $());
$.NSNotificationCenter.defaultCenter.addObserverSelectorNameObject(door, "said:", "NSFileHandleDataAvailableNotification", input);
input.waitForDataInBackgroundAndNotify;
$.NSRunLoop.currentRunLoop.run;
`;

export class Door {
  readonly #script;
  /** what the script ended with */
  readonly ended: Promise<number | null>;

  /** `browser` is the number of its process. */
  constructor(private readonly browser: number) {
    // It ends with us: nothing more comes in.
    this.#script = spawn("osascript", ["-l", "JavaScript", "-e", SCRIPT], { stdio: ["pipe", "ignore", "ignore"] });
    this.ended = new Promise((done) => this.#script.once("error", () => done(null)).once("exit", done));
    this.#script.unref();
    this.#script.stdin.on("error", () => {});
    (this.#script.stdin as unknown as { unref?(): void }).unref?.();
  }

  /** The browser has come up for a tab, or is about to. The program that was in front goes there again. */
  back() {
    this.#script.stdin.write(`${this.browser}\n`);
  }

  end() {
    this.#script.stdin.end();
  }
}
