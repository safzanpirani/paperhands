# Programs that name no controls, outside the benchmark

Chosen and written down on 2026-12-30 at 14:42 IST, before any of these windows was read or captured. None is known to winhand or to the `computer` tool by name.

| Task | Program | What the agent is told | How it is checked |
|---|---|---|---|
| ttd-options | OpenTTD (a game that draws all of its interface) | Set the currency to Euro in the game options, then quit the game from its main menu. | `openttd.cfg`: `currency = EUR`, process gone |
| ttd-world | OpenTTD | Start a new game on a map of 128 by 128 with the starting year 1990, then quit. | `openttd.cfg`, process gone: `map_x = 7`, `map_y = 7`, `starting_year = 1990` |
| jedit-replace | jEdit (Java Swing, no Java Access Bridge) | In the open file replace every "apples" by "pears" with Search > Find, and save. | the file: no "apples", the right number of "pears", the rest unchanged |
| jedit-option | jEdit | In Global Options set the number of recent files to 25, then quit jEdit. | jEdit's settings: `recentFiles=25`, process gone |
| gitgui-commit | Git GUI (Tk), if time is left | Stage the changed file and commit it with the message "Fix the opening hours". | `git log`: one new commit with that message and that file |

Every task runs in the background: another window is in front and has to stay there.

Changed after the first runs: jEdit and OpenTTD write their settings only when they end, so `jedit-option` and `ttd-world` now ask for that. Rows that failed only because of it are marked `void`.

Rows marked `void` count for nothing: either the program had not written its settings yet, or the tunnel lost the answer of the machine (about one in fourteen); the runner asks again since. Before that, every row that passed had been read in full.
