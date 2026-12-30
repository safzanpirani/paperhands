"""Speed without a model: 20 rounds of read, tap, type, read through each tool's own MCP server, inside the machine.

A note is open in Markor. The tool reads the screen, taps the text, types a line and reads again. Then the app is left, which makes it
save, and the file says what really landed. One JSON line per round on stdout."""
import json, re, subprocess, sys, time

NOTE = "/sdcard/Documents/speed.md"
TEXTS = ["plain words {n}", "Zoë Müller-Åström {n}", "5 < 6 & \"quoted\" $HOME {n}", "Đorđević №{n} (Malmö)", "50% off; it's {n}!"]
EDIT = "document__fragment__edit__highlighting_editor"


def adb(cmd): return subprocess.run(["adb", "shell", cmd], capture_output=True, text=True, timeout=30).stdout


class Server:
    def __init__(self, arm):
        self.p = subprocess.Popen(["sh", "/data/home/hb/arm.sh", arm], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True)
        self.n = 0
        self.ask("initialize", {"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "speed", "version": "1"}})
        self.p.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n')

    def ask(self, method, params):
        self.n += 1
        self.p.stdin.write(json.dumps({"jsonrpc": "2.0", "id": self.n, "method": method, "params": params}) + "\n"); self.p.stdin.flush()
        while True:
            r = json.loads(self.p.stdout.readline())
            if r.get("id") == self.n: return r["result"]

    def call(self, tool, **args):
        began = time.time()
        r = self.ask("tools/call", {"name": tool, "arguments": args})
        text = "\n".join(c.get("text", "") for c in r["content"])
        return text, round((time.time() - began) * 1000), bool(r.get("isError"))


def first(pattern, text):
    m = re.search(pattern, text)
    if not m: raise LookupError(f"no {pattern} in {text[:300]!r}")
    return m


def middle(text):
    """The middle of the editor in mobilerun's listing."""
    b = [int(x) for x in first(EDIT + r'.*?\((\d+),(\d+),(\d+),(\d+)\)', text).groups()]
    return {"x": (b[0] + b[2]) // 2, "y": (b[1] + b[3]) // 2}


HAND = lambda *steps: {"method": "batch", "observe": True, "steps": list(steps)}
TOOLS = {
    "computer": dict(read=lambda s: s.call("computer", host="phone"),
                     tap=lambda s, seen: s.call("computer", host="phone", actions=[{"do": "click", "on": int(first(r"(\d+) Edit #" + EDIT, seen)[1])}]),
                     type=lambda s, t: s.call("computer", host="phone", actions=[{"do": "type", "text": t}])),
    "droidhand": dict(read=lambda s: s.call("droidhand_call", request={"method": "observe"}),
                      tap=lambda s, seen: s.call("droidhand_call", request=HAND({"step": "act", "target": {"by": "token", "token": first(r"\[(s\w+:\d+)\] Edit #" + EDIT, seen)[1]}, "kind": {"action": "invoke"}})),
                      type=lambda s, t: s.call("droidhand_call", request=HAND({"step": "act", "kind": {"action": "type_text", "text": t}}))),
    "mobile-mcp": dict(read=lambda s: s.call("mobile_list_elements_on_screen", device="emulator-5554"),
                       tap=lambda s, seen: s.call("mobile_click_on_screen_at_coordinates", device="emulator-5554", ref=first(r"(@e\d+) [^\n]*" + EDIT, seen)[1]),
                       type=lambda s, t: s.call("mobile_type_keys", device="emulator-5554", text=t, submit=False)),
    "agent-device": dict(begin=lambda s: s.call("open", app="net.gsantner.markor", platform="android"),
                         read=lambda s: s.call("snapshot", interactiveOnly=True),
                         tap=lambda s, seen: s.call("press", ref=first(r"(@e[\w-]+) \[[^\n]*editable", seen)[1]),
                         type=lambda s, t: s.call("type", text=t)),
    "mobilerun": dict(read=lambda s: s.call("ui"), tap=lambda s, seen: s.call("tap", **middle(seen)), type=lambda s, t: s.call("type", text=t)),
}


def main(arms, rounds=20):
    for arm in arms:
        how = TOOLS[arm.replace("-fix", "")]
        subprocess.run(["sh", "/data/home/hb/reset.sh", arm], capture_output=True)
        server = Server(arm)
        if "begin" in how: how["begin"](server)
        for i in range(rounds):
            text = TEXTS[i % len(TEXTS)].format(n=i + 10)
            row = dict(tool=arm, round=i, text=text, error=None)
            try:
                adb(f"am force-stop net.gsantner.markor; printf '' > {NOTE}; am start -W -a android.intent.action.VIEW -t text/plain -d file://{NOTE} -n net.gsantner.markor/net.gsantner.markor.activity.DocumentActivity")
                time.sleep(1.2)
                seen, row["read_ms"], bad1 = how["read"](server)
                row["read_chars"] = len(seen)
                said, row["tap_ms"], bad2 = how["tap"](server, seen)
                wrote, row["type_ms"], bad3 = how["type"](server, text)
                again, row["read_again_ms"], bad4 = how["read"](server)
                row["round_ms"] = row["read_ms"] + row["tap_ms"] + row["type_ms"] + row["read_again_ms"]
                row["chars"] = len(seen) + len(said) + len(wrote) + len(again)
                if bad1 or bad2 or bad3 or bad4: row["error"] = (wrote if bad3 else said if bad2 else seen)[:300]
                row["seen_again"] = text in again.replace('\\"', '"')
            except Exception as e: row["error"] = f"{type(e).__name__}: {e}"[:400]
            adb("input keyevent HOME"); time.sleep(0.8)
            row["landed"] = adb(f"cat {NOTE}").strip("\n"); row["exact"] = row["landed"] == text
            print(json.dumps(row, ensure_ascii=False), flush=True)
        server.p.stdin.close(); server.p.wait(10)


if __name__ == "__main__": main(sys.argv[2:] or list(TOOLS), int(sys.argv[1]) if len(sys.argv) > 1 else 20)
