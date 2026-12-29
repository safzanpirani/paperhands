// Changes the settings of an agent: `npx -y paperhands with` goes in front of its browser tool, and away again.
import { createHash } from "node:crypto";
import { accessSync, chmodSync, constants, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, rmdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { applyEdits, modify, parse as parseJson } from "jsonc-parser/lib/esm/main.js";
import { parse as parseToml } from "smol-toml";
import { type Place, type Server, type Settings, servers, SHORT, steps } from "./agents.ts";
import { isMe, pack } from "./me.ts";

const OURS = () => ["-y", pack(), "with"];

export const wrapped = (command: string[]) => command.some((word, i) => isMe(word) && command[i + 1] === "with");

/** The words of a command line. Quotation marks hold a path with spaces together. */
const split = (line: string) => (line.match(/(?:"[^"]*"|'[^']*'|[^\s"'])+/g) ?? []).map((word) => word.replace(/"([^"]*)"|'([^']*)'/g, "$1$2"));

/** The same command with paperhands in front, in this version. */
export function wrap(command: string[], platform: NodeJS.Platform): string[] {
  if (wrapped(command)) return command.map((word, i) => (isMe(word) && command[i + 1] === "with" ? pack() : word));
  const [first = "", second = ""] = command;
  // Some editors take the whole command as one text and give it to a shell.
  if (!command[1] && /\s/.test(first) && !existsSync(first)) return wrap(split(first), platform);
  // Windows starts npx only through cmd.
  // An editor that was not started from a terminal may know npx only by its full path.
  const inner = command[2] ?? "";
  // With a space in it, cmd would take two quoted paths in one line apart.
  if (/^cmd(\.exe)?$/i.test(first) && /^\/c$/i.test(second)) return [first, second, /^\S*[\\/]npx(\.cmd)?$/i.test(inner) ? inner : "npx", ...OURS(), ...command.slice(2)];
  if (/(^|[\\/])npx(\.cmd)?$/.test(first)) return [first, ...OURS(), ...command];
  return [...(platform === "win32" ? ["cmd", "/c"] : []), "npx", ...OURS(), ...command];
}

/** The command without paperhands, whatever else somebody has changed in it. `cmd /c` stays only where it was before. */
function bare(command: string[], before: string[]): string[] {
  const ours = command.findIndex((word, i) => isMe(word) && command[i + 1] === "with");
  const [first = "", ...rest] = command.slice(ours + 2);
  const cmd = /^cmd(\.exe)?$/i.test(before[0] ?? "") && /^\/c$/i.test(before[1] ?? "") ? before.slice(0, 2) : [];
  // Only we know the short names.
  return [...cmd, ...(SHORT[first] ?? [first]), ...rest];
}

/** Where the value of a key begins and ends in one table of a TOML file. */
function span(text: string, from: number, to: number, key: string): [number, number] | undefined {
  const found = new RegExp(`^[ \\t]*${key}[ \\t]*=[ \\t]*`, "m").exec(text.slice(from, to));
  if (!found) return;
  const start = from + found.index + found[0].length;
  let depth = 0;
  for (let i = start; i < to; i++) {
    const c = text[i]!;
    if (c === '"' || c === "'") {
      for (i++; i < to && text[i] !== c; i++) if (c === '"' && text[i] === "\\") i++;
    } else if (c === "[") depth++;
    else if (c === "]") depth--;
    else if (c === "#") {
      while (i < to && text[i] !== "\n") i++;
      if (!depth) return [start, i];
      continue;
    }
    if (depth === 0 && (i + 1 >= to || /[\r\n#]/.test(text[i + 1]!))) return [start, i + 1];
  }
}

const row = (words: string[]) => `[${words.map((word) => JSON.stringify(word)).join(", ")}]`;

function editToml(text: string, name: string, command: string[]): string {
  const bare = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const head = new RegExp(`^[ \\t]*\\[\\s*mcp_servers\\s*\\.\\s*(?:${bare}|"${bare}"|'${bare}')\\s*\\].*$`, "m").exec(text);
  if (!head) throw new Error(`the table of ${name} has a form that paperhands cannot change`);
  const from = head.index + head[0].length;
  const next = /^[ \t]*\[/m.exec(text.slice(from).replace(/"(?:\\.|[^"\\\n])*"|'[^'\n]*'/g, (s) => "_".repeat(s.length)));
  const to = tableEnd(text, from, next ? from + next.index : text.length);
  const [first = "", ...rest] = command;
  const at = span(text, from, to, "command");
  if (!at) throw new Error(`the table of ${name} has no command`);
  const args = span(text, from, to, "args");
  const edits: [number, number, string][] = [[...at, JSON.stringify(first)]];
  if (args) edits.push([...args, row(rest)]);
  else if (rest.length) edits.push([at[1], at[1], `\nargs = ${row(rest)}`]);
  return edits.sort((a, b) => b[0] - a[0]).reduce((all, [a, b, now]) => all.slice(0, a) + now + all.slice(b), text);
}

/** A row of arguments may have lines that begin with a bracket too; only a line that parses as a head ends a table. */
function tableEnd(text: string, from: number, guess: number): number {
  for (let end = guess; end < text.length; ) {
    try {
      parseToml(text.slice(0, end));
      return end;
    } catch {
      const next = /^[ \t]*\[/m.exec(text.slice(end + 1));
      if (!next) break;
      end += 1 + next.index;
    }
  }
  return text.length;
}

function editJson(text: string, { under, project }: Settings, name: string, command: string[]): string {
  const [first = "", ...rest] = command;
  const indent = /^([ \t]+)\S/m.exec(text)?.[1] ?? "  ";
  const formattingOptions = { insertSpaces: !indent.includes("\t"), tabSize: indent.length, eol: text.includes("\r\n") ? "\r\n" : "\n" };
  const set = (now: string, path: string[], value: unknown) => applyEdits(now, modify(now, path, value, { formattingOptions }));
  const path = steps(parseJson(text, [], { allowTrailingComma: true }), { under, project });
  if (under === "mcp") return set(text, [...path, name, "command"], command);
  return set(set(text, [...path, name, "command"], first), [...path, name, "args"], rest);
}

/** The text of the settings with another command for one server. Throws when anything else would change with it. */
export function edit(text: string, settings: Settings, name: string, command: string[]): string {
  const now = settings.under === "mcp_servers" ? editToml(text, name, command) : editJson(text, settings, name, command);
  const wanted = servers(text, settings, true).map((s): Server => (s.name === name ? { name, command } : s));
  if (JSON.stringify(servers(now, settings, true)) !== JSON.stringify(wanted)) throw new Error(`the settings of ${name} have a form that paperhands cannot change`);
  return now;
}

export type Change = { file: string; hash: string; backup: string; under: Settings["under"]; project?: string; server: string; before: string[]; after: string[] } | { file: string; hash: string; made: true };

export const folder = (at: Place) => join(at.home, ".paperhands");
const book = (at: Place) => join(folder(at), "undo.json");
export const changes = (at: Place): Change[] => (existsSync(book(at)) ? JSON.parse(readFileSync(book(at), "utf8")) : []);
const hash = (text: string) => createHash("sha256").update(text).digest("hex");

function note(at: Place, all: Change[]) {
  if (all.length) put(book(at), JSON.stringify(all, null, 2), 0o600);
  else rmSync(book(at), { force: true });
}

const isLink = (file: string) => lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink() ?? false;

/**
 * Where a file really lies. Many people keep their settings in a folder of their own and only have links in the usual
 * places; a link must stay one. Throws when there is something that we may not change.
 */
function target(file: string): string {
  if (!existsSync(file)) {
    if (isLink(file)) throw new Error(`${file} is a link that leads to nothing`);
    const above = dirname(file);
    return above === file ? file : join(target(above), basename(file));
  }
  const real = realpathSync(file);
  const { uid, mode } = statSync(real);
  const me = process.getuid?.();
  if (me && uid !== me) throw new Error(`${named(file, real)} belongs to somebody else`);
  // Tools such as home-manager make files that nobody may change: they write them anew from their own source.
  if (!(mode & 0o200)) throw new Error(`${named(file, real)} is read-only`);
  try {
    accessSync(real, constants.W_OK);
  } catch {
    throw new Error(`${named(file, real)} cannot be written`);
  }
  return real;
}
const named = (file: string, real: string) => (isLink(file) ? `${file} (a link to ${real})` : file);

/** The same, together with the folder, in which the new text is written beside the old one. */
function changeable(file: string): string {
  const real = target(file);
  if (existsSync(real)) target(dirname(real));
  return real;
}

/** Writes a file so that nobody ever sees half of it. */
function put(file: string, text: string, mode?: number, was?: string) {
  const real = changeable(file);
  if (was !== undefined && readFileSync(real, "utf8") !== was) throw new Error("somebody has written into it just now; run the same once more");
  mkdirSync(dirname(real), { recursive: true, mode: 0o700 });
  const half = `${real}.paperhands-${process.pid}`;
  try {
    // It may hold keys: from the first byte nobody may read more than the old one allowed.
    const rights = mode ?? (existsSync(real) ? statSync(real).mode & 0o777 : 0o644);
    writeFileSync(half, text, { mode: rights });
    // The rights of a new file lose what the umask takes away; the old ones have to stay as they were.
    if (existsSync(real) && mode === undefined) chmodSync(half, statSync(real).mode & 0o777);
    renameSync(half, real);
  } catch (error) {
    rmSync(half, { force: true });
    throw error;
  }
}

export class ServerChanged extends Error {}

/** Puts paperhands in front of one server, after a copy of the file has been made. */
export function write(at: Place, settings: Settings, server: Server, tries = 0): Change {
  changeable(settings.file);
  const bytes = readFileSync(settings.file);
  const text = bytes.toString("utf8");
  const current = servers(text, settings).find((s) => s.name === server.name);
  if (!current || JSON.stringify(current.command) !== JSON.stringify(server.command)) {
    throw new ServerChanged(`The command for "${server.name}" changed. Run setup again.`);
  }
  const after = wrap(server.command, at.platform);
  const now = edit(text, settings, server.name, after);
  const all = changes(at);
  // An older version of ours may stand there. What is behind it is what somebody wants back.
  const first = all.find((c) => "before" in c && c.file === settings.file && c.project === settings.project && c.server === server.name);
  const before = first && "before" in first && wrapped(server.command) ? bare(server.command, first.before) : server.command;
  // A copy can hold keys of other tools, so only its owner may read it.
  const backup = join(folder(at), "backup", `${Date.now()}-${all.length}-${basename(settings.file)}`);
  mkdirSync(dirname(backup), { recursive: true, mode: 0o700 });
  writeFileSync(backup, bytes, { mode: 0o600 });
  const change: Change = { file: settings.file, hash: hash(now), backup, under: settings.under, project: settings.project, server: server.name, before, after };
  // Written down first: a change that nobody knows of could not be taken back.
  note(at, [...all, change]);
  // The agent that called us writes into this file all day. What it has written meanwhile must not get lost.
  if (!readFileSync(settings.file).equals(bytes)) {
    note(at, all);
    rmSync(backup, { force: true });
    if (tries > 20) throw new Error(`${settings.file} is being written to all the time`);
    return write(at, settings, server, tries + 1);
  }
  put(settings.file, now);
  return change;
}

/** Makes a new file, unless somebody else has made one there or has changed ours. Returns whether it is ours. */
export function make(at: Place, file: string, text: string): boolean {
  const all = changes(at);
  const old = all.find((c) => c.file === file);
  if (existsSync(file) && hash(readFileSync(file, "utf8")) !== old?.hash) return false;
  changeable(file);
  note(at, [...all.filter((c) => c.file !== file), { file, hash: hash(text), made: true }]);
  put(file, text);
  return true;
}

/** Takes everything back, the last change first, and says what it did. */
export function undo(at: Place): string[] {
  const said: string[] = [];
  const left: Change[] = [];
  for (const change of changes(at).reverse()) {
    try {
      const text = existsSync(change.file) ? readFileSync(change.file, "utf8") : undefined;
      if (text === undefined) said.push(isLink(change.file) ? `${change.file} is a link that leads to nothing now, so it stays.` : `${change.file} is gone already.`);
      else if ("made" in change) {
        if (isLink(change.file)) {
          said.push(`${change.file} stays: somebody has made it a link since.`);
          continue;
        }
        if (hash(text) !== change.hash) {
          said.push(`${change.file} stays: somebody has changed it since.`);
          continue;
        }
        rmSync(changeable(change.file));
        // The folder with our name was ours as well, unless somebody has put something into it.
        if (basename(dirname(change.file)) === "paperhands") {
          try {
            rmdirSync(dirname(change.file));
          } catch {}
        }
        said.push(`${change.file} removed.`);
      } else if (hash(text) === change.hash) {
        put(change.file, readFileSync(change.backup, "utf8"), undefined, text);
        said.push(`${change.file} is as it was before.`);
      } else {
        // Others have changed the file since. Only our own words go.
        const server = servers(text, change, true).find((s) => s.name === change.server);
        if (server && wrapped(server.command)) {
          const same = JSON.stringify(server.command) === JSON.stringify(change.after);
          put(change.file, edit(text, change, change.server, same ? change.before : bare(server.command, change.before)), undefined, text);
          said.push(`${change.file}: ${change.server} starts without paperhands. What others changed there stays.`);
        } else said.push(`${change.file}: ${change.server} does not start with paperhands any more, so it stays.`);
      }
    } catch (error) {
      left.unshift(change);
      said.push(`${change.file} could not be changed back: ${(error as Error).message}. The copy from before: ${"backup" in change ? change.backup : "none"}`);
    }
  }
  note(at, left);
  if (!left.length) rmSync(join(folder(at), "backup"), { recursive: true, force: true });
  return said;
}
