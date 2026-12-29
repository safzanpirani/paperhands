// `paperhands guide`: the sections of GUIDE.md, without a network.
import { readFileSync } from "node:fs";
import { local, me } from "./me.ts";

/** The sections, each with the codes that stand in its heading: "## No hand appears (PH04, PH05)". */
export function sections(text: string): { title: string; codes: string[]; text: string }[] {
  return text
    .split(/^(?=## )/m)
    .slice(1)
    .map((part) => {
      const title = part.slice(3, part.indexOf("\n")).trim();
      return { title, codes: title.match(/PH\d\d/g) ?? [], text: part.trim() };
    });
}

export function guide(args: string[]): number {
  const all = sections(local(readFileSync(new URL("../../GUIDE.md", import.meta.url), "utf8")));
  const wanted = args.join(" ").toLowerCase();
  if (!wanted) {
    console.log([`What do you see? ${me()} guide CODE, or a word of the line:`, "", ...all.map((s) => `  ${s.title}`)].join("\n"));
    return 0;
  }
  const code = wanted.toUpperCase();
  const found = all.filter((s) => s.codes.includes(code));
  const hits = found.length ? found : all.filter((s) => s.title.toLowerCase().includes(wanted));
  const last = hits.length ? hits : all.filter((s) => s.text.toLowerCase().includes(wanted));
  if (!last.length) {
    console.error(`The guide has nothing about "${args.join(" ")}". All its sections: ${me()} guide`);
    return 1;
  }
  console.log(last.map((s) => s.text).join("\n\n"));
  return 0;
}
