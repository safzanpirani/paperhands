# hands-benchmark

How well can an agent use a computer with one tool or another, and does the person at that computer notice it? This repository has the raw results behind the comparisons in the READMEs of [machand](https://github.com/safzanpirani/machand) (Mac), [winhand](https://github.com/safzanpirani/winhand) (Windows) and [droidhand](https://github.com/safzanpirani/droidhand) (Android). I wrote those three, so read the section on limits.

`python3 table.py` counts everything again from the files in `results/`.

## What was measured

The agent was always Claude Sonnet 5.5 through Claude Code, with one tool, no shell and no files, six minutes and 45 turns. The runs are from 29 and 30 December 2026.

**Mac and Windows.** Ten tasks of [Cua Driver Bench](https://github.com/trycua/cua/tree/main/libs/cua-driver-bench) v2, by the makers of cua-driver, five runs each. In eight of them the agent works behind the window in which a simulated person is typing. Such a run counts when the task is done, no other window came forward and no key went astray. The other two tasks need the real pointer and run in front.

| Mac | One app, 5 tasks | Several apps, 3 tasks | Pointing, 2 tasks |
|---|---|---|---|
| machand 0.7.0 | 24 of 25 | 9 of 15 | 10 of 10 |
| machand 0.4.0, before I had seen the tasks | 4 of 15 | | 0 of 6 |
| cua-driver 0.88.1 | 22 of 25 | 1 of 15 | 10 of 10 |
| Hush 0.10.0, started by its own runner | 24 of 25 | 5 of 10 | not run |
| Hush 0.10.0, with the apps already open | 3 of 25 | 6 of 15 | 0 of 10 |
| agent-desktop 1.4.1 | 7 of 25 | 0 of 15 | 6 of 10 |

| Windows | One app, 5 tasks | Several apps, 3 tasks | Pointing, 2 tasks |
|---|---|---|---|
| winhand, repaired (`68d9ca5`) | 25 of 25 | 9 of 15 | 10 of 10 |
| winhand 0.4.0, before the repairs | not run | 0 of 15 | not run |
| cua-driver 0.88.2 | 24 of 25 | 0 of 15 | 10 of 10 |
| agent-desktop 1.4.1 | 20 of 25 | 2 of 15 | 10 of 10 |
| Windows-MCP 0.9.1 | 0 of 25 | 0 of 15 | 10 of 10 |

Windows-MCP did all 25 tasks in one app, and the person noticed it every time. It is not made for work in the background.

**Android.** Ten tasks on an Android 14 phone in the cloud. Four come from [AndroidWorld](https://github.com/google-research/android_world). A program checks the state of the phone afterwards.

| Android | Tasks done | Median time |
|---|---|---|
| droidhand, after repairs (`984cb12`) | 49 of 50 | 32 s |
| droidhand, first round | 34 of 40 | 41 s |
| agent-device 0.22.21 | 39 of 40 | 48 s |
| mobilerun 2.0.0 | 39 of 40 | 76 s |
| mobile-mcp 1.0.24 | 38 of 40 | 53 s |

**Outside the benchmark.** Four tasks in Inkscape and Godot on the Mac and four in OpenTTD, jEdit and Git Gui on Windows. They were written before anybody saw how the tools read these programs. On first contact machand 0.7.0's text reading did three of the four, and the version before it one. The other tools have not been run on them.

## Limits

- I repaired my three tools with these tasks in front of me. Nobody did that for the others. The rows from before the repairs show where they started.
- machand and winhand were used through the `computer` tool of [fleet](https://github.com/safzanpirani/fleet), which sends several steps in one call.
- The Mac was one in use, a MacBook Pro with M1 Max and macOS 27.2. Cua's own numbers come from a virtual machine with another macOS, so the two cannot be compared. The Windows machine was a cloud machine with 1920x1080 and no graphics card.
- Five runs of a task are few. A difference of one or two says nothing.
- The harness looks for a changed window 20 times a second and can miss one that shows for a few milliseconds.
- A run that the harness or the connection broke has `void` and is not counted. It was run again.
- In `results/mac/all-tools.jsonl` machand says 0.5.0. That was a build on the way to 0.6.0.

## Files

`results/` has one JSON object per run. `full_pass` means done and unnoticed. The fields about which app came forward, the agent's last words and the times of day are left out, because the Mac and the accounts are mine.

`code/` has the scripts as they were used: tasks and checks of my own, how each tool was started, and how the apps of Cua's tasks are set up. They are written for my machines and need changes to run on yours. Cua's harness has a licence of its own (FSL). It is read from a checkout and is not part of this repository.

## Licence

MIT for what is here. The tasks of Cua Driver Bench and AndroidWorld belong to their authors.
