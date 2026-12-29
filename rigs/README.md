# Rigs

Desktops to try the hands on, without a monitor and without touching the one you work on. Windows: `windows.ps1`. A Mac: `node front-mac.mjs [browser.app]` finds out what takes the front, by Chrome itself and through paperhands; it opens windows for some minutes. Linux: everything else here; it needs docker and an x86-64 computer.

```sh
./app.sh ../paperhands-0.1.0.tgz                 # what `npm pack` made, for the desktops to use
./rig.sh gnome node probe/chrome.mjs             # paperhands chrome, with Playwright as the agent
./rig.sh kde node probe/hands.mjs                # the hands between two windows, through their socket
FILM=/rig/out/demo.mp4 ./rig.sh sway app/node_modules/.bin/paperhands demo --once
./clean.sh ../paperhands-0.1.0.tgz fedora:latest # a fresh system: what is missing?
```

`rig.sh DESKTOP COMMAND…` knows `x11` (openbox and picom), `gnome`, `kde`, `sway` and `labwc`. It builds one image of 6 GB the first time, starts the desktop, runs the command in it and ends everything; pictures, films and logs are in `out/`. Inside there are `shot FILE.png`, `press X Y [move|down|up]` (a press by the system, not by the browser) and `film FILE.mp4`. `RIG_SIZE=2560x1600 RIG_SCALE=2` makes a fine screen; put `env GDK_SCALE=2` before the command then, since nothing in here tells X11 programs about it. `BARE=1` leaves out X11's compositor. KDE wants a graphics device: `sudo modprobe vgem` makes one out of memory. Hyprland does not start without a real one.

`probe/` holds a see-through window of 40 lines and `can.mjs`, which finds out what such a window can do on a desktop; `probe/table.sh "x11 gnome kde sway labwc" "x11-x11 wayland-wayland"` does that for all of them.

## What came out, December 2026, Electron 45.8

| | hand through X11 or XWayland | a native Wayland window |
|---|---|---|
| X11 (openbox, with a compositor) | right above its window, behind what covers it | |
| GNOME 51 | the same | falls behind the next window that is clicked; the page does not know where it is |
| KDE 6.8 | the same | the same |
| sway 1.12, labwc 0.20 | above everything | the same |

Everywhere clicks go through the hand and the focus stays where it was. So the hands and the Chrome that `paperhands chrome` opens both speak X11, also under Wayland.

- **GNOME and KDE** put a window that no window manager looks after (`focusable: false` makes one) above all others. The hand is an ordinary window there and asks to lie below the window that covers its own: `_NET_RESTACK_WINDOW` with detail 1. GNOME takes "above that one" only for a window that lies lower.
- **sway and labwc** do not know `_NET_RESTACK_WINDOW`.
- **X11 without a compositor** shows a see-through window as a black box. The hands notice that and stay inside the page.
- **WLR layer shell** would be the native way for sway and KDE, but Chromium makes no such surfaces, and preloading another libwayland does not reach the one inside Electron.
- **Without a graphics card** Chromium refuses WebGL until it gets `--ignore-gpu-blocklist`; then Mesa draws 50 pictures a second.
- **`desktopCapturer`** asks the portal in every Wayland session, also with `--ozone-platform=x11`. The windows come from X11 itself.

## Who has the front, December 2026, Chrome 159

`front-mac.mjs` on macOS 27 with Chrome and Chrome for Testing, `front.mjs` in Xvfb with openbox and xfwm4. The person has gone back to a program of their own; then the agent does this:

| | Chrome by itself, macOS | through paperhands, macOS | through paperhands, X11 | through paperhands, Windows |
|---|---|---|---|---|
| a new tab, a new window, a separate context | takes the front | front stays | front stays | front stays (new tab) |
| `createTarget` with `focus: false` or `background: true` | front stays, the tab is hidden | front stays, the tab shows | front stays, the tab shows | not measured |
| `activateTarget`, `bringToFront` | takes the front | front stays, the tab shows | front stays, the tab shows | front stays, the tab shows |
| a press, a text, a new address | front stays | front stays | front stays | front stays |
| a page opens a tab: a link, `window.open` | takes the front | back after 0 to 170 ms | takes the front | front stays (link) |

- **How Chrome is started makes no lasting difference.** With `open -g --no-startup-window` it begins behind, but a tab that opens with the focus brings it up all the same.
- **A hidden tab takes presses and gives pictures**, so an agent could work there. The person would then see another page than the hand.
- **`chrome.tabs.update`** turns the tab and nothing else. Every Chromium has a page that may call it, its viewer for PDF files (`src/tap/tabs.ts`).
- **`lsappinfo setinfo … allowedtobecomefrontmost=false`** changes nothing.
- **Windows** (Server 2025, agent-browser through paperhands, Notepad on top and with the keyboard): once the person has put Notepad on top, it keeps both the place and the keyboard. Only the first opening is different, for Chrome's window then lies above Notepad. It took the keyboard in 6 of 11 openings when the person did nothing, and in none of 3 while they typed. With `PAPERHANDS_BEHIND=1` Notepad kept the keyboard in 6 of 6. A window that the person has closed comes again behind Notepad and leaves the keyboard alone. Edge 122 took the keyboard in 1 of 2 openings, with and without `PAPERHANDS_BEHIND=1`.
