import { expect, test } from "bun:test";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

for (const desktops of ["good", "failed good", "missing good"]) {
  test.skipIf(process.platform === "win32")(`the rig table reports every row on a fresh checkout: ${desktops}`, () => {
    const dir = mkdtempSync(join(tmpdir(), "rig-table-"));
    try {
      mkdirSync(join(dir, "probe"));
      copyFileSync(join(import.meta.dir, "../../rigs/probe/table.sh"), join(dir, "probe/table.sh"));
      writeFileSync(join(dir, "rig.sh"), `#!/bin/sh
[ "$1" = missing ] || echo '{"desktop":"'"$1"'"}' > "out/$1-$4-$5.json"
[ "$1" != failed ]
`, { mode: 0o755 });
      const run = Bun.spawnSync(["bash", "probe/table.sh", desktops, "x11-x11"], { cwd: dir });
      expect(run.exitCode).toBe(desktops === "good" ? 0 : 1);
      expect(run.stdout.toString()).toContain('{"desktop":"good"}');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
}
