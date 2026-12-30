# paperhands

**Your AI agent uses the apps on your computer. Paper hands show you what it does.**

![Three agents plan a trip on one Mac, each with a paper hand](docs/trip.gif)

| | Your agent can use it | You see paper hands |
|---|---|---|
| **Browser** | yes | yes |
| **Mac apps** | [yes](mac) | yes |
| **Windows apps** | [yes](windows) | not yet |
| **Android phone** | [yes](android) | no |

## Give your agent hands

For the apps of a Mac or a Windows PC, paste this to your agent:

```
Set up hands for me from https://github.com/safzanpirani/paperhands/tree/main/computer, so that you can use the apps of this computer. Follow "Set it up" in its README.
```

It works with Claude Code, Codex, Cursor and any other agent that takes an MCP server. On a Mac, you just keep working in front.

## See the paper hands

Look at one first:

```sh
npx paperhands demo
```

**In Mac apps:** switch them on, and every agent that uses your apps through hands gets one, with its name on the sleeve. It lies behind whatever you put in front. `off` ends it.

```sh
npx paperhands@latest on
```

**In the browser:** paste this to your agent:

```
Set up paperhands for me, so that I see a paper hand on my screen wherever you press something in the browser: run npx -y paperhands setup (in PowerShell npx.cmd -y paperhands setup) and follow what it prints.
```

## Paper hands in the browser, in detail

`setup` looks at the computer and prints what fits there. With `--write` it saves a copy of your agent's settings and then changes them; `npx -y paperhands undo` takes that back. When something is wrong, `npx -y paperhands doctor` finds it and [GUIDE.md](GUIDE.md) explains it. Codex runs commands in a sandbox: allow these to run outside it.

Tried with Claude Code, Codex and omp, which had never heard of it, on a fresh Ubuntu.

It needs Node 22.12 or later; 20.19 and later ones of Node 20 work too, with warnings from npm that you may ignore (yarn 1 refuses). The first start fetches Electron, about 120 MB (160 MB on Windows); `npx paperhands fetch` does it beforehand. macOS asks for no permission.

On Windows it was tried on a real Windows Server 2025 without a graphics card. Where PowerShell blocks scripts, write `npx.cmd` instead of `npx`. Smart App Control in Windows 11 may block Electron, because its `electron.exe` is not signed; the hand can then be drawn [inside the page](GUIDE.md).

- The hand only draws. Clicks go through it; it never types or takes the focus.
- The agent works in a Chrome of its own, with a profile of its own and none of your logins; browsers that belong to an agent, such as Claude in Chrome, have no hand. Its window opens in front once and then stays where you put it; `PAPERHANDS_BEHIND=1` leaves the front and your keyboard alone even then.
- The hand lies right above that window, and behind whatever you put in front of that. [Not on every Linux desktop.](#where-the-hand-lies)
- When that window is minimised or on another desktop there is no hand, and the agent does not wait for one.
- Every agent has a hand of its own colour. It rests a few seconds after the last act, then leaves.
- When the hand is missing or late, the agent works on without it.
- Use it on a computer that only you are signed in to. Like every Chrome that an agent controls through a port, this one can be reached by the other people signed in there; [GUIDE.md](GUIDE.md) says more.

## A hand for your own program

`npx paperhands app` runs only the hands. They listen on a local socket that only you can open: `$XDG_RUNTIME_DIR/paperhands.sock`, else `~/.paperhands/sock`, or where `PAPERHANDS_SOCKET` says. On Windows it is a pipe whose name is new each time, because another user of the computer could take a known one first. The first line of `~/.paperhands/pipe` has the name, the second the number of the program that listens; when that program has ended, do not use the name. One JSON object per line:

```json
{"agent": "my script"}
{"act": "press", "x": 640, "y": 380, "ms": 450, "hold": true, "window": {"title": "My page"}}
{"lift": true}
```

The answer to an act is one newline, sent when the hand has arrived. Press the button then, and send `lift` when the page has answered. Places are in screen points, as a page sees them in `screenX` and `screenY`. [src/protocol.ts](src/protocol.ts) has every word.

## How well it works

The same agent, Claude Sonnet 5.5, tried each of them against the best other tool I could find for that system on 29 and 30 December 2026:

| | Tasks done | Best other tool |
|---|---|---|
| machand, tasks in one Mac app, unnoticed by the person at the Mac | 24 of 25 | 24 of 25 ([Hush](https://github.com/OgnjenAdzic28/hush)) |
| machand, tasks across several Mac apps, unnoticed | 9 of 15 | 6 of 15 (Hush) |
| droidhand, tasks on an Android phone | 49 of 50 | 39 of 40 ([agent-device](https://github.com/callstack/agent-device) and [mobilerun](https://github.com/droidrun/mobilerun)) |

I repaired both on these tasks before that round, so other tasks may go worse. The pages of [machand](mac#compared-with-other-tools) and [droidhand](android#compared-with-other-tools) have every tool and how it was measured.

## What is in here

| Folder | |
|---|---|
| [computer](computer) | `hands`, the one tool your agent gets for Mac and Windows |
| [mac](mac) | `machand`, works in Mac apps in the background |
| [windows](windows) | `winhand`, works in Windows apps, on the PC or over SSH |
| [android](android) | `droidhand`, works on a phone through adb |
| [benchmark](benchmark) | the tasks, results and scripts behind the numbers above |
| [src](src), [web](web) | the paper hands |

## Where the hand lies

| | |
|---|---|
| macOS, Windows, Linux with X11, GNOME, KDE | right above its window, behind whatever covers that |
| Hyprland, Sway, labwc and other wlroots desktops | above everything |

Where a window over everything would only be a black box, the hand works inside the page instead: over Remote Desktop, in WSL, on X11 without a compositor, and for a browser that runs as administrator.

## Building

`bun install && bun run build`, then `node dist/cli.js demo`. The hand itself is drawn by [web/main.ts](web/main.ts) with three.js. [CONTRIBUTING.md](CONTRIBUTING.md) says how to test a change.
