#!/usr/bin/env python3
"""The tools without a model, on the same form in Cua's BenchLab, while the simulated user types in front.

One round is what an agent does in two calls: read the window, then tick a box, fill a field and read the result. A second
kind of round chooses an option of a pop-up button. BenchLab's own state file says what arrived.

  micro.py [--tools ...] [--blocks 4] [--rounds 5]
"""

import argparse
import json
import re
import statistics
import sys
import time
from pathlib import Path

import mcpc
import run  # sets the path to Cua's modules
import tools as T

import bench_v2 as v2  # noqa: E402
import run_pilot as pilot  # noqa: E402

FIELD, BOX, LIST = "Customer name", "Notify me", "Category"


class Machand:
    def __init__(self, mcp):
        self.mcp = mcp

    def read(self):
        return self.mcp.call("computer", {"app": "BenchLab"})

    def fill(self, name, on, seen):
        return self.mcp.call("computer", {"app": "BenchLab", "actions": [
            {"do": "set", "on": BOX, "text": "on" if on else "off"}, {"do": "set", "on": FIELD, "text": name}]})

    def choose(self, option, seen):
        return self.mcp.call("computer", {"app": "BenchLab", "actions": [{"do": "set", "on": LIST, "text": option}]})


class Hush:
    def __init__(self, mcp):
        self.mcp = mcp

    def ref(self, seen, name):
        return re.search(r"(\w+) \w+ \"" + re.escape(name) + '"', seen).group(1)

    def read(self):
        return self.mcp.call("observe", {"app": "BenchLab", "full": True})

    def fill(self, name, on, seen):
        return self.mcp.call("act", {"app": "BenchLab", "steps": [
            f"click {self.ref(seen, BOX)}", f'set {self.ref(seen, FIELD)} "{name}"']})

    def choose(self, option, seen):
        return self.mcp.call("act", {"app": "BenchLab", "steps": [f'pick {self.ref(seen, LIST)} "{option}"']})


class Cua:
    def __init__(self, mcp):
        self.mcp = mcp
        apps = mcp.call("apps", {})[0]
        self.pid = int(re.search(r'"app":"BenchLab","pid":(\d+)', apps).group(1))
        mcp.call("apps", {"select": self.pid})

    def row(self, seen, name):
        return int(re.search(r"\[(\d+)\] AX\w+[^\n]*" + re.escape(name), seen).group(1))

    def view(self, seen):
        return int(re.findall(r"Current view (\d+)", seen)[-1])

    def read(self):
        return self.mcp.call("computer", {})

    def fill(self, name, on, seen):
        return self.mcp.call("computer", {"view": self.view(seen), "actions": [
            {"click": {"row": self.row(seen, BOX)}}, {"set": {"row": self.row(seen, FIELD), "value": name}}]})

    def choose(self, option, seen):
        return self.mcp.call("computer", {"view": self.view(seen), "actions": [{"set": {"row": self.row(seen, LIST), "value": option}}]})


class AgentDesktop:
    def __init__(self, mcp):
        self.mcp = mcp

    def ref(self, seen, name):
        nodes = [json.loads(seen)["data"]["tree"]]
        for node in nodes:
            nodes += node.get("children", [])
            if node.get("ref_id") and name in (node.get("name"), node.get("description")):
                return node["ref_id"]
        raise LookupError(name)

    def read(self):
        return self.mcp.call("snapshot", {"app": "BenchLab", "interactive_only": True})

    def all(self, *steps):
        """It has no call that acts and reads: the acts one by one, then a new reading, as its skill says."""
        texts, failed, ms = [], False, 0
        for name, arguments in [*steps, ("snapshot", {"app": "BenchLab", "interactive_only": True})]:
            text, bad, took, _ = self.mcp.call(name, arguments)
            texts.append(text)
            failed, ms = failed or bad, ms + took
        return "\n".join(texts), failed, ms, 0

    def fill(self, name, on, seen):
        return self.all(("check" if on else "uncheck", {"ref": self.ref(seen, BOX)}), ("set_value", {"ref": self.ref(seen, FIELD), "value": name}))

    def choose(self, option, seen):
        return self.all(("select", {"ref": self.ref(seen, LIST), "value": option}))


DRIVERS = {"machand": Machand, "hush": Hush, "cua-driver": Cua, "agent-desktop": AgentDesktop}


def block(tool: T.Tool, kind: str, rounds: int, start: int, folder: Path) -> list[dict]:
    folder.mkdir(parents=True)
    task = pilot.Task("forms", "probe", 60, [], probe_dir=None, app_args=["--mode", "forms"])
    paths = {"state": folder / "state.json", "events": folder / "events.jsonl"}
    run.end_bench_apps()
    run.awake()
    run.park()
    sentinel = pilot.Sentinel(T.CACHE / "build/BenchSentinel.app", folder / "sentinel.jsonl", v2.sentinel_args("background"))
    sentinel.start()
    lab = pilot.launch_lab(task, 7, paths, T.CACHE / "build/BenchLab.app", pilot.clean_app_env(folder / "home"))
    rows = []
    try:
        sentinel.activate()
        mcp = mcpc.Mcp(tool.entry)
        driver = DRIVERS[tool.name](mcp)
        driver.read()
        options = json.loads((T.CACHE / "options.json").read_text()) if kind == "choose" else []
        sentinel.toggle_armed()
        for n in range(start, start + rounds):
            seen, failed, read_ms, pictures = driver.read()
            row = {"tool": tool.name, "kind": kind, "round": n, "read_ms": read_ms, "read_chars": len(seen), "pictures": pictures}
            if kind == "fill":
                want = f"Zoë Ångström {n}"
                answer, failed, ms, _ = driver.fill(want, n % 2 == 0, seen)
            else:
                want = options[n % len(options)]
                answer, failed, ms, _ = driver.choose(want, seen)
            time.sleep(0.4)
            state = json.dumps(json.loads(paths["state"].read_text()), ensure_ascii=False)
            row.update(act_ms=ms, answer_chars=len(answer), landed=want in state and not failed, shown=want in answer)
            if not row["landed"]:
                row["answer"] = answer[:400]
            rows.append(row)
        sentinel.toggle_armed()
        mcp.close()
    finally:
        sentinel.stop()
        pilot.kill_group(lab.pid)
        run.end_bench_apps()
    s = sentinel.summary()
    keys = ("key_loss", "windows_raised", "front_changes", "keystrokes_leaked", "clipboard_changes", "pointer_max_deviation_px")
    seen = {k: s.get(k) for k in keys} | {"typing_blocked": (s.get("user_activity") or {}).get("blocked")}
    for row in rows:
        row["block_disturbances"] = seen
    return rows


def main() -> None:
    known = T.all_tools()
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--tools", nargs="+", default=list(known), choices=list(known))
    parser.add_argument("--blocks", type=int, default=4)
    parser.add_argument("--rounds", type=int, default=5)
    parser.add_argument("--label", default="")
    parser.add_argument("--out", type=Path, default=run.HERE / "results/micro.jsonl")
    o = parser.parse_args()
    options = re.search(r"static let categories[^=]*= \[([^\]]*)\]", (T.BENCH / "swift/BenchLab.swift").read_text())
    (T.CACHE / "options.json").write_text(json.dumps(re.findall(r'"([^"]+)"', options.group(1))))
    daemon = run.cua_daemon() if "cua-driver" in o.tools else None
    base = T.CACHE / "trials" / time.strftime("micro-%Y%m%d-%H%M%S")
    all_rows = []
    try:
        for kind in ("fill", "choose"):
            for b in range(o.blocks):
                shift = b % len(o.tools)
                for name in o.tools[shift:] + o.tools[:shift]:
                    try:
                        rows = block(known[name], kind, o.rounds, 1 + b * o.rounds, base / f"{kind}-{b}-{name}")
                    except Exception as error:  # a tool that breaks off is a result too
                        rows = [{"tool": name, "kind": kind, "round": b * o.rounds, "landed": False, "error": f"{type(error).__name__}: {error}"[:300]}]
                    all_rows += [{**row, "tool": row["tool"] + o.label} for row in rows]
                    with o.out.open("a") as file:
                        file.writelines(json.dumps({**row, "tool": row["tool"] + o.label}, ensure_ascii=False) + "\n" for row in rows)
                    good = [r for r in rows if "read_ms" in r]
                    print(kind, b, name, sum(r["landed"] for r in rows), "/", len(rows), rows[0].get("error") or
                          f"read {statistics.median(r['read_ms'] for r in good):.0f} ms, act {statistics.median(r['act_ms'] for r in good):.0f} ms {rows[0]['block_disturbances']}", flush=True)
    finally:
        if daemon:
            run.os.kill(daemon, 15)


if __name__ == "__main__":
    sys.exit(main())
