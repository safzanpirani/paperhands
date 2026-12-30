#!/usr/bin/env python3
"""The tables of the README: results/wide.jsonl (all ten tasks on 1920x1080), then results/bench.jsonl (seven tasks on
1280x800), there with first runs (index below 100) and runs after repairs apart."""

import json
import statistics
from collections import defaultdict
from pathlib import Path

RESULTS = Path(__file__).parent / "results"
MULTI = ("CDB-G02", "CDB-G03", "CDB-G04")
# The others ran only some of the tasks, so their sums do not compare.
ALL_TEN = ("winhand-repaired", "winhand-repaired-2", "cua-driver", "agent-desktop", "windows-mcp")


def load(name: str) -> list[dict]:
    return [json.loads(line) for line in (RESULTS / name).read_text().splitlines()]


ROWS = load("bench.jsonl")


def middle(rows: list[dict], key) -> float:
    return statistics.median(key(r) or 0 for r in rows)


def table(rows: list[dict]) -> None:
    by_tool = defaultdict(list)
    for row in rows:
        by_tool[row["tool"]].append(row)
    background = rows[0]["condition"] == "background"
    print("| Tool | Task done |" + (" Undisturbed |" if background else "") + " Full pass | Seconds | Calls | Tokens in | Tokens out | Cost |")
    print("|---|---|" + ("---|" if background else "") + "---|---|---|---|---|---|")
    for tool, mine in sorted(by_tool.items(), key=lambda kv: (-sum(r["full_pass"] for r in kv[1]) / len(kv[1]), middle(kv[1], lambda r: r["seconds"]))):
        n = len(mine)
        version = mine[0]["tool_version"]
        name = version if version.startswith(tool.split("+")[0]) else f"{tool} {version}"
        shielded = sum(bool(r.get("defender_exclusion")) for r in mine)
        name += f" (Defender exclusion in {shielded} of {n})" if shielded else ""
        print(f"| {name} | {sum(r['passed'] for r in mine)}/{n} |"
              + (f" {sum(bool(r['undisturbed']) for r in mine)}/{n} |" if background else "")
              + f" {sum(r['full_pass'] for r in mine)}/{n} | {middle(mine, lambda r: r['seconds']):.1f} |"
              f" {middle(mine, lambda r: sum(v for k, v in (r['tool_calls'] or {}).items() if k.startswith('mcp__'))):.0f} |"
              f" {middle(mine, lambda r: r['input_tokens']) / 1000:.0f}k | {middle(mine, lambda r: r['output_tokens']):.0f} |"
              f" ${middle(mine, lambda r: r['cost_usd']):.3f} |")
    tasks = sorted({r["task"] for r in rows})
    print("\n| Full passes | " + " | ".join(tasks) + " |\n|---|" + "---|" * len(tasks))
    for tool, mine in sorted(by_tool.items()):
        cells = []
        for task in tasks:
            of = [r for r in mine if r["task"] == task]
            cells.append(f"{sum(r['full_pass'] for r in of)}/{len(of)} · {middle(of, lambda r: r['seconds']):.0f} s" if of else "")
        print(f"| {tool} | " + " | ".join(cells) + " |")
    print()


wide = load("wide.jsonl")
print(f"# All ten tasks, 1920x1080\n\n{len(wide)} trials, {sum(bool(r['error']) for r in wide)} broken by the harness and run again\n")
wide = [r for r in wide if not r["error"]]
for title, chosen in (
    ("Background, all eight tasks", [r for r in wide if r["condition"] == "background" and r["tool"] in ALL_TEN]),
    ("Background, the three tasks across several apps", [r for r in wide if r["task"] in MULTI]),
    ("Background, the five tasks in one app", [r for r in wide if r["condition"] == "background" and r["task"] not in MULTI]),
    ("Foreground, two tasks", [r for r in wide if r["condition"] == "foreground"]),
):
    if chosen:
        print(f"## {title}\n")
        table(chosen)

print("# Seven tasks, 1280x800, earlier versions\n")
broken = [r for r in ROWS if r["error"]]
print(f"{len(ROWS)} trials, {len(broken)} broken by the harness and run again\n")
good = [r for r in ROWS if not r["error"]]
for title, chosen in (
    ("First runs, unchanged tools (0 to 4)", [r for r in good if r["run"] < 100]),
    ("winhand with six repairs, fresh seeds (100 to 104)", [r for r in good if 100 <= r["run"] < 105]),
    ("winhand with all seven repairs, fresh seeds (105 to 112)", [r for r in good if 105 <= r["run"] < 200]),
    ("winhand 0.4.0, after a review of the repairs, fresh seeds (300 to 302)", [r for r in good if 300 <= r["run"] < 400]),
):
    for condition in ("background", "foreground"):
        rows = [r for r in chosen if r["condition"] == condition and r.get("typed_before") is not False]
        if rows:
            print(f"## {title}: {condition}\n")
            table(rows)
untouched = [r for r in good if r.get("typed_before") is False]
if untouched:
    print("## winhand with six repairs, no real input since the machine started (200 and 201)\n")
    table(untouched)
