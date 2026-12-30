#!/usr/bin/env python3
"""table.py [FILE...]: k of n, medians and sums per tool, and per task, from result files."""
import json, statistics as st, sys
from collections import defaultdict
from pathlib import Path
here = Path(__file__).resolve().parent
rows = [json.loads(l) for f in (sys.argv[1:] or [here / "results/agents.jsonl"]) for l in open(f)]
good = [r for r in rows if not r["error"]]
tools = sorted({r["tool"] for r in good}, key=["computer", "droidhand", "mobile-mcp", "agent-device", "mobilerun", "computer-fix", "droidhand-fix"].index)
med = lambda xs: st.median(xs) if xs else 0
print("| tool | passed | median s | s of the passed | calls | turns | input tokens | output tokens | $ a trial | $ in all |\n|---|---|---|---|---|---|---|---|---|---|")
for t in tools:
    r = [x for x in good if x["tool"] == t]; ok = [x for x in r if x["passed"]]
    print(f"| {t} | {len(ok)} of {len(r)} | {med([x['seconds'] for x in r]):.0f} | {med([x['seconds'] for x in ok]):.0f} | {med([x['tool_calls'] for x in r]):.0f} | {med([x['turns'] for x in r]):.0f} "
          f"| {med([x['input_tokens'] for x in r]):,.0f} | {med([x['output_tokens'] for x in r]):,.0f} | {st.mean([x['cost_usd'] for x in r]):.3f} | {sum(x['cost_usd'] for x in r):.2f} |")
print("\n| task | " + " | ".join(tools) + " |\n|---|" + "---|" * len(tools))
for k in dict.fromkeys(r["task"] for r in good):
    cells = []
    for t in tools:
        r = [x for x in good if x["tool"] == t and x["task"] == k]
        cells.append(f"{sum(x['passed'] for x in r)}/{len(r)}, {med([x['seconds'] for x in r]):.0f} s" if r else "")
    print(f"| {k} | " + " | ".join(cells) + " |")
broken = [r for r in rows if r["error"]]
print(f"\n{len(good)} trials, {len(broken)} broken by the harness and run again; {sum(r['cost_usd'] or 0 for r in good):.2f} dollars of model use")
