import { afterEach, beforeEach, expect, test } from "bun:test";
import { chmodSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync, renameSync, rmSync, statSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { agents, type Place } from "../agents.ts";
import { changes, make, undo, write } from "../config.ts";
import { me } from "../me.ts";
import { plan, setup } from "../setup.ts";
import { links } from "./can-link.ts";

// Many people keep their settings in a repository of dotfiles and only have links in the usual places.
let at: Place;
let dots: string;
const FILES = [".claude.json", ".cursor/mcp.json", ".codex/config.toml"];
beforeEach(() => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "paperhands-links-")));
  const home = join(dir, "home");
  dots = join(dir, "dotfiles");
  mkdirSync(home);
  cpSync(join(import.meta.dir, "home"), home, { recursive: true });
  for (const file of FILES) {
    mkdirSync(dirname(join(dots, file)), { recursive: true });
    renameSync(join(home, file), join(dots, file));
    symlinkSync(join(dots, file), join(home, file));
  }
  mkdirSync(join(dots, "skills"));
  mkdirSync(join(home, ".claude"));
  symlinkSync(join(dots, "skills"), join(home, ".claude/skills"));
  at = { home, platform: "linux", env: { PATH: "", DISPLAY: ":0", PAPERHANDS_BROWSER: process.execPath }, cwd: join(home, "nowhere") };
});
afterEach(() => {
  for (const folder of [dots, join(dots, ".codex")]) if (existsSync(folder)) chmodSync(folder, 0o700);
  rmSync(dirname(at.home), { recursive: true, force: true });
});

const linked = (file: string) => lstatSync(join(at.home, file)).isSymbolicLink() && readlinkSync(join(at.home, file)) === join(dots, file);
const read = (...file: string[]) => readFileSync(join(...file), "utf8");
/** What `setup` prints. */
async function said(...args: string[]): Promise<string> {
  const before = console.log;
  let text = "";
  console.log = (line: string) => void (text += `${line}\n`);
  try {
    await setup(args, at);
  } finally {
    console.log = before;
  }
  return text;
}

test.skipIf(!links)("settings behind a link are changed where they lie, and undo brings back the same bytes; the links stay", () => {
  chmodSync(join(dots, ".claude.json"), 0o640);
  const before = FILES.map((file) => read(dots, file));
  const mine = plan(at).tools.filter((t) => t.settings.file.startsWith(dots));
  expect(new Set(mine.map((t) => t.settings.file)).size).toBe(3);
  for (const t of mine) write(at, t.settings, t.server);
  for (const file of FILES) {
    expect(linked(file)).toBe(true);
    expect(read(dots, file)).toContain("paperhands@");
    // The half-written file lay beside the real one and is gone.
    expect(readdirSync(dirname(join(dots, file))).filter((name) => name.includes(".paperhands-"))).toEqual([]);
  }
  if (process.platform !== "win32") expect(statSync(join(dots, ".claude.json")).mode & 0o777).toBe(0o640);
  undo(at);
  expect(FILES.map((file) => read(dots, file))).toEqual(before);
  expect(FILES.every(linked)).toBe(true);
  if (process.platform !== "win32") expect(statSync(join(dots, ".claude.json")).mode & 0o777).toBe(0o640);
});

test.skipIf(!links)("a settings file that becomes a link after we have changed it stays a link, and undo reaches it", () => {
  const file = join(at.home, ".omp/agent/mcp.json");
  const before = read(file);
  const t = plan(at, "omp").tools[0]!;
  write(at, t.settings, t.server);
  renameSync(file, join(dots, "omp.json"));
  symlinkSync(join(dots, "omp.json"), file);
  undo(at);
  expect(lstatSync(file).isSymbolicLink()).toBe(true);
  expect(read(dots, "omp.json")).toBe(before);
});

test.skipIf(!links)("the skill goes through a linked folder, and undo removes the skill and not the link", () => {
  const file = join(at.home, ".claude/skills/paperhands/SKILL.md");
  expect(make(at, file, "ours")).toBe(true);
  expect(read(dots, "skills/paperhands/SKILL.md")).toBe("ours");
  undo(at);
  expect(existsSync(join(dots, "skills/paperhands/SKILL.md"))).toBe(false);
  expect(lstatSync(join(at.home, ".claude/skills")).isSymbolicLink()).toBe(true);
});

test.skipIf(!links)("a skill that somebody has made a link stays, with what is behind it", () => {
  const file = join(at.home, ".claude/skills/paperhands/SKILL.md");
  make(at, file, "ours");
  renameSync(file, join(dots, "kept.md"));
  symlinkSync(join(dots, "kept.md"), file);
  expect(undo(at).join()).toContain("made it a link");
  expect(read(file)).toBe("ours");
});

test.skipIf(!links)("a link that leads to nothing is left alone and named: settings, a skill, its folder, and at undo", async () => {
  rmSync(join(dots, ".cursor/mcp.json"));
  expect(agents(at).find((a) => a.id === "cursor")!.broken.join()).toContain("leads to nothing");
  expect(await said("--agent", "cursor")).toContain("leads to nothing");
  expect(linked(".cursor/mcp.json")).toBe(true);

  const file = join(at.home, ".claude/skills/paperhands/SKILL.md");
  mkdirSync(dirname(file));
  symlinkSync(join(dots, "gone.md"), file);
  expect(() => make(at, file, "ours")).toThrow("leads to nothing");
  expect(lstatSync(file).isSymbolicLink()).toBe(true);
  expect(existsSync(join(dots, "gone.md"))).toBe(false);
  rmSync(dirname(file), { recursive: true });
  rmSync(join(dots, "skills"), { recursive: true });
  expect(() => make(at, file, "ours")).toThrow("leads to nothing");
  expect(changes(at)).toEqual([]);

  const t = plan(at, "claude").tools[0]!;
  write(at, t.settings, t.server);
  rmSync(join(dots, ".claude.json"));
  expect(undo(at).join()).toContain("gone already");
  expect(linked(".claude.json")).toBe(true);
});

// On Windows a folder that is read-only still takes new files.
test.skipIf(process.platform === "win32")("what is read-only, as home-manager makes it, stays, and setup says what to put there by hand", async () => {
  const real = join(dots, ".codex/config.toml");
  const before = read(real);
  chmodSync(real, 0o444);
  chmodSync(dirname(real), 0o555);
  chmodSync(join(dots, "skills"), 0o555);
  const codex = await said("--write", "--agent", "codex");
  expect(codex).toContain("is read-only");
  expect(codex).toContain(`in ~/.codex/config.toml or in what makes this file: let "playwright" start with: ${me()} with npx @playwright/mcp@latest`);
  expect(codex).not.toContain('only then does "playwright"');
  expect(await said("--write", "--agent", "claude")).toContain("no skill for later sessions. By hand: copy ");
  // Only the folder is closed: a new file cannot take the place of the old one there.
  chmodSync(real, 0o644);
  const t = plan(at, "codex").tools[0]!;
  expect(() => write(at, t.settings, t.server)).toThrow("read-only");
  expect(read(real)).toBe(before);
  expect(linked(".codex/config.toml")).toBe(true);
  expect(readdirSync(dirname(real))).toEqual(["config.toml"]);
  chmodSync(join(dots, "skills"), 0o755);
});

test.skipIf(!links)("a file that became read-only in between keeps our words, and undo remembers them for the next time", () => {
  const t = plan(at, "claude").tools[0]!;
  const before = read(t.settings.file);
  write(at, t.settings, t.server);
  chmodSync(t.settings.file, 0o444);
  expect(undo(at).join()).toContain("could not be changed back");
  expect(changes(at)).toHaveLength(1);
  chmodSync(t.settings.file, 0o644);
  undo(at);
  expect(read(t.settings.file)).toBe(before);
});
