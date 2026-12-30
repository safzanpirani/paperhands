"""The tools under test: how each one's MCP server starts on the Windows machine, and what it ships for the agent."""

import os
from dataclasses import dataclass, field
from pathlib import Path

CACHE = Path(os.environ.get("HANDBENCH_CACHE", Path.home() / ".cache/cu-bench"))
BENCH = CACHE / "cua/libs/cua-driver-bench/automated-eval/macos_bench"
CUA = "C:/Users/dev/AppData/Local/Programs/Cua/cua-driver/bin/cua-driver.exe"
AGENT_DESKTOP = "C:/bench/ad/node_modules/agent-desktop/bin/agent-desktop-win32-x64.exe"
WINDOWS_MCP = "C:/bench/wm/Scripts/windows-mcp.exe"


@dataclass
class Tool:
    name: str
    server: str
    argv: list[str]
    version: list[str]
    env: dict[str, str] = field(default_factory=dict)
    skill: Path | None = None  # copied to .claude/skills/<name> of the agent's folder, when the maker ships one
    deny: str = ""  # tools that run code or touch files outside the GUI
    foreground: list[str] = field(default_factory=list)  # added when the agent may take the front and the mouse
    admin: bool = False  # the server runs with administrator rights


TOOLS = {t.name: t for t in [
    # omp's `computer` tool over winhand (computer-mcp.ts). Only administrators may read the daemon's key, so its client
    # runs as one, as it does over fleet's SSH.
    Tool("winhand", "computer", ["C:/bench/bun/bun.exe", "C:/bench/box/computer-mcp.js"],
         ["C:/ProgramData/winhand/winhand.exe", "version"], admin=True),
    # The installed release with its default MCP tools. "--foreground" allows focus, the real mouse and screen crops.
    Tool("cua-driver", "cua", [CUA, "mcp"], [CUA, "--version"], skill=CACHE / "windows/cua-skill/cua-driver-rs-v0.88.2-skills",
         foreground=["--foreground"]),
    # Its own MCP server. The skill is what `agent-desktop skills get` prints for "desktop" and "windows". Hover and other
    # uses of the real mouse are refused without `--headed`, so the foreground condition gets it.
    Tool("agent-desktop", "agentdesktop", [AGENT_DESKTOP, "mcp"], [AGENT_DESKTOP, "--version"],
         skill=CACHE / "windows/ad-skill", foreground=["--headed"]),
    Tool("windows-mcp", "windowsmcp", [WINDOWS_MCP, "serve"], ["C:/bench/wm/Scripts/python.exe", "-c",
         "from importlib.metadata import version; print(version('windows-mcp'))"], env={"ANONYMIZED_TELEMETRY": "false"},
         deny=",".join(f"mcp__windowsmcp__{n}" for n in ("PowerShell", "FileSystem", "Registry", "Process", "Scrape"))),
]}
