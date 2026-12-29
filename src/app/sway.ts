// sway keeps the windows of other workspaces mapped and does not say so in X11. Its own program knows.
import { execFileSync } from "node:child_process";

interface Node {
  window?: number | null;
  visible?: boolean;
  nodes?: Node[];
  floating_nodes?: Node[];
}

/** The X11 windows in this tree that are out of sight. */
export function unseen(tree: Node, found = new Set<number>()): Set<number> {
  if (tree.window && tree.visible === false) found.add(tree.window);
  for (const node of [...(tree.nodes ?? []), ...(tree.floating_nodes ?? [])]) unseen(node, found);
  return found;
}

/** So long one answer holds, in milliseconds: each look at the windows asks for many of them. */
const FRESH = 100;

/** Whether sway shows a window now; nothing where there is no sway. */
export function sway(): ((window: number) => boolean) | undefined {
  if (!process.env.SWAYSOCK) return;
  let away = new Set<number>();
  let asked = -Infinity;
  return (window) => {
    if (performance.now() - asked > FRESH) {
      try {
        away = unseen(JSON.parse(execFileSync("swaymsg", ["-r", "-t", "get_tree"], { encoding: "utf8", timeout: 500, stdio: ["ignore", "pipe", "ignore"] })));
        asked = performance.now();
      } catch {
        // On a busy computer the last answer is better than none, and to ask at once again would only cost time.
        asked = performance.now() + 2000;
      }
    }
    return !away.has(window);
  };
}
