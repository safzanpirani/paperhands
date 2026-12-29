// Builds what runs inside a page.
import { join } from "node:path";

const here = import.meta.dir;

/** The hand of the pages: `glass.ts` reads it from the folder of the program. */
export async function glass(outdir: string) {
  await Bun.build({
    entrypoints: [`${here}/glass-page.ts`],
    outdir,
    target: "browser",
    format: "iife",
    minify: true,
    plugins: [
      {
        name: "the drawing",
        setup: (build) =>
{
          build.onResolve({ filter: /^the-drawing$/ }, () => ({ path: join(here, "../../web/main.ts") }));
          build.onResolve({ filter: /^three$/ }, () => ({ path: Bun.resolveSync("three", here) }));
        },
      },
    ],
  });
}
