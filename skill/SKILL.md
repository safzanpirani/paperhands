---
name: paperhands
description: Your browser on this computer works with a paper hand that the person sees on the screen. Read this before you open or operate any browser or web page here, and when the person mentions paperhands or a hand on the screen.
---

# paperhands

A paper hand is drawn on the person's screen and reaches for each control before your press lands. It only draws. Your browser tool does the pressing, through paperhands on its way to Chrome.

## With your own browser tool

When `npx -y paperhands setup --write` has put `paperhands with` in front of it (Playwright MCP, chrome-devtools-mcp and others), use the tool as always. When you have several browser tools, `npx -y paperhands doctor` names the one with a hand (PH08). When yours has none, use the terminal.

## In a terminal

```sh
npx -y paperhands with agent-browser open https://example.com
npx -y paperhands with agent-browser snapshot -i         # lists the controls as @e1, @e2 …
npx -y paperhands with agent-browser fill @e2 "text"     # also: click @e1, check @e3, press Enter, scroll down 500
npx -y paperhands with agent-browser get text @e4
```

Take a new snapshot after the page has changed. The names @e1, @e2 belong to the last one.

For omp's own browser tool run `npx -y paperhands with` once, then open pages with `browser.open({ name, url, app: "http://127.0.0.1:9333" })`. Any other script or tool that takes the address of a browser (Chrome DevTools Protocol) works the same way.

## What gives a hand its work

- Press with real input: click, fill, type, check, press, hover, drag, scroll. A click from a script inside the page (`eval`, `element.click()`) mostly moves nothing on the screen.
- Do not start a browser of your own and do not add `--headless`. Claude in Chrome, the Playwright plugin of Claude Code, the browser agent of Gemini CLI, `/browser` of Antigravity, the browsers inside Cursor and VS Code and the one of the Codex app have no hand either. The person would see nothing.
- This is a second Chrome beside the person's own, and you cannot see theirs. Ask for the address of a page that they mean. The window opens in front once; when they do not see the hand, tell them to look for it behind their windows.
- It has its own profile, without their logins. When a page needs one, ask them to sign in in that second Chrome.
- Each press takes about half a second longer, because it waits for the hand. `PAPERHANDS_FAST=1` makes it shorter.
- Leave Chrome open when you are done, so that the person can look at the result.

## When something is wrong

`npx -y paperhands doctor` tests every part and prints the fix. `npx -y paperhands guide` lists what people have seen go wrong, `guide PH07` explains a code. If neither helps, `npx -y paperhands report` writes a file and prints a link for an issue; the person decides whether to post it. `npx -y paperhands undo` takes back the changes to your settings.
