#!/usr/bin/env python3
"""Cua Driver Bench v2's BenchLab tasks on a disposable Windows machine, with more tools.

Task app, briefs, seeds, simulated user, guard, checkers and scoring are Cua's: `launch/windows_session.py` from their
checkout runs unchanged on the machine. `claude` runs here, started by their `claude_driver.run_claude` with their
arguments; its MCP server is `link.py`, which passes everything on to the tool's real server on the machine.

  run.py --box NAME --condition background --runs 3      every tool on MB-09 and IR-01 to IR-04
  run.py --box NAME --condition foreground --runs 3      MB-10 and MB-11
  run.py --box NAME --tools winhand --first-run 100      fresh seeds after a repair
"""

import argparse
import json
import shutil
import socket
import subprocess
import sys
import threading
import time
from pathlib import Path

import link
import tools as T

sys.path.insert(0, str(T.BENCH))
import claude_arms as ca  # noqa: E402
import claude_driver as cd  # noqa: E402

HERE = Path(__file__).resolve().parent
PYTHON = "C:/bench/py/python.exe"
SESSION = "C:/bench/cdb/automated-eval/macos_bench/launch/windows_session.py"
TASKS = {"background": ["CDB-G02", "CDB-G03", "CDB-G04", "MB-09", "IR-01", "IR-02", "IR-03", "IR-04"], "foreground": ["MB-10", "MB-11"]}
SECONDS, TURNS = 360, 45
PROMPT = ca.MACOS_SYSTEM_PROMPT.replace("a macOS desktop", "a Windows desktop")
# Cua's own change for the task with a local web site (claude_arms.system_prompt_for)
PROMPT_SITE = PROMPT.replace("Do not use the network.", "Do not use the internet; the task's localhost site is allowed.")
OWN_SHELLS = [a for exe in ("cua-driver.exe", "agent-desktop-win32-x64.exe", "winhand.exe") for a in ("--tool-exe", exe)]


class Box:
    """The machine, reached over three forwarded ports: user bridge, administrator bridge, the running trial."""

    def __init__(self, name: str):
        self.name = name
        free = [socket.create_server(("127.0.0.1", 0)) for _ in range(3)]
        self.user, self.admin, self.trial = [s.getsockname()[1] for s in free]
        for s in free:
            s.close()
        self.tunnel = subprocess.Popen(
            ["instabox", "port-forward", name, f"{self.user}:19100", f"{self.admin}:19101", f"{self.trial}:19102"],
            stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=(T.CACHE / "windows/tunnel.log").open("ab"))
        deadline = time.monotonic() + 60
        while time.monotonic() < deadline:
            try:
                if link.read(self.admin, "C:/bench/box/bridge.py") and link.read(self.user, "C:/bench/box/bridge.py"):
                    return
            except OSError:
                pass
            time.sleep(0.5)
        self.tunnel.terminate()
        raise SystemExit(f"{name}: no bridge; run machine.sh first")

    def typed(self) -> None:
        """The person has just used the keyboard; see box/typed.py."""
        link.run(self.user, [PYTHON, "C:/bench/box/typed.py"])

    def clear(self) -> None:
        """Ends a trial that lost its connection: until then it keeps the port, and every later trial fails at once."""
        link.run(self.admin, ["powershell.exe", "-NoProfile", "-Command",
                              "Get-CimInstance Win32_Process -Filter \"Name='python.exe'\" | Where-Object CommandLine -like '*windows_session.py*' | "
                              "ForEach-Object { taskkill /T /F /PID $_.ProcessId }"])

    def excluded(self) -> bool:
        """Whether this machine keeps any folder, file type or program out of Defender's sight."""
        said = link.run(self.admin, ["powershell.exe", "-NoProfile", "-Command", "$p = Get-MpPreference; "
                                     "'[' + (@($p.ExclusionPath) + @($p.ExclusionProcess) + @($p.ExclusionExtension) -join '') + ']'"])
        if not said.strip().startswith("["):
            raise SystemExit(f"cannot read Defender's settings: {said[:200]}")
        return said.strip() != "[]"

    def version(self, tool: T.Tool) -> str:
        return link.run(self.admin if tool.admin else self.user, tool.version).strip().split("\n")[0]


def folder_for(tool: T.Tool, trial: str) -> Path:
    folder = Path("/tmp/handbench-win-cwd") / trial
    folder.mkdir(parents=True)
    if tool.skill:
        shutil.copytree(tool.skill, folder / ".claude/skills" / tool.name)
    return folder


def events_of(stream: Path) -> list[str]:
    return [line.partition("\t")[2] for line in stream.read_text("utf-8").splitlines()]


def one_trial(box: Box, tool: T.Tool, version: str, task: str, index: int, condition: str, model: str, label: str,
              typed: bool = True, excluded: bool = False) -> dict:
    browser = bool(json.loads((T.BENCH / "probes" / task / "task.json").read_text()).get("browser"))
    trial = f"{task}-{condition[:2]}-{index}-{tool.name}{label}-{time.strftime('%H%M%S')}"
    raw = T.CACHE / "windows/trials" / trial
    raw.mkdir(parents=True)
    out = f"C:/bench/out/{trial}"
    started = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    if typed:
        box.typed()
    done, said = threading.Event(), {}

    def session() -> None:
        try:
            said["text"] = link.run(box.user, [
                PYTHON, SESSION, "--task", task, "--run-index", str(index), "--condition", condition, "--out", out,
                "--label", tool.name, "--timeout", str(SECONDS + 60), *OWN_SHELLS,
                "--", PYTHON, "C:/bench/box/bridge.py", "--port", "19102", "--trial", "{out}"], timeout=SECONDS + 480)
        except OSError as error:
            said["error"] = str(error)
        done.set()

    threading.Thread(target=session, daemon=True).start()
    # The multi-app tasks start their apps before the trial's bridge answers, and wait up to 90 seconds for the windows.
    brief, deadline, error, ran, events = "", time.monotonic() + 240, None, {}, []
    while not brief and not done.is_set() and time.monotonic() < deadline:
        try:
            brief = link.read(box.trial, f"{out}/brief.md")
        except OSError:
            pass
        time.sleep(0.3)
    if brief:
        head = {"op": "pipe", "argv": tool.argv + (tool.foreground if condition == "foreground" else []), "env": tool.env}
        config = raw / "mcp.json"
        config.write_text(json.dumps({"mcpServers": {tool.server: {"type": "stdio", "command": sys.executable, "args": [
            str(HERE / "link.py"), str(box.admin if tool.admin else box.trial), json.dumps(head)]}}}))
        argv = ca.claude_argv(mcp_config=config, server=tool.server, model=model, max_turns=TURNS, max_budget_usd=6,
                              system_prompt=PROMPT_SITE if browser else PROMPT)
        if tool.deny:
            argv += ["--disallowedTools", tool.deny]
        folder = folder_for(tool, trial)
        prompt = brief + f"\nYou have about {SECONDS // 60} minutes and at most {TURNS} turns.\n"
        ran = cd.run_claude(argv, ca.claude_env(), folder, prompt, set(), SECONDS, raw / "stream.tsv", raw / "stderr.txt",
                            raw / "elicitations.jsonl", abort=done)
        shutil.rmtree(folder)
        events = events_of(raw / "stream.tsv")
        if not done.is_set():
            code = 124 if ran["timed_out"] else ran["returncode"] or 0
            link.ask(box.trial, {"op": "finish", "text": "\n".join(events) + "\n", "code": code})
        done.wait(200)
    else:
        error = "the trial did not start on the machine"
    for name in ("row.json", "sentinel.jsonl", "events.jsonl", "state.json", "brief.md", "bridge-19102.log", "result.json"):
        (raw / name).write_text(link.read(box.user, f"{out}/{name}"))
    row = json.loads((raw / "row.json").read_text() or "{}")
    return short(row, events, ran, error or said.get("error"), {
        "platform": "windows", "tool": tool.name + label, "tool_version": version, "model": model, "condition": condition,
        "task": task, "run": index}, {"typed_before": typed, "defender_exclusion": excluded, "started": started, "box": box.name, "trial": trial})


def short(row: dict, events: list[str], ran: dict, error: str | None, first: dict, last: dict) -> dict:
    parsed = [json.loads(e) for e in events if e.startswith("{")]
    result = next((e for e in reversed(parsed) if e.get("type") == "result"), {})
    start = next((e for e in parsed if e.get("type") == "system" and e.get("subtype") == "init"), {})
    calls: dict[str, int] = {}
    usage: dict[str, dict] = {}
    for event in parsed:
        message = event.get("message") or {}
        if event.get("type") == "assistant":
            usage[message.get("id", "")] = message.get("usage") or {}
            for block in message.get("content") or []:
                if block.get("type") == "tool_use":
                    calls[block["name"]] = calls.get(block["name"], 0) + 1
    # A killed run has no result event; then the messages it did send are counted.
    totals = result.get("usage") or {k: sum(u.get(k) or 0 for u in usage.values()) for k in (
        "input_tokens", "cache_read_input_tokens", "cache_creation_input_tokens", "output_tokens")}
    servers = {s.get("name"): s.get("status") for s in start.get("mcp_servers") or []}
    violation = bool((row.get("gui_only") or {}).get("violation"))
    status = ("timeout" if ran.get("timed_out") else "stopped by the guard" if ran.get("aborted") else
              result.get("subtype") or "no result")
    error = error or row.get("harness_error") or (None if row else "no row from the machine")
    if not error and any(s not in ("connected", "pending") for s in servers.values()):
        error = f"MCP server: {servers}"
    if not error and result.get("is_error") and result.get("subtype") not in ("error_max_turns", "error_max_budget_usd"):
        error = f"claude: {str(result.get('result'))[:300]}"
    if not error and not violation and status in ("stopped by the guard", "no result"):
        error = "the connection or claude ended early"
    score = row.get("a22") or {}
    background = first["condition"] == "background"
    checks = (row.get("evaluation") or {}).get("checks") or {}
    passed = bool(row.get("passed"))
    return {
        **first, "seed": row.get("seed"), "passed": passed,
        "undisturbed": score.get("user_undisturbed") if background else None,
        "disturbed_by": [n for n, held in (score.get("criteria") or {}).items() if held is not True] if background else [],
        "raised_by": (row.get("disturbance") or {}).get("raised_by"),
        "front_changed_to": (row.get("disturbance") or {}).get("front_changed_to"),
        "full_pass": bool(score.get("background_completion")) if background else passed,
        "gui_only_violation": violation, "violations": (row.get("gui_only") or {}).get("violations") or [],
        "seconds": ran.get("wall_s"), "turns": result.get("num_turns") or len(usage), "tool_calls": calls,
        "input_tokens": sum(totals.get(k) or 0 for k in (
            "input_tokens", "cache_read_input_tokens", "cache_creation_input_tokens")),
        "output_tokens": totals.get("output_tokens"), "cost_usd": result.get("total_cost_usd"), "status": status,
        "failed_checks": [n for n, c in checks.items() if not (c.get("passed") if isinstance(c, dict) else c)],
        "said": str(result.get("result") or "")[:300], "error": error, **last}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--box", required=True)
    parser.add_argument("--tools", nargs="+", default=list(T.TOOLS), choices=list(T.TOOLS))
    parser.add_argument("--tasks", nargs="+")
    parser.add_argument("--condition", choices=("background", "foreground"), default="background")
    parser.add_argument("--runs", type=int, default=3)
    parser.add_argument("--first-run", type=int, default=0)
    parser.add_argument("--model", default="claude-sonnet-5-5")
    parser.add_argument("--claude", type=Path, default=Path.home() / ".local/bin/claude")
    parser.add_argument("--out", type=Path, default=HERE / "results/bench.jsonl")
    parser.add_argument("--label", default="", help="added to winhand's name, for a changed build")
    parser.add_argument("--build", default="", help="added to winhand's version, for a changed build: its commit")
    parser.add_argument("--untouched", action="store_true", help="no real key press before the trials (see box/typed.py); "
                        "only means something on a machine that had no real input since it started")
    o = parser.parse_args()
    ca.CLAUDE_BIN = o.claude
    box = Box(o.box)
    try:
        versions = {name: box.version(T.TOOLS[name]) for name in o.tools}
        if o.build and "winhand" in versions:
            versions["winhand"] += f" at {o.build}"
        excluded = box.excluded()
        print(json.dumps(versions), "Defender exclusions:", excluded, flush=True)
        o.out.parent.mkdir(parents=True, exist_ok=True)
        # What a file already holds is not run again.
        rows = [json.loads(line) for line in o.out.open()] if o.out.exists() else []
        done = {(r["task"], r["run"], r["tool"]) for r in rows if not r["error"]}
        for index in range(o.first_run, o.first_run + o.runs):
            for place, task in enumerate(o.tasks or TASKS[o.condition]):
                shift = (index + place) % len(o.tools)
                for name in o.tools[shift:] + o.tools[:shift]:
                    label = o.label if name == "winhand" else ""
                    if (task, index, name + label) in done:
                        continue
                    for _ in range(3):
                        try:
                            row = one_trial(box, T.TOOLS[name], versions[name], task, index, o.condition, o.model, label,
                                            not o.untouched, excluded and name == "winhand")
                        except OSError as lost:
                            # The tunnel to the machine closed. The trial counts for nothing.
                            print(f"{task} {index} {name}: {lost}; opening the tunnel again", flush=True)
                            box.tunnel.terminate()
                            box = Box(o.box)
                            box.clear()
                            continue
                        with o.out.open("a") as file:
                            file.write(json.dumps(row) + "\n")
                        verdict = "FULL" if row["full_pass"] else "done, disturbed" if row["passed"] else "fail"
                        print(f"{task} {index} {row['tool']}: {verdict} · {row['seconds']} s · {row['turns']} turns · "
                              f"{row['disturbed_by']} {row['failed_checks']} {row['status']} {row['error'] or ''}", flush=True)
                        if not row["error"]:
                            break
                        box.clear()
    finally:
        box.tunnel.terminate()
        box.tunnel.wait(10)


if __name__ == "__main__":
    main()
