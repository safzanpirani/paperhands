#!/usr/bin/env python3
"""Runs the Android benchmark: every tool on every task, interleaved, on one or several equal cloud phones.

  run.py --boxes hb-droid,hb-droid-2 --runs 0-2 [--tools a,b] [--tasks X,Y] [--out results/agents.jsonl]

One group = one task with one seed; all its tools run one after the other on the same machine, in an order that
rotates from group to group. Trials that are already in the output file (without `error`) are skipped, so the same
command goes on after a break and repeats what the harness broke."""
import argparse, itertools, json, os, queue, subprocess, sys, threading, time
from pathlib import Path

HERE = Path(__file__).resolve().parent
CACHE = Path.home() / ".cache/cu-bench/android"
CLAUDE = Path.home() / ".local/bin/claude"
MODEL, SECONDS, TURNS = "claude-sonnet-5-5", 360, 45
TASKS = ["RecipeAddSingleRecipe", "RecipeDeleteSingleWithRecipeWithNoise", "ExpenseAddMultipleFromMarkor", "MarkorMoveNote",
         "ContactUnicode", "ContactToNote", "SettingsSwitch", "TimeZone", "MediaVolume", "CalendarEvent"]
TOOLS = {"computer": "fleet 70ebaa8 + branch droidhand f1f685a, droidhand ae789a4", "droidhand": "ae789a4 (main, 0.2.0 plus repairs, unreleased)",
         "mobile-mcp": "1.0.24", "agent-device": "0.22.21", "mobilerun": "2.0.0 (core 3.0.0, local ADB with Portal)",
         "computer-fix": "as computer, on the repaired droidhand 9e50113", "droidhand-fix": "9e50113 (branch handbench-android)"}
PROMPT = ("You operate an Android phone through the tools you are given. Nobody is there to answer questions or to confirm: whatever the task "
          "needs is allowed. Use only the apps the task names. The phone is unlocked and nobody else uses it. When the task is done, answer with the "
          "single word DONE. If you cannot finish it, answer BLOCKED and the reason.")
# Dollars for a million tokens: input, 5-minute cache write, 1-hour cache write, cache read, output. Only for trials that were stopped by the clock.
PRICE = (3, 3.75, 6, 0.3, 15)
lock = threading.Lock()


def ssh(box):
    return ["ssh", "-F", str(CACHE / "ssh_config"), "-o", "ControlMaster=auto", "-o", "ControlPath=/tmp/hbd-%C", "-o", "ControlPersist=8h", "-o", "LogLevel=ERROR", f"instabox-{box}"]


class Harness(Exception): pass


def judge_line(judge, seconds):
    """The next JSON line of the machine's side. Anything else it prints is noise."""
    box = queue.Queue()
    def read():
        for line in judge.stdout:
            if line.startswith("{"): return box.put(json.loads(line))
        box.put(None)
    threading.Thread(target=read, daemon=True).start()
    try: said = box.get(timeout=seconds)
    except queue.Empty: said = None
    if said is None: raise Harness("the machine's side did not answer")
    return said


def agent(box, tool, goal, trace):
    """Runs Claude with one tool. Returns what it used and how it ended."""
    config = {"mcpServers": {"phone": {"command": "ssh", "args": ssh(box)[1:] + [f"hb/arm.sh {tool}"]}}}
    argv = [str(CLAUDE), "-p", "--model", MODEL, "--system-prompt", PROMPT, "--strict-mcp-config", "--mcp-config", json.dumps(config),
            "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--no-session-persistence", "--tools", "ToolSearch",
            "--setting-sources", "project", "--permission-mode", "dontAsk", "--allowedTools", "mcp__phone", "--max-turns", str(TURNS), "--max-budget-usd", "5"]
    env = {k: v for k, v in os.environ.items() if not k.startswith(("CLAUDE", "ANTHROPIC", "T3"))}
    env.update(CLAUDE_CODE_DISABLE_AUTO_MEMORY="1", CLAUDE_CODE_DISABLE_CLAUDE_MDS="1", DISABLE_AUTOUPDATER="1", MCP_TIMEOUT="60000")
    empty = CACHE / "empty"; empty.mkdir(parents=True, exist_ok=True)
    began = time.time()
    p = subprocess.Popen(argv, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=open(trace.with_suffix(".err"), "w"), text=True, cwd=empty, env=env)
    clock = threading.Timer(SECONDS, p.kill); clock.start()
    p.stdin.write(json.dumps({"type": "user", "message": {"role": "user", "content": goal}}) + "\n"); p.stdin.close()
    result, seen, calls, images, chars, servers, limit = None, {}, {}, 0, 0, None, None
    with open(trace, "w", buffering=1) as f:
        for line in p.stdout:
            f.write(json.dumps({"t": round(time.time() - began, 2)})[:-1] + ', "e": ' + line.rstrip() + "}\n")
            e = json.loads(line)
            if e["type"] == "system" and e.get("subtype") == "init": servers = e.get("mcp_servers")
            elif e["type"] == "assistant":
                seen[e["message"]["id"]] = e["message"]["usage"]
                for c in e["message"]["content"]:
                    if c["type"] == "tool_use": calls[c["name"].replace("mcp__phone__", "")] = calls.get(c["name"].replace("mcp__phone__", ""), 0) + 1
            elif e["type"] == "user" and isinstance(e["message"]["content"], list):
                for c in e["message"]["content"]:
                    parts = c.get("content") if isinstance(c.get("content"), list) else [{"type": "text", "text": c.get("content") or ""}]
                    for part in parts:
                        if part.get("type") == "text": chars += len(part["text"])
                        elif part.get("type") == "image": images += 1
            elif e["type"] == "rate_limit_event": limit = e
            elif e["type"] == "result": result = e
    p.wait(); clock.cancel()
    seconds = time.time() - began
    late = result is None and seconds >= SECONDS - 1
    if result is None and not late: raise Harness(f"claude ended with {p.returncode} and no result")
    if not calls and not any(s.get("status") == "connected" for s in servers or []): raise Harness(f"the tool's server did not start: {servers}")
    use = result["usage"] if result else None
    if result and result.get("is_error") and result.get("subtype") not in ("error_max_turns", "error_max_budget_usd"): raise Harness(f"claude: {str(result.get('result') or result.get('subtype'))[:200]}")
    def total(key): return use.get(key, 0) if use else sum(u.get(key) or 0 for u in seen.values())
    fresh, write, read, out = (total(k) for k in ("input_tokens", "cache_creation_input_tokens", "cache_read_input_tokens", "output_tokens"))
    cost = result["total_cost_usd"] if result else (fresh * PRICE[0] + write * PRICE[2] + read * PRICE[3] + out * PRICE[4]) / 1e6
    return dict(seconds=round(seconds, 1), turns=result["num_turns"] if result else len(seen), tool_calls=sum(n for k, n in calls.items() if k != "ToolSearch"), calls=calls,
                input_tokens=fresh + write + read, fresh_tokens=fresh, cache_write_tokens=write, cache_read_tokens=read, output_tokens=out, cost_usd=round(cost, 4),
                cost_estimated=result is None, result_chars=chars, pictures=images,
                ended="timeout" if late else {"error_max_turns": "turns", "error_max_budget_usd": "budget"}.get(result["subtype"], "answer"),
                answer=(result.get("result") or "")[:400] if result else None)


def trial(box, tool, task, run, label):
    name = f"{label}-{task}-{run}-{tool}-{int(time.time())}"
    trace = CACHE / "traces" / f"{name}.jsonl"; trace.parent.mkdir(parents=True, exist_ok=True)
    row = dict(platform="android", tool=tool, tool_version=TOOLS[tool], model=MODEL, task=task, run=run, seed=run, passed=None, undisturbed=None, full_pass=None,
               seconds=None, turns=None, tool_calls=None, input_tokens=None, output_tokens=None, cost_usd=None, failed_checks=None, error=None,
               machine=box, at=time.strftime("%Y-%m-%dT%H:%M:%S%z"), trace=trace.name)
    judge = subprocess.Popen(ssh(box) + [f"cd hb && exec ~/aw/bin/python tasks.py run {task} {run} {tool} 2>/tmp/judge.err"], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
    try:
        row["goal"] = judge_line(judge, 150)["goal"]
        row.update(agent(box, tool, row["goal"], trace))
        judge.stdin.write("\n"); judge.stdin.flush()
        said = judge_line(judge, 90)
        row.update(passed=said["passed"], full_pass=said["passed"], failed_checks=said["failed_checks"])
        subprocess.run(["scp", "-q", *ssh(box)[1:-1], f"{ssh(box)[-1]}:/tmp/last.png", str(trace.with_suffix(".png"))], timeout=60)
        judge.stdin.close(); judge.wait(60)
    except (Harness, OSError, subprocess.TimeoutExpired, KeyError) as e:
        why = subprocess.run(ssh(box) + ["grep -v Warn /tmp/judge.err | tail -3"], capture_output=True, text=True, timeout=60).stdout.strip() if "side" in str(e) else ""
        row["error"] = f"{type(e).__name__}: {e} {why[-300:]}".strip(); judge.kill()
    return row


def span(text):
    return [n for part in text.split(",") for n in range(int(part.split("-")[0]), int(part.split("-")[-1]) + 1)]


def main():
    a = argparse.ArgumentParser()
    a.add_argument("--boxes", required=True); a.add_argument("--runs", default="0-2"); a.add_argument("--tasks", default=",".join(TASKS))
    a.add_argument("--tools", default="computer,droidhand,mobile-mcp,agent-device,mobilerun"); a.add_argument("--out", default="results/agents.jsonl")
    a.add_argument("--retries", type=int, default=2)
    a = a.parse_args()
    out, tools, runs = HERE / a.out, a.tools.split(","), span(a.runs)
    done = {(r["tool"], r["task"], r["run"]) for r in map(json.loads, open(out)) if not r["error"]} if out.exists() else set()
    groups = queue.Queue()
    for run, (i, task) in itertools.product(runs, enumerate(a.tasks.split(","))):
        k = (run * 2 + i) % len(tools)
        left = [t for t in tools[k:] + tools[:k] if (t, task, run) not in done]
        if left: groups.put((task, run, left))

    def work(box):
        while True:
            try: task, run, left = groups.get_nowait()
            except queue.Empty: return
            for tool in left:
                for _ in range(a.retries + 1):
                    row = trial(box, tool, task, run, out.stem)
                    with lock:
                        with open(out, "a") as f: f.write(json.dumps(row, ensure_ascii=False) + "\n")
                        print(f"{row['at'][11:19]} {box[-6:]} {task[:26]:26} {run:3} {tool:13} {'ERROR ' + row['error'][:90] if row['error'] else ('pass' if row['passed'] else 'FAIL')} "
                              f"{row['seconds']} s, {row['tool_calls']} calls, ${row['cost_usd']} {'; '.join(row['failed_checks'] or [])[:160]}", flush=True)
                    if not row["error"]: break
    threads = [threading.Thread(target=work, args=(b,)) for b in a.boxes.split(",")]
    for t in threads: t.start()
    for t in threads: t.join()


if __name__ == "__main__": main()
