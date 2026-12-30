#!/usr/bin/env python3
"""Cua Driver Bench v2 with more tools, on this Mac.

Task app, briefs, seeds, simulated user, guard, limits, checkers and scoring are Cua's, called from their checkout
(`run_bench.run_attempt`). Only the start of each tool is ours (`tools.py`), and four things around it:
  - The multi-app tasks start and end their apps through `multi.py`, because Cua's way needs a spare Mac.
  - Leftover bench apps are ended by process number, and only those from our build folder.
  - The clipboard is not emptied before a trial, because it may be shared with another device.
  - Versions are recorded, not pinned.

  run.py --condition background --runs 3            every tool on MB-09 and IR-01 to IR-04
  run.py --condition foreground --tasks MB-10 MB-11
  run.py --tasks CDB-G02 CDB-G03 CDB-G04 --runs 1   the multi-app tasks
  run.py --tools machand --first-run 100            fresh seeds after a repair
  run.py --tools machand --idle 5 --out /tmp/x      no agent: every task has to fail
"""

import argparse
import ctypes
import json
import os
import re
import shutil
import signal
import subprocess
import sys
import time
import types
from pathlib import Path

import multi
import tools as T

os.environ["CDB_BENCH_WORK"] = str(T.CACHE / "work")
sys.path.insert(0, str(T.BENCH))
import claude_arms as ca  # noqa: E402
import run_bench as rb  # noqa: E402

HERE = Path(__file__).resolve().parent
BACKGROUND = ["MB-09", "IR-01", "IR-02", "IR-03", "IR-04"]
FOREGROUND = ["MB-10", "MB-11"]
BENCH_APPS = ["ai.cua.benchlab", "ai.cua.benchsentinel"]


class Quiet:
    """`subprocess` as run_bench sees it, without the call that empties the clipboard."""

    def __getattr__(self, name):
        return getattr(subprocess, name)

    def run(self, command, *args, **kwargs):
        if command == ["pbcopy"]:
            return subprocess.CompletedProcess(command, 0, b"", b"")
        return subprocess.run(command, *args, **kwargs)


def end_bench_apps() -> None:
    listed = subprocess.run(["ps", "-axo", "pid=,comm="], capture_output=True, text=True).stdout
    for line in listed.splitlines():
        pid, _, path = line.strip().partition(" ")
        if path.strip().startswith(str(T.CACHE / "build") + "/"):
            os.kill(int(pid), signal.SIGKILL)
    time.sleep(0.3)


class Point(ctypes.Structure):
    _fields_ = [("x", ctypes.c_double), ("y", ctypes.c_double)]


def park() -> None:
    graphics = ctypes.CDLL("/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics")
    graphics.CGWarpMouseCursorPosition.argtypes = [Point]
    graphics.CGWarpMouseCursorPosition(Point(1600, 1000))

def awake() -> None:
    """A sleeping or locked display puts the login window in front, and nothing measured then counts."""
    front = subprocess.run("lsappinfo info -only bundleid $(lsappinfo front)", shell=True, capture_output=True, text=True).stdout
    if "loginwindow" in front or not front.strip():
        raise SystemExit("the display sleeps or is locked: pmset displaysleepnow; sleep 2.5; caffeinate -u -t 5")



def prepare(tool: T.Tool, folder: Path) -> tuple[Path, str]:
    folder.mkdir(parents=True, exist_ok=True)
    path = folder / f"mcp-{tool.name}.json"
    path.write_text(json.dumps({"mcpServers": {tool.server: tool.entry}}))
    return path, tool.server


def cua_daemon() -> int:
    """Cua Driver as its maker installs it: an app of its own, which macOS has given both permissions. Its process number."""
    Path(T.CUA_SOCKET).unlink(missing_ok=True)
    log = str(T.CACHE / "cua-daemon.log")
    # On macOS 27 its look into the system's list of approved recorders gets no answer, and it then refuses to read any
    # window. Its own error message names this switch for that case.
    subprocess.run(["open", "-n", "-g", str(T.CUA.parents[2]), "--env", "CUA_DRIVER_RS_TELEMETRY_ENABLED=0",
                    "--env", "CUA_DRIVER_ALLOW_CAPTURE_CONSENT_ALERT=1", "--stdout", log, "--stderr", log,
                    "--args", "serve", "--socket", T.CUA_SOCKET], check=True)
    for _ in range(100):
        listed = subprocess.run(["ps", "-axo", "pid=,command="], capture_output=True, text=True).stdout
        found = [line.split()[0] for line in listed.splitlines() if f"serve --socket {T.CUA_SOCKET}" in line]
        if found and Path(T.CUA_SOCKET).exists():
            return int(found[0])
        time.sleep(0.1)
    raise SystemExit("cua-driver did not start; see cua-daemon.log")


def short(row: dict, tool: str, version: str) -> dict:
    score = row.get("multiplayer") or {}
    criteria = score.get("criteria") or {}
    tokens = row.get("tokens") or {}
    checks = row.get("checks") or {}
    background = row["condition"] == "background"
    return {
        "platform": "mac", "tool": tool, "tool_version": version, "model": row["model"], "condition": row["condition"],
        "task": row["task"], "run": row["run_index"], "seed": row["seed"], "passed": row["passed"],
        "undisturbed": score.get("user_undisturbed") if background else None,
        "disturbed_by": [name for name, held in criteria.items() if held is not True] if background else [],
        "raised_by": row["disturbance"].get("raised_by"), "front_changed_to": row["disturbance"].get("front_changed_to"),
        "full_pass": bool(score.get("background_completion")) if background else row["passed"],
        "gui_only_violation": bool((row.get("gui_only") or {}).get("violation")),
        "seconds": row.get("agent_wall_s"), "turns": row.get("turns"), "tool_calls": (row.get("tool_calls") or {}).get("by_name"),
        "input_tokens": sum(tokens.get(k, 0) for k in ("input", "cache_read", "cache_write")),
        "output_tokens": tokens.get("output"), "cost_usd": row.get("cost_usd"), "status": row["status"],
        "failed_checks": [n for n, c in checks.items() if not (c.get("passed") if isinstance(c, dict) else c)],
        "said": (row.get("final_text") or "")[:200], "error": row.get("infra_message") if row.get("excluded") else None,
        "started": row["started_utc"],
    }


TASK_APPS = {"BenchLab", "Bench Sentinel", "Chromium", "LibreOffice", "Gnucash", "GnuCash", "Rillwatch Cases", "Margin Lantern Manual",
             "Copperfield Mail", "Signal Quay Chat", "Daymark Calendar", "Ledger Lantern Mail"}


def stranger(out: dict, folder: Path) -> str:
    """The app that came to the front without being part of the trial. Other programs run on this Mac too; when the agent never
    named the app and opened nothing, its tool cannot have called it."""
    ours = ("ai.cua.", "com.trycua.", *multi.BUNDLES.values())
    others = [b for b in out["front_changed_to"] or [] if not b.startswith(ours)]
    # The same for windows that only came up over the user's, when none of them is of the trial.
    raised = out["raised_by"] or []
    if not others and raised and not any(name in TASK_APPS for name in raised):
        others = [raised[0]]
    if not others:
        return ""
    # Cua Driver's own `browser` tool starts a Chrome of its own, so the name of the tool counts as well.
    sent = "".join(block["name"].replace("browser", "chrome") + json.dumps(block["input"]) for line in (folder / "claude-stream.tsv").read_text().splitlines() if '"tool_use"' in line
                   for block in (json.loads(line.partition("\t")[2]).get("message") or {}).get("content") or [] if block.get("type") == "tool_use")
    name = others[0].rsplit(".", 1)[-1].lower()
    return "" if name in sent.lower() or re.search(r'"(do|action|step|kind)": "(open|launch)"|\bopen (http|file|/)', sent) else others[0]


def main() -> None:
    known = T.all_tools()
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--tools", nargs="+", default=list(known), choices=list(known))
    parser.add_argument("--tasks", nargs="+")
    parser.add_argument("--condition", choices=("background", "foreground"), default="background")
    parser.add_argument("--runs", type=int, default=3)
    parser.add_argument("--first-run", type=int, default=0)
    parser.add_argument("--model", default="claude-sonnet-5-5")
    parser.add_argument("--claude", type=Path, default=T.HOME / ".local/bin/claude")
    parser.add_argument("--out", type=Path, default=HERE / "results/bench.jsonl")
    parser.add_argument("--label", default="", help="added to the tool's name, for a changed build")
    parser.add_argument("--idle", type=float, metavar="SECONDS", help="start the apps without an agent, wait, and score that")
    o = parser.parse_args()
    if o.condition == "foreground":
        known["cua-driver"].entry = T.CUA_FOREGROUND
    o.tasks = o.tasks or (BACKGROUND if o.condition == "background" else FOREGROUND)

    ca.CLAUDE_BIN = o.claude
    rb.subprocess = Quiet()
    rb.kill_bench_apps = end_bench_apps
    multi.install(rb, o.idle)
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(143))  # so that an ended run closes its apps too
    plain_cwd, plain_argv = ca.prepare_cwd, ca.claude_argv
    current: dict = {}

    def cwd(arm: str) -> Path:
        folder = plain_cwd(arm)
        skill = current["tool"].skill
        if skill:
            shutil.copytree(skill, folder / ".claude/skills" / current["tool"].name)
        return folder

    def argv(**kwargs) -> list[str]:
        line = plain_argv(**kwargs)
        return [*line, "--disallowedTools", current["tool"].deny] if current["tool"].deny else line

    ca.prepare_cwd, ca.claude_argv = cwd, argv

    run_dir = T.CACHE / "trials" / time.strftime("%Y%m%d-%H%M%S")
    run_dir.mkdir(parents=True)
    args = types.SimpleNamespace(
        bench_v2=True, condition=o.condition, build_dir=str(T.CACHE / "build"), no_sentinel=False, idle_min=0,
        park_pointer=False, check_occlusion=False, model=o.model, effort=None, max_budget_usd=6, max_turns=None,
        timeout_s=None, tool_search="default", tell_budget=True, gui_only_enforce=True, smoke=False, claude_bin=str(o.claude))
    ctx = rb.Ctx(args, run_dir, rb.core.Ledger(run_dir / "ledger.jsonl"), rb.load_tasks(T.BENCH / "probes"), o.tasks, o.tools)
    ctx.mcp = {name: prepare(known[name], run_dir) for name in o.tools}
    ctx.versions = {"claude": rb.claude_version(), "macos": rb.sw_vers()}
    versions = {name: known[name].read_version() for name in o.tools}
    print(json.dumps(versions), run_dir, flush=True)
    o.out.parent.mkdir(parents=True, exist_ok=True)
    daemon = cua_daemon() if "cua-driver" in o.tools else None
    # A program that tiles the windows of this Mac would move those of the task under the tools' hands.
    for bundle in BENCH_APPS:
        multi.spaceman("rules", "add", "--app", bundle, "--ignore")
    try:
        slot = 0
        for index in range(o.first_run, o.first_run + o.runs):
            for place, task in enumerate(o.tasks):
                shift = (index + place) % len(o.tools)
                for name in o.tools[shift:] + o.tools[:shift]:
                    slot += 1
                    current["tool"] = known[name]
                    for attempt in (1, 2):
                        awake()
                        park()
                        entry = {"arm": name, "task": task, "run_index": index, "run": index + 1, "phase": 1, "block": place,
                                 "trial_id": f"{task}-{index}-{name}", "order_index": slot, "task_pos": place,
                                 "arm_slot": 0, "first_arm": "", "schedule_seed": 0}
                        row = rb.run_attempt(ctx, entry, attempt)
                        out = short(row, name + o.label, versions[name])
                        if other := stranger(out, run_dir / f"trials/{task}-{index}-{name}/a{attempt}"):
                            out["error"] = f"{other} came to the front by itself; it is no part of the trial"
                        if task.startswith("CDB-") and (left := multi.left_open(rb)):
                            out["left_open"] = left
                            # An agent that opened a document outside of the task's apps leaves its default app behind.
                            for app in left:
                                if app.startswith("/Applications/") and (pid := re.search(r"\((\d+)\)$", app)):
                                    os.kill(int(pid[1]), signal.SIGTERM)
                        with o.out.open("a") as file:
                            file.write(json.dumps(out) + "\n")
                        verdict = "FULL" if out["full_pass"] else "done, disturbed" if out["passed"] else "fail"
                        print(f"{task} {index} {name + o.label}: {verdict} · {out['seconds']} s · {out['turns']} turns · "
                              f"{out['disturbed_by']} {out['failed_checks']} {out['status']} {out['error'] or ''} {out.get('left_open', '')}", flush=True)
                        if not out["error"]:
                            break
    finally:
        end_bench_apps()
        for bundle in BENCH_APPS:
            multi.spaceman("rules", "remove", "--app", bundle)
        if daemon:
            os.kill(daemon, signal.SIGTERM)


if __name__ == "__main__":
    main()
