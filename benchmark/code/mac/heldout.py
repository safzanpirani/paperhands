#!/usr/bin/env python3
"""Tasks in programs that no benchmark here contains and that name none of their controls: Inkscape and Godot.

The tasks and their checks were written on 2026-12-30 before anybody saw how machand reads these windows, so that repairs
made for Cua Driver Bench are not measured with the tasks they were made for. An agent gets the brief and one tool;
the file that the program saved is what counts. Next to it: whether the app in front stayed in front.

  heldout.py --tools machand hush cua-driver --runs 3 --first-run 0
"""
import argparse, atexit, json, os, re, shutil, signal, subprocess, threading, time
from pathlib import Path
import multi, tools as T
import run as bench

HERE = Path(__file__).resolve().parent
APPS = T.CACHE / "held"
WORK = T.HOME / "held-out"
SENTINEL = T.CACHE / "build/BenchSentinel.app"
SYSTEM = ("You are an autonomous computer-use agent operating a macOS desktop through the tools provided. "
          "No human is available to answer questions or confirm actions; every action the task requires is "
          "pre-approved. Operate only the applications the task names. Do not use the network. When the task "
          "is done, reply with the single word DONE. If you cannot finish, reply BLOCKED and the reason.")

POSTER = """<?xml version="1.0" encoding="UTF-8" standalone="no"?>
<svg width="210mm" height="297mm" viewBox="0 0 210 297" version="1.1" id="svg1"
   xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" xmlns:sodipodi="http://sodipodi.sourceforge.net/DTD/sodipodi-0.dtd"
   xmlns="http://www.w3.org/2000/svg" xmlns:svg="http://www.w3.org/2000/svg">
  <sodipodi:namedview id="namedview1" inkscape:document-units="mm" inkscape:current-layer="layer1"/>
  <defs id="defs1"/>
  <g inkscape:label="Paper" inkscape:groupmode="layer" id="layer0"><rect style="fill:#f4ead5" width="210" height="297" x="0" y="0" id="r0"/></g>
  <g inkscape:label="Draft" inkscape:groupmode="layer" id="layer1"><rect style="fill:#2b5d8a" width="120" height="80" x="45" y="60" id="r1"/></g>
</svg>
"""
PROJECT = """config_version=5

[application]

config/name="Night Walk"
run/main_scene="res://main.tscn"

[display]

window/size/viewport_width=1152
window/size/viewport_height=648
"""
SCENE = """[gd_scene format=3]

[node name="Main" type="Node2D"]

[node name="Player" type="Node2D" parent="."]
position = Vector2(100, 100)

[node name="Enemy1" type="Node2D" parent="."]
position = Vector2(400, 200)
"""


def poster(folder: Path) -> list[str]:
    (folder / "poster.svg").write_text(POSTER)
    return [str(APPS / "Inkscape.app/Contents/MacOS/inkscape"), str(folder / "poster.svg")]


def game(folder: Path) -> list[str]:
    (folder / "project.godot").write_text(PROJECT)
    (folder / "main.tscn").write_text(SCENE)
    godot = str(APPS / "Godot.app/Contents/MacOS/Godot")
    subprocess.run([godot, "--headless", "--import", "--path", str(folder)], capture_output=True, timeout=90)
    return [godot, "--editor", "--path", str(folder), "main.tscn"]


def words(folder: Path) -> list[str]:
    text = (folder / "poster.svg").read_text()
    said = lambda tag: re.sub(r"<[^>]+>|\s+", " ", (re.search(rf"<dc:{tag}\b.*?</dc:{tag}>", text, re.S) or [""])[0]).strip()
    return [f"{tag} is {said(tag)!r}" for tag, want in (("title", "Harbor Lights"), ("creator", "Mira Holt")) if said(tag) != want]


def layer(folder: Path) -> list[str]:
    text = (folder / "poster.svg").read_text()
    head = text[text.index("<svg"):text.index(">", text.index("<svg"))]
    size = {side: re.search(rf'\s{side}="([\d.]+)(\w*)"', head) for side in ("width", "height")}
    wrong = [f"{side} is {m and m[0].strip()}" for (side, m), want in zip(size.items(), (148, 210))
             if not m or m[2] != "mm" or abs(float(m[1]) - want) > 0.05]
    labels = re.findall(r'inkscape:label="([^"]*)"', text)
    return wrong + ([] if "Print" in labels and "Draft" not in labels and "Paper" in labels else [f"layers are {labels}"])


def settings(folder: Path) -> list[str]:
    text = (folder / "project.godot").read_text()
    want = {'config/name': '"Lantern Run"', 'window/size/viewport_width': '1280', 'window/size/viewport_height': '720'}
    return [f"{k} is {m and m[1]}" for k, v in want.items() if not (m := re.search(rf"^{re.escape(k)}=(.*)$", text, re.M)) or m[1] != v]


def scene(folder: Path) -> list[str]:
    text = (folder / "main.tscn").read_text()
    names = re.findall(r'\[node name="([^"]+)"', text)
    place = re.search(r'name="Player".*?\]\s*position = Vector2\(([^)]*)\)', text, re.S)
    return ([] if sorted(names) == ["Goblin", "Main", "Player"] else [f"nodes are {names}"]) + \
        ([] if place and [float(v) for v in place[1].split(",")] == [240, 96] else [f"Player is at {place and place[1]}"])


TASKS = {
    "INK-words": (poster, words, "inkscape", 'The drawing poster.svg is open in Inkscape. In its document properties, set the title to "Harbor Lights" and the creator to "Mira Holt" (metadata). Then save the drawing to the same file.'),
    "INK-layer": (poster, layer, "inkscape", 'The drawing poster.svg is open in Inkscape. Rename the layer "Draft" to "Print", and set the page to a width of 148 mm and a height of 210 mm. Then save the drawing to the same file.'),
    "GODOT-settings": (game, settings, "godot", 'The project "Night Walk" is open in the Godot editor. In the project settings, change the name of the project to "Lantern Run", the viewport width to 1280 and the viewport height to 720. Then close the project settings.'),
    "GODOT-scene": (game, scene, "godot", 'The scene main.tscn is open in the Godot editor. Rename the node "Enemy1" to "Goblin", and set the position of the node "Player" to x 240 and y 96. Then save the scene.'),
}


def front() -> str:
    asn = subprocess.run(["lsappinfo", "front"], capture_output=True, text=True).stdout.strip()
    said = subprocess.run(["lsappinfo", "info", "-only", "name", asn], capture_output=True, text=True).stdout
    return (re.search(r'="(.*)"', said) or [None, ""])[1]


def trial(tool: T.Tool, task: str, run: int, model: str, claude: Path, keep: Path) -> dict:
    make, check, _, brief = TASKS[task]
    shutil.rmtree(WORK, ignore_errors=True)
    folder = WORK / task.lower()
    folder.mkdir(parents=True)
    app = subprocess.Popen(make(folder), stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
    time.sleep(14)
    subprocess.run(["open", str(SENTINEL)])
    time.sleep(1.5)
    keep.mkdir(parents=True)
    home = keep / "agent"
    home.mkdir()
    if tool.skill:
        shutil.copytree(tool.skill, home / ".claude/skills" / tool.skill.name)
    config = keep / "mcp.json"
    config.write_text(json.dumps({"mcpServers": {tool.server: tool.entry}}))
    line = [str(claude), "-p", brief, "--model", model, "--system-prompt", SYSTEM, "--strict-mcp-config", "--mcp-config", str(config),
            "--output-format", "stream-json", "--verbose", "--no-session-persistence", "--tools", "ToolSearch,Skill", "--setting-sources", "project",
            "--permission-mode", "dontAsk", "--max-turns", "45", "--allowedTools", f"mcp__{tool.server}"]
    line += ["--disallowedTools", tool.deny] if tool.deny else []
    seen, done, before = [], threading.Event(), front()

    def watch() -> None:
        while not done.wait(0.1):
            if (now := front()) != before and now:
                seen.append(now)
    watcher = threading.Thread(target=watch)
    watcher.start()
    began = time.time()
    agent = subprocess.Popen(line, cwd=home, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True, start_new_session=True)
    late = threading.Timer(360, lambda: os.killpg(agent.pid, signal.SIGKILL))
    late.start()
    out, _ = agent.communicate()
    late.cancel()
    seconds = time.time() - began
    done.set()
    watcher.join()
    (keep / "claude-stream.jsonl").write_text(out)
    end = next((json.loads(l) for l in reversed(out.splitlines()) if '"type":"result"' in l), {})
    time.sleep(1)
    try:
        wrong = check(folder)
    except Exception as e:
        wrong = [f"the file could not be read: {e}"]
    app.kill()
    app.wait()
    usage = end.get("usage", {})
    return {"platform": "macos", "tool": tool.name, "tool_version": tool.read_version(), "model": model, "task": task, "run": run, "passed": not wrong,
            "wrong": wrong, "fronts": len(seen), "front_apps": sorted(set(seen)), "undisturbed": not seen, "full_pass": not wrong and not seen,
            "seconds": round(seconds, 1), "turns": end.get("num_turns"), "input_tokens": sum(usage.get(k, 0) for k in ("input_tokens", "cache_read_input_tokens", "cache_creation_input_tokens")),
            "output_tokens": usage.get("output_tokens"), "cost_usd": end.get("total_cost_usd"), "end": end.get("subtype") or "time", "said": str(end.get("result", ""))[:200]}


def main() -> None:
    known = T.all_tools()
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--tools", nargs="+", default=["machand"], choices=list(known))
    p.add_argument("--tasks", nargs="+", default=list(TASKS), choices=list(TASKS))
    p.add_argument("--runs", type=int, default=3)
    p.add_argument("--first-run", type=int, default=0)
    p.add_argument("--label", default="")
    p.add_argument("--model", default="claude-sonnet-5-5")
    p.add_argument("--claude", type=Path, default=T.HOME / ".local/bin/claude")
    p.add_argument("--out", type=Path, default=HERE / "results/heldout.jsonl")
    o = p.parse_args()
    # So that the window manager leaves them where they open.
    bundles = ("org.inkscape.Inkscape", "org.godotengine.godot", "ai.cua.benchsentinel")
    for bundle in bundles:
        multi.spaceman("rules", "add", "--app", bundle, "--ignore")
        atexit.register(multi.spaceman, "rules", "remove", "--app", bundle)
    if "cua-driver" in o.tools:
        atexit.register(os.kill, bench.cua_daemon(), signal.SIGTERM)
    for number in range(o.first_run, o.first_run + o.runs):
        for task in o.tasks:
            for name in o.tools:
                keep = T.CACHE / "trials-held" / f"{time.strftime('%m%d-%H%M%S')}-{task}-{name}{o.label}-{number}"
                row = trial(known[name], task, number, o.model, o.claude, keep)
                row["tool"] += o.label
                row["folder"] = keep.name
                with o.out.open("a") as f:
                    f.write(json.dumps(row) + "\n")
                print(task, number, row["tool"], "PASS" if row["passed"] else "fail", row["wrong"], f"{row['seconds']} s, {row['turns']} turns, front {row['fronts']} {row['front_apps']}", row["end"], flush=True)
    subprocess.run(["osascript", "-e", 'tell application id "ai.cua.benchsentinel" to quit'], capture_output=True)


if __name__ == "__main__":
    main()
