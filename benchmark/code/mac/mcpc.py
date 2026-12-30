"""A small MCP client over stdio, for measuring tools without a model."""

import json
import os
import select
import subprocess
import time


class Mcp:
    def __init__(self, entry: dict):
        self.proc = subprocess.Popen(
            [entry["command"], *entry.get("args", [])],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            env={**os.environ, **entry.get("env", {})},
            bufsize=0,
        )
        self.id = 0
        self.rest = b""
        self.request("initialize", {"protocolVersion": "2025-03-26", "capabilities": {},
                                    "clientInfo": {"name": "handbench", "version": "1"}})
        self.send({"jsonrpc": "2.0", "method": "notifications/initialized"})

    def send(self, message: dict) -> None:
        self.proc.stdin.write((json.dumps(message) + "\n").encode())

    def line(self, timeout: float) -> dict:
        deadline = time.monotonic() + timeout
        while b"\n" not in self.rest:
            left = deadline - time.monotonic()
            if left <= 0 or not select.select([self.proc.stdout], [], [], left)[0]:
                raise TimeoutError("no answer from the tool")
            piece = os.read(self.proc.stdout.fileno(), 1 << 16)
            if not piece:
                raise RuntimeError("the tool ended")
            self.rest += piece
        first, self.rest = self.rest.split(b"\n", 1)
        return json.loads(first) if first.strip() else {}

    def request(self, method: str, params: dict | None = None, timeout: float = 60) -> dict:
        self.id += 1
        self.send({"jsonrpc": "2.0", "id": self.id, "method": method, "params": params or {}})
        while True:
            message = self.line(timeout)
            if message.get("id") == self.id and "method" not in message:
                if "error" in message:
                    raise RuntimeError(json.dumps(message["error"])[:500])
                return message["result"]

    def tools(self) -> list[dict]:
        return self.request("tools/list")["tools"]

    def call(self, name: str, arguments: dict, timeout: float = 60) -> tuple[str, bool, float, int]:
        """The text, whether it failed, the milliseconds and the number of pictures."""
        start = time.perf_counter()
        result = self.request("tools/call", {"name": name, "arguments": arguments}, timeout)
        ms = (time.perf_counter() - start) * 1000
        parts = result.get("content", [])
        text = "\n".join(p.get("text", "") for p in parts if p.get("type") == "text")
        return text, bool(result.get("isError")), ms, sum(p.get("type") == "image" for p in parts)

    def close(self) -> None:
        self.proc.stdin.close()
        try:
            self.proc.wait(5)
        except subprocess.TimeoutExpired:
            self.proc.kill()
            self.proc.wait()
