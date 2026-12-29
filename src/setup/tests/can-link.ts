import { mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Windows lets only an administrator make links, or somebody who has turned on its developer mode. */
export const links = (() => {
  const dir = mkdtempSync(join(tmpdir(), "paperhands-can-link-"));
  try {
    symlinkSync(dir, join(dir, "link"));
    return true;
  } catch {
    return false;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
})();
