"""Cua's multi-app tasks (CDB-G02 to G04) on a Mac that other people use at the same time.

Reset, brief, start arguments, health check and evaluator are Cua's (`cdb_adapter.CdbTask`). Theirs expects a spare Mac: it
ends Electron, Chrome, LibreOffice and GnuCash by name and places windows through a Cua Driver of its own. Changed here:
  - A trial ends only what it started. A process that ran before the trial is never touched.
  - System Events places the windows, for every tool the same, and looks only at the windows of the app that was started.
  - The browser of G04 is a Chromium of its own, of the same release as Google Chrome. The brief asks for "Chromium", and no tool
    can then mistake the Chrome that a person uses for the one of the task.
  - LibreOffice and GnuCash start from their installed copies. A trial does not start while one of them is already open.
  - Spaceman, where it arranges the windows of this Mac, leaves those of the task alone until the trial ends.
  - GnuCash keeps its settings outside of the workspace. They are cleared before a trial, as Cua's Windows runner does it.
"""

import json
import os
import shutil
import signal
import socket
import subprocess
import time
from pathlib import Path

import tools as T

CHROMIUM = T.CACHE / "dl/chromium/chrome-mac/Chromium.app"
CHROMIUM_FROM = "https://commondatastorage.googleapis.com/chromium-browser-snapshots/Mac_Arm/1739876/chrome-mac.zip"
INSTALLED = [Path("/Applications/LibreOffice.app"), Path("/Applications/Gnucash.app")]
BUNDLES = {"browser": "org.chromium.Chromium", "spreadsheet": "org.libreoffice.script", "accounting": "org.gnucash.Gnucash"}
GNUCASH_SETTINGS = "org.gnucash.Gnucash"

PLACE = """
on run argv
  set {thePid, needle} to {(item 1 of argv) as integer, item 2 of argv}
  set {x, y, w, h} to {(item 3 of argv) as integer, (item 4 of argv) as integer, (item 5 of argv) as integer, (item 6 of argv) as integer}
  set seen to ""
  tell application "System Events" to tell (first process whose unix id is thePid)
    repeat with one in windows
      set caption to name of one
      if caption is missing value then set caption to ""
      set seen to seen & caption & linefeed
      if caption contains needle then
        set position of one to {x, y}
        set size of one to {w, h}
        set position of one to {x, y}
        set {x, y} to position of one
        set {w, h} to size of one
        return "placed " & x & " " & y & " " & w & " " & h & " " & caption
      end if
    end repeat
  end tell
  return seen
end run
"""


def processes() -> dict[int, dict]:
    listed = subprocess.run(["ps", "-axo", "pid=,ppid=,pgid=,lstart=,comm="], capture_output=True, text=True,
                            env={**os.environ, "LC_ALL": "C"}).stdout
    found = {}
    for line in listed.splitlines():
        part = line.split(None, 8)
        if len(part) == 9:
            found[int(part[0])] = {"parent": int(part[1]), "group": int(part[2]), "since": " ".join(part[3:8]), "path": part[8]}
    return found


def inside(path: str, folders: list[Path]) -> bool:
    return any(path.lower().startswith(f"{folder}/".lower()) for folder in folders)


def open_apps() -> set[str]:
    script = 'tell application "System Events" to get unix id of every process whose background only is false'
    said = subprocess.run(["osascript", "-e", script], capture_output=True, text=True, timeout=20).stdout
    table = processes()
    return {f"{table[int(pid)]['path']} ({pid})" for pid in said.replace(",", " ").split() if int(pid) in table}


def spaceman(*command: str) -> str:
    if not shutil.which("spaceman"):
        return ""
    return subprocess.run(["spaceman", *command], capture_output=True, text=True, timeout=20).stdout


class Placer:
    """Waits for a window of the app that was started and gives it the place that Cua's task names."""

    def __init__(self, task) -> None:
        self.task = task
        self.last: dict = {}

    def __call__(self, window: dict) -> bool:
        at = next(i for i, app in enumerate(self.task.apps()) if app.get("window") is window)
        proc, box = self.task.procs[at], window["bounds"]
        until, first, before = time.monotonic() + 90, 0.0, ""
        while time.monotonic() < until and proc.poll() is None:
            said = subprocess.run(["osascript", "-e", PLACE, str(proc.pid), window.get("title") or window["title_contains"],
                                   *(str(box[key]) for key in ("x", "y", "width", "height"))],
                                  capture_output=True, text=True, timeout=30)
            if said.stdout.startswith("placed "):
                # LibreOffice takes a size of its own while it loads. Done is when the window stays as asked, or as near as it goes.
                first = first or time.monotonic()
                size = [int(n) for n in said.stdout.split()[3:5]] == [box["width"], box["height"]]
                if said.stdout == before and (size or time.monotonic() - first > 4):
                    self.task.log.append(said.stdout.strip())
                    return True
                before = said.stdout
            self.last = {"windows": [{"title": t, "pid": proc.pid} for t in said.stdout.splitlines() if t],
                         "error": said.stderr.strip()[:200]}
            time.sleep(0.5)
        return False


def install(rb, idle: float | None) -> None:
    """Puts our launch and clean-up into Cua's runner. With `idle` no agent runs; the apps only stand there that long."""
    adapter = rb.cdb_adapter

    class Task(adapter.CdbTask):
        left_open: list[str] = []

        def __init__(self, *args, **kwargs) -> None:
            super().__init__(*args, **kwargs)
            self.before: dict[int, dict] = {}
            self.apps_before: set[str] = set()
            self.untiled: list[str] = []
            for app in self.descriptor["apps"]:
                if app["kind"] == "browser":
                    if not CHROMIUM.is_dir():
                        raise RuntimeError(f"{CHROMIUM} is missing; unpack {CHROMIUM_FROM} there")
                    # The switches keep it off the keychain, the local network and the notifications, whose questions would cover the screen.
                    app["command"] = [str(CHROMIUM / "Contents/MacOS/Chromium"), "--no-default-browser-check",
                                      "--use-mock-keychain", "--disable-features=MediaRouter,NativeNotifications,SystemNotifications", *app["command"][1:]]
                    app["env"] = {"GOOGLE_API_KEY": "no", "GOOGLE_DEFAULT_CLIENT_ID": "no", "GOOGLE_DEFAULT_CLIENT_SECRET": "no",
                                  **(app.get("env") or {})}

        def ours(self) -> dict[int, dict]:
            """Every process of this trial: what it started, their children, and task apps that an agent opened again."""
            table = processes()
            new = {pid: p for pid, p in table.items() if self.before.get(pid, {}).get("since") != p["since"]}
            folders = [adapter.electron_apps_root(), CHROMIUM, *INSTALLED]
            roots = {proc.pid for proc in self.procs}
            found = {pid for pid, p in new.items() if pid in roots or p["group"] in roots or inside(p["path"], folders)}
            while more := {pid for pid, p in new.items() if p["parent"] in found and pid not in found}:
                found |= more
            return {pid: new[pid] for pid in found}

        def reset(self) -> None:
            self.before = processes()
            type(self).left_open = []
            busy = [f"{p['path']} ({pid})" for pid, p in self.before.items()
                    if inside(p["path"], [adapter.electron_apps_root(), CHROMIUM, *INSTALLED])]
            if busy:
                raise RuntimeError(f"a task app is already open, and it may be somebody's work: {', '.join(busy[:3])}")
            if self.workspace.exists() and any(self.workspace.iterdir()) and not list(self.workspace.glob("*.workspace.json")):
                raise RuntimeError(f"{self.workspace} is not a workspace of this benchmark")
            for port in adapter.kill_policy(self.spec)[1]:
                with socket.socket() as probe:
                    if probe.connect_ex(("127.0.0.1", port)) == 0:
                        raise RuntimeError(f"port {port} is taken")
            subprocess.run(["defaults", "delete", GNUCASH_SETTINGS], capture_output=True)
            known = spaceman("rules", "list", "--json")
            for app in self.apps():
                bundle = BUNDLES.get(app["kind"]) or adapter.electron_bundle_id(adapter.app_display_name(app))
                if app["kind"] != "service" and bundle not in known:
                    spaceman("rules", "add", "--app", bundle, "--ignore")
                    self.untiled.append(bundle)
            self.apps_before = open_apps()
            super().reset()

        def start_apps(self, windows=None, *args, **kwargs) -> None:
            super().start_apps(Placer(self), *args, **kwargs)

        def stop_apps(self) -> None:
            for sign, patience in ((signal.SIGTERM, 4.0), (signal.SIGKILL, 4.0)):
                for pid in self.ours():
                    try:
                        os.kill(pid, sign)
                    except ProcessLookupError:
                        pass
                until = time.monotonic() + patience
                while time.monotonic() < until:
                    for proc in self.procs:
                        proc.poll()
                    if not self.ours():
                        break
                    time.sleep(0.2)
            for bundle in self.untiled:
                spaceman("rules", "remove", "--app", bundle)
            left = [f"{p['path']} ({pid})" for pid, p in self.ours().items()]
            type(self).left_open = left + sorted(open_apps() - self.apps_before - set(left))
            self.procs.clear()
            self.clean_workspace()
            (self.artifacts / "multi.log").write_text("\n".join([*self.log, f"left open: {self.left_open}"]) + "\n")

    adapter.CdbTask = Task

    if idle is not None:
        def nobody(argv, env, cwd, prompt, allowed, timeout, stream: Path, stderr: Path, *args, **kwargs) -> dict:
            stream.write_text('{"type": "system", "subtype": "init"}\n')
            stderr.write_text("")
            time.sleep(idle)
            return {"returncode": 0, "timed_out": False, "wall_s": idle, "result_seen": True, "elicitations": []}

        rb.claude_driver.run_claude = nobody


def left_open(rb) -> list[str]:
    return list(getattr(rb.cdb_adapter.CdbTask, "left_open", []))
