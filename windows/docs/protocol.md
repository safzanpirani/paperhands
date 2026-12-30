# The protocol of machand, winhand and droidhand

One JSON request goes in, one JSON answer comes back. This page describes version 3 in full for [winhand](https://github.com/safzanpirani/winhand), whose `winhand-proto` crate defines it. [machand](https://github.com/safzanpirani/machand) uses that crate. [droidhand](https://github.com/safzanpirani/droidhand) speaks the same language with some words of its own.

## Requests

| Method | What it does | machand | winhand | droidhand |
|---|---|---|---|---|
| `windows` | lists the open windows | yes | yes | the open apps |
| `observe` | reads a window as text | yes | yes | the whole screen |
| `find` | finds controls by name or role | yes | yes | no |
| `act` | does one thing to one control | yes | yes | yes |
| `batch` | runs a list of steps | yes | yes | yes |
| `wait_change` | waits for a change, for rest, or for a text | yes | yes | for rest or a text |
| `capture` | takes a picture | windows only | windows, monitors, regions | the screen |
| `launch` | opens an app, a file or an address | as a step | as a step | as a step or by itself |
| `displays`, `status` | describe the screens and the daemon | yes | yes | no; `droidhand status` |
| `ping` | asks whether the daemon answers | yes | yes | yes |
| `menu` | runs a menu bar command by its path | yes | no | no |
| `permissions` | shows what macOS allows | yes | no | no |
| `tree` | prints every node, for finding faults | no | no | yes |

## Steps of a batch

`act`, `observe`, `find`, `wait`, `focus_window` and `launch` in machand and winhand. `act`, `observe`, `wait`, `launch`, `front`, `read` and `expect` in droidhand:

- `front` brings an app forward unless it is there already.
- `read` copies a control, some rows of a list or the clipboard into the answer. With `"as": "name"` a later step can use the value as `{name}`.
- `expect` checks that a text or a state is there, or gone.
- `wait` in droidhand can name several texts with `"any": ["Sent", "Try again"]`, and `matched` says which one came. `"new": true` in the condition counts only what was not there before the last step. The wait ends early with `settled` when the screen has come to rest without the text; `"full": true` on the step waits to the end.

## What droidhand takes beside the steps

These stand next to `"steps"`:

| Field | What it does |
|---|---|
| `"observe": true` | adds the screen after the last step, as `after` |
| `"never": ["Pay"]` | refuses to press anything with that name, whatever the steps say |
| `"app": "Clock"` | lists and presses only this app |
| `"keep_going": true` | goes on after a failed step |
| `"changes": true` | gives only the lines that are new since the last listing |
| `"private": true` | shows one-time codes and what notifications say, which are left out otherwise |
| `"nobody_is_there": true` | acts although the phone does not tell when somebody touches it |

A target can say `"within": "Tent"` to mean the row with that text, and `scroll` takes `"direction": "down"` or `"until": "Storage"`.

## Actions

| Action | machand | winhand | droidhand |
|---|---|---|---|
| `invoke`, `click`, `type_text`, `set_value`, `hotkey`, `scroll` | yes | yes | yes |
| `window_state` | yes | yes | `minimize` and `close` |
| `toggle`, `select`, `expand`, `collapse`, `scroll_into_view`, `set_range_value`, `paste_text`, `place`, `locate` | yes | yes | no; `invoke` and `set_value` cover switches, lists and sliders |
| `move` (the mouse) | refused | yes | no |
| `drag` | yes | yes | no |

## Where the three differ

- **Places.** machand counts in points, winhand in physical pixels, droidhand on a screen whose longer side is 1280.
- **The end of a batch.** For the last state add an `observe` step in machand and winhand, and `"observe": true` in droidhand. `final_observe_diff` works in winhand only.
- **The answer to a batch.** In machand and winhand `completed` is the number of steps that worked, `failed_step` counts from 0, and the `ok` of the whole answer stays true when a step fails. In droidhand `completed` is true or false, `failed_step` and `error.step` count from 1, and a failed step makes `ok` false, gives exit code 1 and adds the screen as `after`.
- **Text instead of JSON.** `droidhand call --text` prints the steps and the screen as plain text. In machand and winhand read `compact_text`.
- **`ping`.** droidhand answers with `holds_screen`, `locked`, `awake` and a sentence in `says`.
- **Did anything happen?** `retryable: true` in an error means that the step was not carried out. In winhand and droidhand some input may have gone out while the step was prepared, so look first. droidhand also says `sent` for each failed step and for the whole batch.
- **Mistakes in a request.** machand and winhand refuse a field they do not know, except in machand's own `menu` and `permissions`. droidhand ignores it.
- **Numbers of controls.** All three print `[token:number]`. In droidhand a control keeps its number while its name stays the same. In machand and winhand a number belongs to the reading that printed it and works for the last eight readings of a window.

## winhand in detail

`protocol_version` 3 (`version --json`, `ping`); client and daemon must match, older requests are not accepted. Requests reject unknown fields (ops, steps, targets, action kinds, selectors).
- **Window selector.** `observe`, `find`, `act`, `wait_change`, `capture` and `batch` take `"window": {"title": "Untitled", "process": "notepad.exe"}` instead of `hwnd` (title: case-insensitive substring; process: exact image name, `.exe` optional). `hwnd` wins when both are given. Several matches: the foreground one, else the topmost in z-order; the rest come back as `result.other_matches: [{"hwnd", "title"}]`.
- **Errors help.** `error.hint` is one actionable sentence and `error.candidates` (≤ 10) lists alternatives: visible windows (`"Title (proc.exe) hwnd=N"`) when a selector matches nothing, close element names when a locator matches nothing, `"re-observe the window"` on `stale_token`.
- **Elevation.** `ping`/`status`/`doctor --json` report `integrity_level` (`low|medium|high|system`). A target window whose process runs above the daemon's level fails with `uipi_blocked` instead of a silent one-node tree. `install-task` registers `RunLevel` `HighestAvailable` and starts `serve` under `conhost.exe --headless` (no console window); the worker is spawned with `CREATE_NO_WINDOW`.
- **Install and secrets.** Everything lives in `C:\ProgramData\winhand\` (exe, `daemon.token`, `task.xml`). `install-task` only accepts `--exe %ProgramData%\winhand\winhand.exe`; it refuses links/junctions on that path and a directory or exe not owned by Administrators or SYSTEM, then gives both a protected DACL (owner Administrators; SYSTEM and Administrators full, Users read+execute) and registers the task from `task.xml` there. An elevated `serve` writes the token readable by SYSTEM and Administrators only (high-integrity label), so the user's non-elevated token cannot read it, and disables `--pipe` (TCP only). Every event the daemon injects carries a `dwExtraInfo` tag; raw input with that tag is ignored, everything else (touchpads included) counts as human activity.
- **Act.** A `locator` act on a window with no cached snapshot observes it first. A `point` target is window-local physical pixels of that window's capture (origin = `capture_origin`, its `DWMWA_EXTENDED_FRAME_BOUNDS`); with `expect_frame` (the capture's `physical_rect`) it is refused with `stale_capture` once the window moved or resized (checked under the input lock right before injecting; `place` and `window_state` take the same lock). Without `target` the act goes to the focused control (`type_text`, `paste_text`, `hotkey`; the window must be foreground); with a token/locator target they run only when that element holds keyboard focus (else `focus_not_verified`, nothing typed). Captures report the captured `hwnd` (null for monitor/region) and `capture_origin` = the window's visible frame for every backend. `{"action":"place","x":0,"y":0,"width":1280,"height":1400}` restores the window and puts its visible frame at that virtual-desktop rect (physical pixels); it needs no target. `window_state` without a target acts on the top-level window itself (`minimize|maximize|restore|close|focus`).
- **Press.** `invoke` posts a click to Win32 buttons, or, while their window is not in front, gives check boxes and radio buttons their new state and tells the window about the click. It selects a list, tree or tab item (open one with a `click` of `count` 2). For other controls it uses Invoke, Toggle, Select, Expand/Collapse or the default action. It does not raise the window or move the mouse. When the press opens a window, the receipt names it (`opened "Title" hwnd N`). If the handler takes longer than 1.5 s and no window appears, `timeout` means the outcome is unknown: inspect the window before sending more input. A disabled control returns `invalid_request`.
- **Press at a point.** `invoke` with a `point` target presses the button, link, box, tab, menu or list item at that point, also in a window that others cover. When no such control is there it returns `unsupported`, or clicks with the real mouse if `foreground_fallback` is set. A layer that an app hides from accessibility cannot be seen, so the control under it is pressed.
- **Drag.** `{"action":"drag","to":{"by":"locator","name":"Third row"}}` picks up the target and drops it on `to`, a control or a point of the same window. A row dropped on another row of a list takes its place, anywhere else the drop is in the middle of `to`. It posts mouse messages to the control the target lies in, so the window may be covered and the mouse does not move. `detail` says `posted a drag of … onto …`; whether the app took the drop shows only in the window: observe it afterwards. `timeout` means that the app was still busy and the outcome is unknown. Apps that hand the drag to Windows (files in Explorer, text between programs) need a real mouse and do not react. Both ends must be visible at the same time, else `out_of_bounds`, and lie in the window the request names, not in a dialog or tool window of it.
- **Point at a control.** `move` puts the real mouse on the target and needs the window in front. It waits up to 0.9 s for a tooltip of the app and adds its text to `detail`: `moved cursor to (120, 80); tooltip "Save as"`. When somebody moves the mouse away meanwhile, no tooltip is reported. Tooltips that an app draws itself (web pages, newer Windows apps) are not found this way; take a picture of the screen.
- **Set a value.** `set_value` fills a field or picks an entry of a list box by its text. A check box or switch takes `on` or `off`, a radio button `on`, a slider or spinner a number. When a box does not show the wanted state within half a second, the step fails although it was pressed: observe before you repeat it.
- **Windows that wait for a dialog.** The controls of a window that its own dialog has disabled take no press, selection, value, text or drag: `invalid_request` names the dialog to answer first, if it can be told.
- **Type into a field.** `type_text` with a token or locator adds text at the end of a native edit control, or fills an empty field, without focus. Other fields need the keyboard: `foreground_fallback` clicks the field first, in the foreground window only.
- **New pages.** The first `observe` of a Chromium window waits up to 2.5 s for its page to be built.
- **Launch.** The new window opens behind the one in front, which keeps the keyboard. `focus_window` brings it forward. A program that cannot be found fails with `not_found` before Explorer can show an error box.
- **Out of sight.** `observe` leaves out what is scrolled out of sight and lists the first 12 named controls it left out in `out_of_sight`. `include_offscreen` reads them with everything inside them.
- **LibreOffice Calc.** The cells that have content and are in view stand in the tree as `DataItem`, named by their address. A locator by address reaches every cell, empty ones and those out of view too. `set_value` puts the cursor on the cell, types and presses Enter with messages, so the window may be covered; an empty value clears the cell. It reads the cell back and says in `detail` when it shows something else. A cell that held a number, date or time as text keeps the new one as text. While another LibreOffice window such as its welcome window is open, the program takes no keys, and the error names that window.
  While a LibreOffice window is in front, `set_value`, `invoke` and `select` wait for a pause of the person as real input does, because the keys would mix with what the person types.
- **The window in front stays.** For two seconds after a `launch`, or an `act` on a window behind others, winhand puts back what that app takes to the front and puts its new windows behind, also while the next step already works in another app. When the person's own program opens or closes a dialog, or another program such as a game comes up, that window stays in front. The watch stops at once when the person presses a mouse button, Alt or the Windows key, and `focus_window` ends it.
- **Rows of web pages.** A row without an action of its own is pressed at its button when that is the only one and fills at least half of the row. All others fail with `unsupported`: name the button.
- **Messages instead of mouse and keyboard.** Windows of GTK 3 programs take `click` at a point, `type_text` and `hotkey` while they are covered, LibreOffice takes `type_text` and `hotkey`. The receipt has `tier1_posted_input`. A GTK program only takes characters that one key gives, alone or with Shift. When the window comes to the front while keys are being sent, the step ends with `human_interrupted` and the rest is not typed. All others need the window in front.
- **Drop-downs of web pages.** `set_value` opens the list and presses the entry with that text, ignoring case. An unknown entry fails with `invalid_request` and the entries on offer.
- **Scroll.** A window that is not in front scrolls through UI Automation, without a target the largest area that scrolls.
- **Locators.** A locator that finds nothing, or whose control moved, makes the daemon read the whole window once more, scrolled-out rows included. Names match exactly, then ignoring case. Several matches return `ambiguous_target` with a token and position for each.
- **Fields for passwords.** A node with the role `Edit` or `ComboBox` has `is_password`. Its `value` is there only when that is `false`: the value of a field for passwords is held back, and so is the value of a field that the app did not judge.
- **Observe defaults.** `max_nodes` 600, `max_depth` 32, `traverse_document` true (`false` stops at a Chromium page's Document).
- **Paste.** The daemon pins the original control's UI Automation RuntimeId for `paste_text` and for `set_value` when it falls back to pasting. It checks that identity before Ctrl+V and Enter. A missing or different identity returns `focus_not_verified`. A clipboard change returns `clipboard_changed` and cancels the remaining keystrokes. The daemon restores the previous contents only if no other app has written a newer copy. If Ctrl+V already ran, check the control before retrying.
- **Mixed batch.** Steps are tagged by `"step"`: `act`, `observe`, `find`, `wait`, `focus_window`, `launch` (`{"path", "args"?, "wait_window"?, "timeout_ms"?}`; an elevated daemon starts it through Explorer, so it runs as the user). Launch results: `{"new_window", "pid"?, "hwnd"?, "title"?, "process_name"?}`; no `hwnd` means the shell accepted it but no window appeared. A window that appears but cannot be tied to `path` (a launcher such as `conhost.exe`) is reported after 3 s with `new_window: false`. The batch `hwnd`/`window` is the default window for steps that name none (`act` steps take `hwnd` too); without one, the latest `focus_window` or verified-new `launch` window is, and entering a `launch` clears it until that launch verifies a new window. After `focus_window`, the rest of the batch keeps the foreground input lock. Step results: `{index, kind, ok, result?, error?}`; an unmet `wait` fails its step with `timeout`.

```json
{"method":"batch","steps":[
  {"step":"launch","path":"notepad.exe"},
  {"step":"focus_window"},
  {"step":"act","kind":{"action":"type_text","text":"hello"}},
  {"step":"wait","condition":{"kind":"text_present","text":"hello"},"timeout_ms":3000}
]}
```

## Exit codes of winhand

- `0`: ok
- `1`: runtime or RPC failure. A failure after the request was written prints `outcome unknown:`, so do not resend it blindly.
- `2`: usage or invalid flag
- `3`: authentication failure
- `4`: timeout or hung UI Automation provider
- `5`: `call` never sent the request (connect, token, handshake or version failure), so it is safe to retry

machand and droidhand use 0, 1, 2 and 5 with the same meaning.
