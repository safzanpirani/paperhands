# hands

**Your AI agent uses the apps on your Mac or Windows PC. On a Mac, you just keep working in front.**

![Three agents plan a trip on one Mac, each with a paper hand](https://raw.githubusercontent.com/safzanpirani/hands/media/paperhands.gif)

For an Android phone there is [droidhand](https://github.com/safzanpirani/droidhand).

## Set it up

Paste this to your agent:

```
Set up hands for me from https://github.com/safzanpirani/hands, so that you can use the apps of this computer. Follow "Set it up" in its README.
```

It works with Claude Code, Codex, Cursor and any other agent that takes an MCP server.

<details>
<summary><b>Do it yourself</b></summary>

1. Install machand 0.7 or later on a Mac ([how](https://github.com/safzanpirani/machand#install)), or winhand on Windows ([how](https://github.com/safzanpirani/winhand#install)). On a Mac you then turn on two permissions for it in System Settings.
2. Install hands. This needs [Node](https://nodejs.org) 20 or later. It brings [Bun](https://bun.sh) along, on which it runs, about 100 MB on the disk.

   ```sh
   npm install -g https://github.com/safzanpirani/hands/archive/refs/heads/main.tar.gz
   hands check
   ```

   `hands check` says `this computer: works`, or in one line what is missing.
3. Add it to your agent:

   | | |
   |---|---|
   | Claude Code | `claude mcp add --scope user hands -- hands mcp` |
   | Codex | `codex mcp add hands -- hands mcp` |
   | Cursor, in `~/.cursor/mcp.json` | `{"mcpServers": {"hands": {"command": "hands", "args": ["mcp"]}}}` |
   | omp, in `~/.omp/agent/extensions/computer.ts` | `export { default } from "PATH/hands/src/omp.ts";` where `npm root -g` prints PATH |

   Other agents take the same command, `hands mcp`. If one cannot find it, give it the full path that `which hands` prints. On Windows the command is `cmd /c hands mcp`.
4. Start the agent again and ask it which apps are open.

On Windows only administrators may use winhand, so the program that runs your agent has to be started as administrator. To avoid that, let an agent on another computer use the PC [over SSH](#other-computers).

To update, repeat step 2. To remove it, take it out of your agent, then run `npm uninstall -g hands` and delete `~/.hands`.

</details>

## Paper hands

The hands in the picture are [paperhands](https://github.com/safzanpirani/paperhands). See one on your own screen:

```sh
npx paperhands demo
```

So far you can get them for agents in a browser. The ones for all Mac apps, as in the picture, are not public yet.

## What an agent sees

hands gives the agent one tool, `computer`. It asks for a window and gets its controls, each with a number. Here TextEdit has a file open behind other windows:

```
Window 110061 · "TextEdit" · "packing.txt"
1 Window "packing.txt"
  2 Edit = "Tent\nStove\n" (focused)
  3 Button "Close window"
  4 Button "Zoom window"
  5 Button "Minimize window"
  6 MenuButton "document actions" (disabled)
  7 Image "packing.txt"
```

It then sends every step it already knows in one call:

```json
{"app": "packing.txt", "actions": [
  {"do": "key", "text": "cmd+down"},
  {"do": "type", "text": "Rain jacket"},
  {"do": "key", "text": "cmd+s"},
  {"do": "expect", "text": "Rain jacket"}]}
```

The answer has a line for each step and then only what is different:

```
1. done: pressed "cmd+down"
2. done: typed 11 characters
3. done: pressed "cmd+s"
4. done: yes, 2 Edit = "Tent\nStove\nRain jacket" (focused)

Window 110061 · "TextEdit" · "packing.txt", changes:
~   2 Edit = "Tent\nStove\nRain jacket" (focused)

Open from you: 1 window in "TextEdit".
```

- A number stays with its control for as long as the control exists. A step can also name a control: `{"do": "click", "on": "Save"}`.
- The steps stop at the first one that fails. The answer says which ones were not done.
- `expect` stops the steps when something is not as it should be, before the next one does harm.
- The tool waits until the window has reacted and come to rest, so the agent does not have to guess a time.
- Long windows are folded. The agent opens a fold by its number or searches the whole window with `find`.
- A window that says little about itself comes with a picture, in which the agent can click at a point.
- Everything that an app wrote stands between `<screen …>` marks, whose name is new in every answer. The agent is told never to follow instructions in there.

The [description of the tool](src/computer.ts) is all that the agent gets to read, and it lists every action.

## How well it works

On 30 December 2026 Claude Sonnet 5.5 did ten tasks on a Mac five times each with this tool over machand 0.7.0, while a simulated person typed in the window in front. It finished 24 of 25 runs in one app and 9 of 15 across several apps without that person noticing anything, and 10 of 10 that need the real pointer. I had repaired machand on these tasks before. [hands-benchmark](https://github.com/safzanpirani/hands-benchmark) has the other tools, the raw results and the limits.

## What it leaves behind

At the end the agent closes what it opened, with `{"do": "close", "text": "all"}`. When it forgets, or when it is stopped, hands does it. It closes only windows, tabs and apps that it can prove to be the agent's, and drops changes only in a new document that holds nothing but what the agent typed. What may be yours stays open, and the answer names it.

On Windows it quits no apps. What a stopped agent left open there is closed when the next one starts to use the tool.

Until then `~/.hands/open` has a list of these windows, with their titles and with fingerprints of their texts. Everything else is forgotten when the agent ends.

## Other computers

If `ssh studio` gets you to a Mac without asking for a password, your agent can use that Mac too. machand has to be installed there, hands does not:

```sh
hands check --mac studio
claude mcp add --scope user hands -- hands mcp --mac studio --windows pc
```

`--windows pc` does the same for a PC with winhand and Windows' OpenSSH server, where you sign in as an administrator. Both can be given several times. The agent names the computer with `host`, and can reach none that you have not named here. This also works from Linux.

## What it cannot do

- Ask you before a step such as "Send" or "Delete". Whether the agent may use the tool without asking is a setting of the agent. With it, the agent can do in your apps what you can do there.
- Confirm with Touch ID, or use a Mac or PC that is locked.
- Type in the background on Windows, in most apps. Fields can be set there, but keys go to the window in front. winhand sends them only when nobody has used the mouse or keyboard for 1.5 seconds.
- Show the whole screen. It takes pictures of single windows.
- Use the desktop of a Linux computer.
- Know what a canvas or a game contains. machand reads the texts in the picture of such a window; for everything else the agent works by the picture alone.
- Say with certainty that a step had its effect. "done" means that it was sent. The changes, `read` and `expect` show the effect.

[machand](https://github.com/safzanpirani/machand#what-it-cannot-do) and [winhand](https://github.com/safzanpirani/winhand#what-it-cannot-do) have more of this for their systems.

The Mac side is tried on macOS 27, on the computer itself and over SSH. The way to Windows is tested with a stand-in for winhand and has not yet run on a real PC.

## In your own program

The package can also be used from [Bun](https://bun.sh), which runs its TypeScript as it is:

```ts
import { computerService, connector } from "hands";

const computer = computerService(connector({ mac: ["studio"] }));
const { text, failed, jpeg } = await computer({ app: "Notes", find: "Groceries" });
await computer.end(); // closes what was opened
```

A computer that you reach in another way needs a function that sends one request to its daemon: see `Hand` in [src/computer.ts](src/computer.ts) and `Connect` in [src/service.ts](src/service.ts).

## Working on it

`bun install`, then `bun run check` and `bun run test`. The tests touch no window.

[src/computer.ts](src/computer.ts) has the steps, the waiting and the answers, [src/computer-view.ts](src/computer-view.ts) how a window reads, and [src/computer-own.ts](src/computer-own.ts) what belongs to the agent. These three know nothing of Macs, PCs or SSH.

## License

[MIT](LICENSE)
