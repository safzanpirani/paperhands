"""The tools under test: how each one is started as an MCP server, and what it ships for the agent."""

import os
import subprocess
from dataclasses import dataclass
from pathlib import Path

HOME = Path.home()
CACHE = Path(os.environ.get("HANDBENCH_CACHE", HOME / ".cache/cu-bench"))
FLEET = Path(os.environ.get("HANDBENCH_FLEET", HOME / "checkouts/handbench-fleet"))
# Set both to measure a changed build that runs beside the installed one: MACHAND_SOCKET and MACHAND_BIN.
SOCKET = os.environ.get("MACHAND_SOCKET", "")
MACHAND = os.environ.get("MACHAND_BIN", str(HOME / ".local/bin/machand"))
CUA = CACHE / "dl/cua/cua-driver-rs-0.88.1-darwin-arm64/CuaDriver.app/Contents/MacOS/cua-driver"
CUA_SKILL = CACHE / "dl/cua/cua-driver-rs-v0.88.1-skills"
CUA_SOCKET = "/tmp/handbench-cua.sock"
HUSH = CACHE / "dl/hush/hush"
BENCH = CACHE / "cua/libs/cua-driver-bench/automated-eval/macos_bench"
PATH = f"{HOME}/.bun/bin:{HOME}/.local/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin"


@dataclass
class Tool:
    name: str
    server: str
    entry: dict
    version: list[str]
    skill: Path | None = None  # copied to .claude/skills/<name> of the agent's folder, when the maker ships one
    deny: str = ""  # tools that run code outside the GUI

    def read_version(self) -> str:
        done = subprocess.run(self.version, capture_output=True, text=True, timeout=20, env={**os.environ, "PATH": f"{HOME}/.nvm/versions/node/v22.23.4/bin:{PATH}"})
        return done.stdout.strip().split("\n")[0]


def stdio(command: Path | str, *args: str, **env: str) -> dict:
    return {"type": "stdio", "command": str(command), "args": list(args), "env": {"PATH": PATH, "HOME": str(HOME), **env}}


# Its maker's switch for tasks that may take the front. It works only in a runtime of the MCP process itself.
CUA_FOREGROUND = stdio(CUA, "mcp", "--direct", "--foreground", CUA_DRIVER_RS_TELEMETRY_ENABLED="0",
                       CUA_DRIVER_ALLOW_CAPTURE_CONSENT_ALERT="1", CUA_DRIVER_RS_PERMISSIONS_GATE="0")


def all_tools() -> dict[str, Tool]:
    hush_tmp = CACHE / "hush-tmp"
    hush_tmp.mkdir(parents=True, exist_ok=True)
    tools = [
        # The `computer` tool, as agents get it, over the installed machand.
        Tool("machand", "computer", stdio(HOME / ".bun/bin/bun", "run", str(FLEET / "src/cli.ts"), "mcp", "cu",
                                             **({"MACHAND_SOCKET": SOCKET} if SOCKET else {})),
             [MACHAND, "version"],
             # omp shows its agents only the `computer` tool of this server.
             deny=",".join(f"mcp__computer__cu_{n}" for n in "batch click key observe scroll set shot type wait windows".split())),
        Tool("cua-driver", "cua", stdio(CUA, "mcp", "--socket", CUA_SOCKET, CUA_DRIVER_RS_TELEMETRY_ENABLED="0"),
             [str(CUA), "--version"], skill=CUA_SKILL),
        Tool("hush", "hush", stdio(HUSH, "mcp", TMPDIR=str(hush_tmp)), [str(HUSH), "--version"],
             skill=CACHE / "hush/skills/hush", deny="mcp__hush__script"),
        # Cua's own adapter: one MCP tool for each command, with Vercel's skill text as instructions.
        Tool("agent-desktop", "agentdesktop",
             stdio("/opt/homebrew/bin/python3", str(BENCH / "tools/agent_desktop/ad_mcp.py"),
                   AD_BIN=str(HOME / ".nvm/versions/node/v22.23.4/bin/agent-desktop"), AD_HEADED="agent",
                   AGENT_DESKTOP_TELEMETRY="0", PATH=f"{HOME}/.nvm/versions/node/v22.23.4/bin:{PATH}"),
             [str(HOME / ".nvm/versions/node/v22.23.4/bin/agent-desktop"), "--version"]),
    ]
    return {tool.name: tool for tool in tools}
