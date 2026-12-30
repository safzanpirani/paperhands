# When something is wrong

`npx -y paperhands doctor` tests every part and names the first one that fails with a code. `npx -y paperhands guide PH04` prints the sections for a code from this file, without a network.

One switch helps with every trouble around windows. With `PAPERHANDS_IN_PAGE=1` the hand is drawn inside the web page and not over the screen. Set it where the agent starts, then start the agent again.

How to set a switch, here `PAPERHANDS_IN_PAGE`:

- macOS, Linux: `export PAPERHANDS_IN_PAGE=1`
- PowerShell: `$env:PAPERHANDS_IN_PAGE = "1"`, in the command prompt `set PAPERHANDS_IN_PAGE=1`
- In the settings of the agent, for its browser tool alone, beside `command`: `"env": { "PAPERHANDS_IN_PAGE": "1" }`; for Codex `env = { PAPERHANDS_IN_PAGE = "1" }`; for OpenCode `"environment": { "PAPERHANDS_IN_PAGE": "1" }`

A Chrome of paperhands that is open keeps the switches it was started with. `npx -y paperhands undo` closes it and takes back the settings too, so run `setup --write` once more afterwards.

## No hand appears (PH04, PH06, PH07, PH09)

- **The window is covered.** The hand lies on the agent's own Chrome window and is covered with it. See "Where is the agent's Chrome?".
- **Another browser.** Most often the agent works in a browser that paperhands does not know. See "The agent opened another browser".
- **An older paperhands is in the settings.** They name one version, so that nothing changes by itself. After an update run `npx -y paperhands setup --write` again and start the agent again. The doctor names the old version (PH05, PH08).
- **The first start.** The first time, paperhands fetches Electron (120 MB, on Windows 160) and reads it from the disk. On a busy computer that took more than 20 seconds. Run the doctor once before you begin. It waits.
- **A click by a script.** `element.click()` or `eval` in the page is no input, and paperhands understands only the simplest of them. The click, fill and check of a browser tool, or of Playwright, Puppeteer and Selenium in a script, are real input.
- **The hand was too late.** A press waits one or two seconds for its hand and then goes ahead without it. This happens when the processor is busy, and the work is not affected. When the agent has pressed a few times, the doctor counts these cases (PH09).
- **The hands do not start.** The reason is in the last lines of `~/.paperhands/log`. "The platform failed to initialize" means that `DISPLAY` names a screen that is not there.
- **A part of the package is missing.** npm leaves out `@koromix/koffi-…` when it is told to omit optional packages. Without it no program can find windows, so the hand is drawn inside the page. Install once more without `omit=optional`.
- **Electron could not be fetched.** The computer needs a connection to github.com and half a gigabyte of free space. Behind a company proxy set `HTTPS_PROXY`, and `NODE_EXTRA_CA_CERTS` to the company's certificate file when the proxy has one of its own, then run the doctor again.

Check: `npx -y paperhands doctor` says `ok  PH07 Hand at the button`.

## The agent opened another browser (PH08)

- **The settings are new, the agent is not.** An agent reads its settings when it starts. After `setup --write` end the session and start it again. Until then use `npx -y paperhands with agent-browser …` in the terminal.
- **The agent has a second browser tool.** An agent with a browser of its own may prefer it over the one in its settings. In omp, run `npx -y paperhands with` and open pages with `browser.open({ name, url, app: "http://127.0.0.1:9333" })`. Claude in Chrome, the browser agent of Gemini CLI, `/browser` of Antigravity, the browsers inside Cursor and VS Code and the one of the Codex app never have a hand. The skill that `setup --write` installs tells the agent so; in Cursor, Settings, Tools & MCP, Browser Automation, Off makes sure of it.
- **The tool is set to another browser.** `paperhands with` leaves out `--headless`, `--browser`, `--isolated` and the like. When you start a tool without it, leave them out yourself.

Check: the doctor's line PH08 names your browser tool and says that it goes through paperhands. When the settings have no browser tool, it says so.

## "Connection refused" or "CDP connection failed" (PH05)

- **Nothing listens on 9333.** A tool that connects by itself does not start paperhands, for example after a restart of the computer. Put `npx -y paperhands with` in front of the tool, or run it alone before. Both start Chrome and wait for it.
- **WSL.** There 127.0.0.1 is the Linux and not Windows. Run paperhands on the side where the agent runs.
- **Another program has the port.** Choose a free one with `PAPERHANDS_PORT=9444`, for the agent as well as for the terminal. Every command reads it; `--port` of `paperhands chrome` wins over it.

Check: `npx -y paperhands with` prints the address and ends.

## The browser did not start (PH06)

Chrome gets a minute. On a computer with many other jobs even that can be short, and the second try finds it open. Run the doctor again. If it fails twice, close the windows of this Chrome and look into `~/.paperhands/chrome.log`: when its last line names a command, run that in a terminal, and Chrome says there what is wrong.

## The hand is beside the button (PH07)

A Chrome that somebody else has started under Wayland does not know where on the screen it is, so the hand is off by the place of its window (seen on GNOME, KDE, sway and labwc). Let paperhands start Chrome, or start yours with `--ozone-platform=x11`.

Check: the doctor's line PH07 says how many points the hand was from the middle of a button.

## The screen turns black on Linux (PH04)

X11 without a compositor cannot show see-through windows. Paperhands sees this and draws the hand inside the page. For a hand over the screen start a compositor such as `picom`. Desktops like GNOME and KDE have one.

Check: the doctor's line PH04 says which of the two it is.

## Every press takes longer

A press waits until the hand is there, at most one or two seconds. Measured with agent-browser on one computer: 0.5 seconds with a hand, 0.3 with `PAPERHANDS_FAST=1`, 0.07 without a hand. Set it before paperhands starts its Chrome.

## A script of my own has no hand

`paperhands with python script.py` does not change a script that starts its own browser. Run `npx -y paperhands with` once and let the script connect: `p.chromium.connect_over_cdp("http://127.0.0.1:9333")` in the place of `p.chromium.launch()`, in JavaScript `chromium.connectOverCDP(…)`, with Puppeteer `connect({ browserURL: "http://127.0.0.1:9333" })`.

## Two agents at the same time

They share this Chrome, its profile and its logins, and each has a hand of its own colour. agent-browser, Playwright MCP and chrome-devtools-mcp all begin in the tab that is there, though, so two agents disturb each other in it. Give the second agent a Chrome of its own: `PAPERHANDS_PORT` with a free port such as 9444, and `PAPERHANDS_PROFILE` with the full path of a new folder, both in the settings of its browser tool, or in the terminal it uses. A switch such as `PAPERHANDS_IN_PAGE` counts for the Chrome and not for one agent.

## Where is the agent's Chrome?

The agent works in a Chrome window of its own, beside your own. When this computer has no Chrome, it is Edge, Brave or Chromium. It opens in front of your windows once. After that it stays where you put it while the agent works: a new tab, an older tab and a press change only what this window shows. Look for a second Chrome in the Dock or the taskbar when other windows cover it.

With `PAPERHANDS_BEHIND=1`, set where the agent starts, it never takes the keyboard. On macOS it opens behind your windows; on Windows and Linux it can lie above them at first.

It can still come up when a page opens a tab of its own, for example through a link, because nothing keeps Chrome from that. On a Mac paperhands then puts your program in front again, after about a tenth of a second. On X11 the window comes up and stays, and under a bare window manager (openbox, i3) it may do so at a press as well.

## Who can use this Chrome?

Every program on this computer can reach its port, with Docker Desktop also one in a container, as with the debugging port of any Chrome. Other computers cannot, unless you carry the port there yourself. That includes programs of other people who are signed in on it, so do not run it on a computer that you share with somebody you do not trust. Use this Chrome for agents only, and your own for everyday things. `npx -y paperhands undo` closes it, and takes the skill and the settings away too. One that you have started yourself with `paperhands chrome` stays open; end it in its terminal.

## This terminal has no screen (PH03)

The agent runs over ssh, in a container or as a service. Start it in a terminal on the desktop that the person sees. When it has to stay where it is, let only the browser run in front of the person:

- **On another computer, over ssh.** On the computer with the screen run `npx -y paperhands with`, then `ssh -R 9333:127.0.0.1:9333 SERVER` and leave that open. The browser tool on the server connects to `http://127.0.0.1:9333` by itself, without `paperhands with` in front of it, for example `npx @playwright/mcp@latest --cdp-endpoint http://127.0.0.1:9333`.
- **In a container on this computer.** Outside of it run `npx -y paperhands chrome --listen docker` and connect the tool to the address "From a container" that it prints. 9333 itself refuses the name `host.docker.internal`.

Check: `npx -y paperhands setup` names the desktop in its second line.

## npm is stopped with EPERM, or cannot reach the network (PH04, PH06)

The agent runs its commands in a sandbox. Codex does so unless it is told otherwise. Paperhands needs the network for its first start and has to reach Chrome every time, so all its commands must run outside the sandbox. Ask the person to allow them.

## Node is too old (PH01)

Ubuntu 24.04 brings Node 18 with `apt`. Paperhands needs 22.12 or later, or 20.19 or later of Node 20. Get the current version from https://nodejs.org or with a version manager such as nvm or fnm. Then start the agent again from a new terminal: it still knows the old Node.

Check: `node --version`

## PowerShell: "npx.ps1 cannot be loaded because running scripts is disabled"

Windows says this in its own language. Windows 11 allows no scripts in PowerShell at first, and `npx` is one there. Write `npx.cmd` instead of `npx`, or use the command prompt (cmd). Agents type their commands into PowerShell too; their settings need no change.

## Windows blocks electron.exe (PH04)

Smart App Control in Windows 11 may refuse to start the program that draws the hands, because its `electron.exe` is not signed. Windows then speaks of an "Application Control policy". It knows no exception for a single program. Set `PAPERHANDS_IN_PAGE=1`, and the hand is drawn inside the page without that program. We have read of this and not seen it ourselves.

## It works in the terminal, but not in my editor

An editor that was not started from a terminal may not find `npx`, for example when Node comes from nvm. The full path to `npx` is not enough, because `npx` itself looks for `node`. On Windows leave the command as it is and give the tool a PATH that begins with the folder that `where.exe node` prints: `"env": { "PATH": "C:\\path\\to\\node;C:\\Windows\\System32;C:\\Windows" }`. On macOS and Linux name both in the settings, with the paths that `which node` and `which npx` print:

```json
"playwright": { "command": "/path/to/node", "args": ["/path/to/npx", "-y", "paperhands", "with", "playwright-mcp"], "env": { "PATH": "/path/to:/usr/bin:/bin" } }
```

## No Chrome was found (PH02)

Paperhands looks for Chrome, Chromium, Edge and Brave in their usual places. For another place set `PAPERHANDS_BROWSER` to the program.

In WSL it must be a Chrome that is installed in the Linux there. The one of Windows cannot be used from it. The hand is drawn inside the page then.

## The settings could not be changed

`setup` writes only into files that it can read without a mistake and names the others. Repair the JSON or TOML first, or put the words in front of your browser tool by hand:

```json
"playwright": { "command": "npx", "args": ["-y", "paperhands", "with", "npx", "@playwright/mcp@latest"] }
```

On Windows most agents start `npx` only through `cmd`:

```json
"playwright": { "command": "cmd", "args": ["/c", "npx", "-y", "paperhands", "with", "npx", "@playwright/mcp@latest"] }
```

A file that is read-only or belongs to somebody else is not touched either, for example one that home-manager makes. `setup` prints the command that belongs into its source. Links to a folder of dotfiles stay links: the file behind them is changed.

`npx -y paperhands undo` brings back the files as they were. What you or your agent have changed in them since stays.

## Remove everything

1. `npx -y paperhands undo` first: it needs the notes in `~/.paperhands` to give the settings back.
2. Delete `~/.paperhands`. The profile of the agents' Chrome goes with it, with every login in it. With Chromium from the snap store the profile lies in `~/snap/chromium/common/chrome`, with `PAPERHANDS_PROFILE` in the folder that you named: delete that too.
3. The archive that Electron was unpacked from lies in `~/.cache/electron`, on macOS in `~/Library/Caches/electron`, on Windows in `%LOCALAPPDATA%\electron\Cache`. Other programs use that folder too.
4. `npm cache clean --force` empties npm's own store, for all packages.

## Nothing here helps

`npx -y paperhands report` writes `~/.paperhands/report.md` with the doctor's result and the last lines of the logs, without names, folders, addresses and texts of pages. It prints a link that opens a filled-in issue on GitHub. Nothing is sent until you post it.

## Hands in Mac apps

`npx paperhands@latest on` starts the hands in the background, `off` ends them. An agent in the browser of `npx paperhands chrome` starts them again at its next press, but only for the browser. After a restart of the Mac say `on` again. While they run, [machand](mac) 0.3 or later tells them about each press just before it happens and waits for the hand: half a second at most for a press, four seconds for a request with many of them. It never tells them what is typed.

- **No hand?** The agent has to use the apps through machand, as [hands](computer) does. Agents with a tool of their own for the screen are not seen.
- **Too quick to follow:** `npx paperhands off`, then `PAPERHANDS_PACE=slow npx paperhands on`.
- **"another program already shows what agents do in Mac apps"**, says `on`: only one can listen at a time. End the other one and say `on` again.
