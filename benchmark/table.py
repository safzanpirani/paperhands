#!/usr/bin/env python3
"""Counts the results again: python3 table.py"""
import json
from collections import defaultdict
from pathlib import Path
from statistics import median

HERE = Path(__file__).resolve().parent / "results"


def rows(name):
    return [r for l in (HERE / name).read_text().splitlines() if "void" not in (r := json.loads(l))]


def kind(r):
    if r["platform"] == "android":
        return "phone"
    if r["condition"] == "foreground":
        return "in front"
    return "several apps" if r["task"].startswith("CDB") else "one app"


def show(title, data, key):
    print(f"\n{title}")
    cells = defaultdict(list)
    for r in data:
        cells[r["tool"] + ("" if r.get("tool_version", "") in r["tool"] else f" [{r.get('tool_version', '')}]"), kind(r)].append(r)
    for (tool, what), rs in sorted(cells.items(), key=lambda c: (c[0][1], -sum(bool(r[key]) for r in c[1]) / len(c[1]))):
        print(f"  {what:13} {tool:75} {sum(bool(r[key]) for r in rs):3} of {len(rs):3}   {median(r['seconds'] for r in rs):5.0f} s")


show("Mac: task done and the person in front noticed nothing", rows("mac/machand-0.7.0.jsonl") + rows("mac/all-tools.jsonl") + rows("mac/hush-own-runner.jsonl")
     # The first round. Only machand: cua-driver ran without its switch for tasks in front there.
     + [r for r in rows("mac/first-round.jsonl") if r["tool"] == "machand"], "full_pass")
show("Windows: task done and the person in front noticed nothing", rows("windows/all-tools.jsonl"), "full_pass")
show("Android: task done", rows("android/first-round.jsonl") + rows("android/droidhand-after-repairs.jsonl"), "passed")
