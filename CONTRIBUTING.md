# Contributing

This is about the paper hands, in `src` and `web`. The tools that work in apps are in folders of their own, each with its own README and rules: [computer](computer), [mac](mac), [windows](windows) and [android](android). The checks of this repo do not cover them yet; run those of the folder.

1. You need [Bun](https://bun.sh) 1.4, Node 22 and a Chrome.
2. `bun install && bun run build`, then `node dist/cli.js demo` shows the hand.
3. `bun run check` and `bun run test` have to pass. The tests open a headless Chrome and need no screen.
4. `node rigs/smoke.mjs` packs the package, installs it in an empty folder and has the doctor press a button.
5. For the hand on a real screen, [rigs](rigs/README.md) has Linux desktops in Docker and a script for Windows.
6. `src/app` holds the window with the hands, `src/tap` the line between agent and Chrome, `src/setup` the commands around it, and `web` the drawing.
7. When you fix a fault, add a test that fails without the fix.
8. A new sentence for users belongs in [GUIDE.md](GUIDE.md), under the code that the doctor prints for it.
9. For a fault, open an issue with the output of `npx -y paperhands report`.
10. Ask in an issue before you write something large. Contributions are under the [MIT license](LICENSE).
