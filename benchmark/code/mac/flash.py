#!/usr/bin/env python3
"""How long a window of the used app is really above the user's when a save question opens, looked at every millisecond:
flash.py TOOL... [--times N]. The benchmark itself looks 20 times a second."""
import argparse, ctypes, json, re, statistics, subprocess, sys, threading, time
import mcpc, micro, multi, run, tools as T
import run_bench as rb, run_pilot as pilot, bench_v2 as v2

cg = ctypes.CDLL("/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics"); cf = ctypes.CDLL("/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation")
cg.CGWindowListCreate.restype = ctypes.c_void_p; cf.CFArrayGetCount.argtypes = cf.CFRelease.argtypes = [ctypes.c_void_p]
cf.CFArrayGetValueAtIndex.restype = ctypes.c_void_p; cf.CFArrayGetValueAtIndex.argtypes = [ctypes.c_void_p, ctypes.c_long]

def ids(option, window=0):
    array = cg.CGWindowListCreate(ctypes.c_uint32(option), ctypes.c_uint32(window))
    found = [cf.CFArrayGetValueAtIndex(array, i) or 0 for i in range(cf.CFArrayGetCount(array))]; cf.CFRelease(array)
    return found

def window_of(name):
    r = json.loads(subprocess.run([str(T.HOME / ".local/bin/machand"), "call", "--op", '{"method":"windows"}'], capture_output=True, text=True).stdout)
    return next(w["hwnd"] for w in r["result"]["windows"] if w["process_name"] in name)

def once(tool, folder):
    task = rb.load_tasks(T.BENCH / "probes")["IR-03"]; (folder / "artifacts").mkdir(parents=True)
    run.end_bench_apps(); run.awake(); run.park(); app = T.CACHE / "build/BenchLab.app"
    _, paths = pilot.prepare_probe(task, 4242, folder, app)
    sentinel = pilot.Sentinel(T.CACHE / "build/BenchSentinel.app", folder / "artifacts/sentinel.jsonl", v2.sentinel_args("background"))
    sentinel.start(); lab = pilot.launch_lab(task, 4242, paths, app, pilot.clean_app_env(folder / "home"))
    try:
        sentinel.activate(); lab_window, user = window_of(["BenchLab"]), window_of(["BenchSentinel", "Bench Sentinel"])
        mcp = mcpc.Mcp(tool.entry); d = micro.DRIVERS[tool.name](mcp); seen = d.read()[0]
        up, stop = [], threading.Event()
        def look():
            while not stop.is_set():
                if lab_window in ids(2, user): up.append(time.perf_counter())
                time.sleep(0.0007)
        watcher = threading.Thread(target=look)
        if tool.name == "machand":
            mcp.call("computer", {"app": "BenchLab", "actions": [{"do": "set", "on": "Title", "text": "Changed"}]}); watcher.start()
            mcp.call("computer", {"app": "BenchLab", "actions": [{"do": "click", "on": "Done"}]})
        else:
            row = lambda s, name: d.row(s, name)
            seen = mcp.call("computer", {"view": d.view(seen), "actions": [{"set": {"row": int(re.search(r"\[(\d+)\] AXTextField", seen).group(1)), "value": "Changed"}}]})[0]
            seen = d.read()[0]; watcher.start()
            mcp.call("computer", {"view": d.view(seen), "actions": [{"click": {"row": row(seen, "Done")}}]})
        time.sleep(0.8); stop.set(); watcher.join(); mcp.close()
    finally:
        sentinel.stop(); pilot.kill_group(lab.pid); run.end_bench_apps()
    if not up: return 0.0
    return (up[-1] - up[0]) * 1000

def main():
    p = argparse.ArgumentParser(); p.add_argument("tools", nargs="+"); p.add_argument("--times", type=int, default=5); o = p.parse_args()
    known = T.all_tools(); daemon = run.cua_daemon() if "cua-driver" in o.tools else None
    for b in run.BENCH_APPS: multi.spaceman("rules", "add", "--app", b, "--ignore")
    out = {t: [] for t in o.tools}
    try:
        for n in range(o.times):
            for t in o.tools:
                out[t].append(once(known[t], T.CACHE / "trials" / f"flash-{time.time():.0f}-{t}")); print(t, f"{out[t][-1]:.1f} ms", flush=True)
    finally:
        for b in run.BENCH_APPS: multi.spaceman("rules", "remove", "--app", b)
        if daemon: run.os.kill(daemon, 15)
    for t, v in out.items(): print(t, "median", round(statistics.median(v), 1), "all", [round(x, 1) for x in v])
if __name__ == "__main__": main()
