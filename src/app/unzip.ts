// Runs before Electron's install.js on Windows (launch.ts). Its unpacker is a native module that needs Microsoft's C++
// runtime, which a fresh Windows does not have ("Cannot find native binding"). Windows brings a tar that knows zip.
import { spawnSync } from "node:child_process";
import { mkdirSync, openSync } from "node:fs";
import Module from "node:module";
import { join } from "node:path";

const loader = Module as unknown as { _load(name: string, ...rest: unknown[]): unknown };
const load = loader._load;
loader._load = function (name, ...rest) {
  if (name !== "@electron-internal/extract-zip") return load.call(this, name, ...rest);
  return {
    async extract(zip: string, { dir }: { dir: string }) {
      mkdirSync(dir, { recursive: true });
      const tar = join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe");
      // It gets no paths: letters that the old code page of this Windows does not have, it cannot read.
      const { status, error, stderr } = spawnSync(tar, ["-xf", "-"], { cwd: dir, windowsHide: true, stdio: [openSync(zip, "r"), "ignore", "pipe"] });
      if (status !== 0) throw error ?? new Error(`tar: ${stderr}`);
    },
  };
};
