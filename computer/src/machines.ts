// Which computers the tool reaches: this one, and those the person named at the start.

import { hostname } from "node:os";
import { machand } from "./machand.ts";
import type { Connect, Machine } from "./service.ts";
import { winhand } from "./winhand.ts";

/** Names as they are written after `ssh`. */
export interface Hosts { mac?: string[]; windows?: string[] }

/** The computer this runs on, when it has a hand. */
export function thisMachine(platform = process.platform): Machine | undefined {
  const name = hostname().split(".")[0]!.toLowerCase();
  if (platform === "darwin") return { name, ...machand(), autoPicture: true };
  if (platform === "win32") return { name, ...winhand(), autoPicture: true };
  return undefined;
}

export function machines({ mac = [], windows = [] }: Hosts = {}, here = thisMachine()): Machine[] {
  // ssh would take a name with a dash in front for an option.
  const bad = [...mac, ...windows].find((name) => !/^[^-\s]\S*$/.test(name));
  if (bad !== undefined) throw new Error(`${JSON.stringify(bad)} is no name for ssh`);
  const all = [...(here ? [here] : []), ...mac.map((name) => ({ name, ...machand(name), autoPicture: true })), ...windows.map((name) => ({ name, ...winhand(name), autoPicture: true }))];
  const names = all.map((m) => m.name.toLowerCase()), twice = names.find((name, i) => names.indexOf(name) !== i);
  if (twice !== undefined) throw new Error(`two computers are named ${JSON.stringify(twice)}${here && twice === names[0] ? ", and one of them is this one" : ""}. Another name for ssh can be given in ~/.ssh/config`);
  return all;
}

export function connector(hosts: Hosts = {}, here = thisMachine()): Connect {
  const all = machines(hosts, here), others = all.filter((m) => m !== here).map((m) => m.name);
  const reach = others.length ? `Computers with this tool: ${[...(here ? [`${here.name} (this one; leave host out)`] : []), ...others].join(", ")}.` : "";
  return async (named) => {
    if (named === undefined) {
      if (here) return here;
      throw new Error(reach ? `Name the host. ${reach}` : "This computer is neither a Mac nor a Windows PC. To use one over SSH, start hands with --mac NAME or --windows NAME.");
    }
    const machine = all.find((m) => m.name.toLowerCase() === named.toLowerCase());
    if (!machine) throw new Error(`No host ${JSON.stringify(named)}. ${reach || (here ? "Only this computer has this tool: leave host out." : "Start hands with --mac NAME or --windows NAME to add one.")}`);
    return machine;
  };
}
