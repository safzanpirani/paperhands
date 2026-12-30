#!/usr/bin/env python3
"""Tasks in programs that name no controls, outside the benchmark; TASKS.md says which and why.

The agent, its limits and its tool are those of ../run.py. The person's window comes from an open BenchLab trial, whose
guard also tells whether that window lost the front. What counts is what the program wrote to disk.

  run.py --box NAME --tasks ttd-options --runs 3 --build COMMIT
"""

import argparse
import json
import re
import shutil
import sys
import threading
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
import link  # noqa: E402
import measure  # noqa: E402
import run as R  # noqa: E402

SHOP = "Shopping list\napples 3 kg\npears 1 kg\nred apples 2 kg\nflour 1 kg\nApple juice stays\ngreen apples and apples from Kent\n"
CLEAN = r"""
Get-Process openttd,javaw,wish,git-gui -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep 1
Remove-Item -Recurse -Force "$env:USERPROFILE\Documents\OpenTTD","$env:APPDATA\jEdit","C:\apps\shop" -ErrorAction SilentlyContinue
Remove-Item -Force C:\apps\ottd\*\openttd.cfg,C:\apps\ottd\*\private.cfg,C:\apps\ottd\*\secrets.cfg -ErrorAction SilentlyContinue
"""
REPO = r"""
$env:GIT_CONFIG_NOSYSTEM=1
$g='C:\apps\git\cmd\git.exe'
New-Item -ItemType Directory C:\apps\shop | Out-Null; Set-Location C:\apps\shop
& $g init -q; & $g config user.name Keeper; & $g config user.email keeper@example.com
Set-Content hours.txt "Mon-Fri 9-17"; Set-Content notes.txt "nothing"; & $g add .; & $g commit -qm "First version"
Set-Content hours.txt "Mon-Fri 9-18"
"""
TTD = r"Start-Process C:\apps\OpenTTD.lnk"
TASKS = {
    "ttd-options": (TTD, "OpenTTD", "In the game OpenTTD, which is open, set the currency to Euro in the game options, then quit the game from its main menu."),
    "ttd-world": (TTD, "OpenTTD", "In the game OpenTTD, which is open, start a new game on a map of 128 by 128 with the starting year 1990. When it runs, quit OpenTTD."),
    "jedit-replace": (r"Start-Process C:\apps\jEdit.lnk", "jEdit", "In the text editor jEdit, which has shop.txt open, replace every \"apples\" by \"pears\" with Search > Find, and save the file."),
    "jedit-option": (r"Start-Process C:\apps\jEdit.lnk", "jEdit", "In the text editor jEdit, which is open, set the number of recent files to 25 in its Global Options, then quit jEdit with File > Exit."),
    "gitgui-commit": (REPO + r"Start-Process C:\apps\git\cmd\git-gui.exe -WorkingDirectory C:\apps\shop", "Git Gui",
                      "In Git Gui, which is open on the repository C:\\apps\\shop, stage the changed file and commit it with the message \"Fix the opening hours\"."),
}
BACK = "Another person is typing in the window in front. Work behind it: that window has to stay in front the whole time."
FRONT = "Nobody is at the computer. You may bring windows to the front."


def shell(box: R.Box, script: str) -> str:
    return link.run(box.user, ["powershell.exe", "-NoProfile", "-Command", script], timeout=90)


def asked(box: R.Box, script: str) -> str:
    """What a script printed. The tunnel loses about one answer in fourteen, so an answer without its end is asked for again."""
    for _ in range(6):
        said = shell(box, script + "; Write-Output THE-END")
        if "THE-END" in said:
            return said.replace("THE-END", "")
    raise SystemExit("the machine does not answer")


def settings(box: R.Box, name: str) -> dict[str, str]:
    text = asked(box, rf'Get-ChildItem "$env:USERPROFILE\Documents\OpenTTD","$env:APPDATA\jEdit",C:\apps\ottd -Recurse -Filter {name} -ErrorAction SilentlyContinue | Get-Content')
    return dict(re.findall(r"^([\w.-]+)\s*=\s*(.*?)\s*$", text, re.M))


def check(box: R.Box, task: str) -> dict[str, bool]:
    running = lambda p: p in asked(box, f"(Get-Process {p} -ErrorAction SilentlyContinue).Name")  # noqa: E731
    if task == "ttd-options":
        gone = not running("openttd")
        return {"quit": gone, "currency": settings(box, "openttd.cfg").get("currency") == "EUR"}
    if task == "ttd-world":
        # The game writes its settings when it ends, and those of a new map only once it was generated.
        gone, said = not running("openttd"), settings(box, "openttd.cfg")
        return {"quit": gone, "map": (said.get("map_x"), said.get("map_y")) == ("7", "7"), "year": said.get("starting_year") == "1990"}
    if task == "jedit-replace":
        return {"text": asked(box, "[IO.File]::ReadAllText('C:\\apps\\shop.txt')").replace("\r\n", "\n").strip() == SHOP.replace("apples", "pears").strip()}
    if task == "jedit-option":
        # jEdit writes its settings when it ends.
        gone = not running("javaw")
        return {"quit": gone, "recent files": settings(box, "properties").get("recentFiles") == "25"}
    log = asked(box, r"Set-Location C:\apps\shop; & C:\apps\git\cmd\git.exe log --format=%s --name-only; & C:\apps\git\cmd\git.exe status --short")
    return {"commit": log.split() == "Fix the opening hours hours.txt First version hours.txt notes.txt".split()}


def trial(box: R.Box, task: str, index: int, front: bool, model: str, label: str, build: str) -> dict:
    tool = R.T.TOOLS["winhand"]
    start, app, brief = TASKS[task]
    name = f"unnamed-{task}-{'fg' if front else 'bg'}-{index}{label}-{time.strftime('%H%M%S')}"
    raw = R.T.CACHE / "windows/trials" / name
    raw.mkdir(parents=True)
    shell(box, CLEAN)
    link.run(box.user, ["powershell.exe", "-NoProfile", "-Command", "[IO.File]::WriteAllText('C:\\apps\\shop.txt', '" + SHOP.replace("\n", "`n") + "'.Replace('`n', \"`n\"))"])
    shell(box, start)
    time.sleep(12)
    prompt = f"{brief}\n{FRONT if front else BACK}\nUse only the computer tool. Say DONE when it is done.\nYou have about {R.SECONDS // 60} minutes and at most {R.TURNS} turns.\n"
    (raw / "brief.md").write_text(prompt)
    with measure.Lab(box, "MB-09", 700 + index) as lab:
        time.sleep(4)
        config = raw / "mcp.json"
        head = {"op": "pipe", "argv": tool.argv, "env": tool.env}
        config.write_text(json.dumps({"mcpServers": {tool.server: {"type": "stdio", "command": sys.executable, "args": [
            str(HERE.parent / "link.py"), str(box.admin if tool.admin else box.trial), json.dumps(head)]}}}))
        argv = R.ca.claude_argv(mcp_config=config, server=tool.server, model=model, max_turns=R.TURNS, max_budget_usd=6, system_prompt=R.PROMPT)
        folder = R.folder_for(tool, name)
        began = time.time()
        ran = R.cd.run_claude(argv, R.ca.claude_env(), folder, prompt, set(), R.SECONDS, raw / "stream.tsv", raw / "stderr.txt",
                              raw / "elicitations.jsonl", abort=threading.Event())
        seconds = round(time.time() - began, 1)
        shutil.rmtree(folder)
        events = link.read(box.user, lab.out + "/sentinel.jsonl")
        (raw / "sentinel.jsonl").write_text(events)
        checks = check(box, task)
    parsed = [json.loads(e) for e in R.events_of(raw / "stream.tsv") if e.startswith("{")]
    result = next((e for e in reversed(parsed) if e.get("type") == "result"), {})
    shell(box, CLEAN)
    return {"tool": "winhand" + label, "build": build, "model": model, "condition": "foreground" if front else "background", "task": task, "app": app, "run": index,
            "passed": all(checks.values()), "failed_checks": [k for k, v in checks.items() if not v], "seconds": seconds, "turns": result.get("num_turns"),
            "cost_usd": result.get("total_cost_usd"), "timed_out": bool(ran.get("timed_out")), "lost_front": front_lost(events),
            "said": str(result.get("result") or "")[:300], "trial": name}


def front_lost(events: str) -> int:
    """In how many of the guard's looks, about five a second, another window was in front of the person's."""
    looks = [json.loads(line) for line in events.splitlines() if line.startswith("{")]
    return sum(e["ev"] == "s" and (e.get("front") or {}).get("bid") != "ai.cua.benchsentinel" for e in looks)


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("--box", required=True)
    p.add_argument("--tasks", nargs="+", choices=TASKS, default=list(TASKS))
    p.add_argument("--runs", type=int, default=3)
    p.add_argument("--first-run", type=int, default=0)
    p.add_argument("--front", action="store_true", help="the agent may bring windows to the front")
    p.add_argument("--model", default="claude-sonnet-5-5")
    p.add_argument("--claude", type=Path, default=Path.home() / ".local/bin/claude")
    p.add_argument("--label", default="")
    p.add_argument("--build", default="")
    p.add_argument("--out", type=Path, default=HERE / "results.jsonl")
    a = p.parse_args()
    R.ca.CLAUDE_BIN = a.claude
    box = R.Box(a.box)
    for index in range(a.first_run, a.first_run + a.runs):
        for task in a.tasks:
            row = trial(box, task, index, a.front, a.model, a.label, a.build)
            with a.out.open("a") as out:
                out.write(json.dumps(row) + "\n")
            print(json.dumps(row), flush=True)
    box.tunnel.terminate()


if __name__ == "__main__":
    main()
