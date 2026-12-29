// `paperhands setup`: looks at this computer and tells the agent that asks what to do here, in at most a screen.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { nameOf, profile } from "../browsers.ts";
import { type Agent, agents, caller, KNOWN, type Place, type Server, type Settings, tool } from "./agents.ts";
import { changes, folder, make, ServerChanged, undo, wrap, wrapped, write } from "./config.ts";
import { chrome, type Machine, machine } from "./look.ts";
import { local, me as call, pack, version } from "./me.ts";
import { address, ports, stop } from "./with.ts";

const ME = call();
const BROWSE = `${ME} with agent-browser`;

interface Found {
  agent: Agent;
  settings: Settings;
  server: Server;
  tool: string;
  done: boolean;
}

export interface Plan {
  machine: Machine;
  /** the agent that asks, when it can be told */
  me?: Agent;
  others: Agent[];
  /** the browser tools in the settings of the agents this is about */
  tools: Found[];
}

/** `who` is an agent's id; without it the one that runs us, or all of them when nobody can be told. */
export function plan(at: Place, who = caller(at.env), all = false): Plan {
  const here = agents(at, who);
  const me = here.find((a) => a.id === who);
  const about = all || !me ? here : [me];
  const tools = about.flatMap((agent) =>
    agent.settings.flatMap((settings) =>
      settings.servers.flatMap((server): Found[] => {
        const name = tool(server.command);
        return name ? [{ agent, settings, server, tool: name, done: wrapped(server.command) }] : [];
      }),
    ),
  );
  return { machine: machine(at), me, others: here.filter((a) => !about.includes(a)), tools };
}

const short = (file: string, at: Place) => (file.startsWith(at.home) ? file.replace(at.home, "~") : file);

/** What the agent reads. `written` when the settings have just been changed. */
export function words(p: Plan, at: Place, written = false): string {
  const { machine: m, me, tools } = p;
  const said = [
    `paperhands ${version()}: a paper hand on the screen reaches for every control that you press in the browser.`,
    `Here: ${m.system}${m.desktop === m.system ? "" : `, ${m.desktop ?? "no desktop"}`}, Node ${m.node}, ${m.chrome ? nameOf(m.chrome) : "no Chrome"}.${me ? ` You are ${me.name}.` : ""}`,
    "",
  ];
  if (!m.desktop) return [...said, "This terminal has no screen, so nobody could see a hand. Run this in a terminal on the desktop, not over ssh or in a container.", "When you have to stay here, only the browser can run in front of the person; the guide says how.", `More: ${ME} guide PH03`].join("\n");
  const wsl = m.system.includes("(WSL)");
  if (!m.chrome && wsl) return [...said, "The Chrome of Windows cannot be used from here. Install one in this Linux, then run this again:", "   wget https://dl.google.com/linux/direct/google-chrome-stable_current_amd64.deb && sudo apt install ./google-chrome-stable_current_amd64.deb", `More: ${ME} guide PH02`].join("\n");
  if (!m.chrome) return [...said, "Install Google Chrome (https://www.google.com/chrome/), Chromium or Edge, then run this again.", `More: ${ME} guide PH02`].join("\n");
  let n = 0;
  const open = tools.filter((t) => !fresh(t));
  const to = me ? ` --agent ${me.id}` : "";
  if (!written) {
    said.push(`${++n}. ${ME} setup --write${to}`);
    for (const t of open) said.push(`   puts "${ME} with" in front of "${t.server.name}" (${t.tool}) in ${short(t.settings.file, at)}`);
    said.push(`   ${(me ? [me] : agents(at)).some((a) => a.skills) ? "adds a skill for later sessions" : "keeps a copy"}. ${ME} undo takes everything back.`);
    if (!me && new Set(open.map((t) => t.agent.id)).size > 1) said.push(`   This is for every agent that is named here. For one alone add, for example, --agent ${open[0]!.agent.id}`);
  }
  said.push(`${++n}. ${ME} doctor`, `   ${wsl ? "" : `fetches Electron the first time (${at.platform === "win32" ? 160 : 120} MB), `}presses a button on a page of its own and says whether the hand was there.`);
  // What could not be written is said above; a new start changes nothing for it.
  const soon = written ? tools.filter((t) => t.done) : tools;
  if (soon.length) {
    said.push(`${++n}. Ask the person to start the agent again: only then does ${[...new Set(soon.map((t) => `"${t.server.name}"`))].join(" and ")} work with a hand.`);
    for (const again of new Set(soon.map((t) => t.agent.again))) said.push(`   ${again}`);
  }
  if (me?.id === "codex") said.push(`${++n}. When a command cannot reach the network or write its files, your sandbox has stopped it: ask the person to let these commands run outside.`);
  if (me?.own === "claude-in-chrome") said.push(`${++n}. Claude in Chrome works through an extension, without a hand. Leave it aside while the person wants to see hands; the person can switch it off with /chrome.`);
  // Git Bash takes /c for a folder and //c for /c.
  if (me?.own === "playwright-plugin") said.push(`${++n}. The Playwright plugin opens a browser without a hand. Replace it:`, `   claude plugin disable playwright && claude mcp add playwright -- ${at.platform === "win32" ? `cmd ${at.env.MSYSTEM ? "//c" : "/c"} ${ME.replace(".cmd", "")}` : ME} with playwright-mcp`);
  if (me?.aside) said.push(`${++n}. ${me.aside}`);
  said.push("", tools.length ? "Without a restart, these commands already work with a hand:" : "Then use the browser with these commands:");
  said.push(`   ${BROWSE} open https://example.com`, `   ${BROWSE} snapshot -i      lists the controls as @e1, @e2 …`, `   ${BROWSE} click @e1        also: fill @e2 "text", check @e3, press Enter, scroll down 500`);
  if (me?.id === "omp") said.push(`   Your own browser tool works too: run ${ME} with, then browser.open({ name, url, app: "${address(at.env)}" })`);
  else said.push(`   For a tool or script that takes the address of a browser (CDP): run ${ME} with, then connect to ${address(at.env)}`, `   Playwright in a script of your own: connect_over_cdp("${address(at.env)}") in the place of launch(), in JavaScript connectOverCDP`);
  said.push("Any other browser, a headless one too, has no hand. This Chrome has a profile of its own, without the person's logins.");
  for (const line of me?.broken ?? []) said.push(`Could not read ${short(line, at)}`);
  if (p.others.length) said.push(`Also here: ${p.others.map((a) => a.name).join(", ")}. ${ME} setup --write --all changes every agent.`);
  return said.join("\n");
}

/** Whether a server goes through paperhands, and through this version. */
const fresh = (t: Found) => t.done && t.server.command.includes(pack());

/** Changes the settings and says what it changed. */
function change(p: Plan, at: Place, all: boolean): string[] {
  const said: string[] = [];
  for (const t of p.tools) {
    if (fresh(t)) said.push(`${short(t.settings.file, at)}: "${t.server.name}" goes through paperhands already.`);
    else
      try {
        const { after } = write(at, t.settings, t.server) as { after: string[] };
        said.push(`${short(t.settings.file, at)}: "${t.server.name}" now starts with: ${after.join(" ")}${after.includes("--headless") ? " (paperhands leaves --headless out, so that there is a window)" : ""}`);
      } catch (error) {
        if (error instanceof ServerChanged) {
          said.push(error.message);
          continue;
        }
        const where = short(t.settings.known ?? t.settings.file, at);
        said.push(`${short((error as Error).message, at)}, so it stays as it is. By hand, in ${where} or in what makes this file: let "${t.server.name}" start with: ${wrap(t.server.command, at.platform).join(" ")}`);
      }
  }
  const source = new URL("../../skill/SKILL.md", import.meta.url);
  const skill = local(readFileSync(source, "utf8"));
  const about = all || !p.me ? agents(at, p.me?.id) : [p.me];
  for (const folder of new Set(about.flatMap((a) => a.skills ?? []))) {
    const file = join(folder, "paperhands", "SKILL.md");
    try {
      said.push(make(at, file, skill) ? `${short(file, at)}: tells later sessions how to use the hands.` : `${short(file, at)} is there already and stays as it is.`);
    } catch (error) {
      said.push(`${short((error as Error).message, at)}, so there is no skill for later sessions. By hand: copy ${fileURLToPath(source)} to ${short(file, at)}`);
    }
  }
  return said;
}

export async function setup(args: string[], at: Place): Promise<number> {
  const who = args.includes("--agent") ? args[args.indexOf("--agent") + 1] : undefined;
  if (args.includes("--agent") && !KNOWN.some((a) => a.id === who)) {
    console.error(`--agent takes one of: ${KNOWN.map((a) => a.id).join(", ")}`);
    return 2;
  }
  const all = args.includes("--all");
  const p = plan(at, who, all);
  const done = args.includes("--write") ? change(p, at, all) : [];
  if (args.includes("--json")) {
    console.log(JSON.stringify({ ...p, me: p.me?.id, others: p.others.map((a) => a.id), tools: p.tools.map(({ agent, settings, ...t }) => ({ agent: agent.id, file: settings.file, ...t })), address: address(at.env), changed: done }, null, 2));
    return 0;
  }
  const written = args.includes("--write");
  console.log(written ? [...done, "", words(plan(at, who, all), at, true)].join("\n") : words(p, at));
  return p.machine.desktop && p.machine.chrome ? 0 : 1;
}

export async function takeBack(at: Place): Promise<number> {
  if (!changes(at).length) console.log("paperhands has changed no settings here.");
  for (const line of undo(at)) console.log(short(line, at));
  // One of them for each port that has been used, also with a PAPERHANDS_PORT that stands only in the settings.
  const ends = [];
  for (const env of ports(at)) ends.push(await stop({ ...at, env }));
  if (ends.includes("ended")) console.log("Paperhands has stopped, and so has the Chrome that it opened. One that was open before stays.");
  if (ends.includes("stays")) console.log("A Chrome of paperhands was started by somebody else, perhaps in a terminal, and stays open.");
  const own = profile(chrome(at), at.env, at.home);
  console.log(`What is left: ${short(folder(at), at)}, with the profile of that Chrome${own.startsWith(folder(at)) ? "" : ` in ${short(own, at)}`}. Delete it when you do not need it any more.`);
  return 0;
}
