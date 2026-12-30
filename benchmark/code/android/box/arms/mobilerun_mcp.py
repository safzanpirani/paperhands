"""mobilerun's local device library (mobilerun-core, ADB with its Portal app) as an MCP server.

Mobilerun's own MCP server drives its paid cloud phones only. For local phones it ships a harness for coding agents:
the library plus platforms/android/GUIDE.md. This gives the agent that library's documented helpers one to one,
with the guide's text on them as the server's instructions."""
import asyncio, base64, json, re
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import mobilerun
from mcp.server.fastmcp import FastMCP, Image
from mobilerun.core.screen import ScreenOptions, ScreenProvider
from mobilerun_core import Mobilerun
from mobilerun_core.local.devices import LocalDevices
from mobilerun_core.models.elements import Element

guide = (Path(mobilerun.__file__).parent / "assets/skills/mobile-harness/platforms/android/GUIDE.md").read_text()
helpers = guide[guide.index("## Common Helpers"):guide.index("## Capability Classification")]
rules = re.search(r"^## [^\n]*(?:Observe|Rules|Loop|Acting)[^\n]*\n.*?(?=^## |\Z)", guide, re.S | re.M | re.I)
mcp = FastMCP("mobilerun", instructions="Controls one Android phone. `device.X(...)` in this guide is the tool `X`.\n\n" + helpers + (rules.group(0) if rules else ""))
_device = _screen = None
# The library's blocking device must not be used on the thread of the server's event loop.
_hand = ThreadPoolExecutor(max_workers=1)


def device():
    global _device
    if _device is None: _device = Mobilerun().connect("emulator-5554", backend="local-android-adb")
    return _device


async def by_hand(work):
    return await asyncio.get_running_loop().run_in_executor(_hand, work)


def show(value):
    if value is None: return "ok"
    if isinstance(value, Element):
        return json.dumps({k: v for k in ("text", "desc", "content_description", "resource_id", "class_name", "bounds", "offscreen", "hidden", "checked", "enabled") if (v := getattr(value, k, None)) not in (None, "")}, default=str, ensure_ascii=False)
    if isinstance(value, list): return "\n".join(show(v) for v in value) or "(none)"
    return value if isinstance(value, str) else str(value)


@mcp.tool()
async def ui() -> str:
    """Reads the screen: the UI elements with class, resource id, text and bounds (x1,y1,x2,y2), as `mobilerun device screen ui` prints them."""
    global _screen
    if _screen is None: _screen = ScreenProvider(await LocalDevices().get("emulator-5554"), options=ScreenOptions(detail="concise"))
    return (await _screen.observe()).ui.formatted_text


@mcp.tool()
async def screenshot() -> Image:
    """A picture of the screen, in the same pixels as the bounds and tap coordinates."""
    data = await by_hand(lambda: device().screenshot())
    return Image(data=base64.b64decode(data.split(",", 1)[-1]), format="png")


def expose(name, params, doc):
    scope = {}
    exec(f"async def {name}({params}) -> str:\n  a = {{k: v for k, v in locals().items() if v is not None}}\n"
         f"  return await _by_hand(lambda: _show(getattr(_device(), {name!r})(**a)))", {"_show": show, "_device": device, "_by_hand": by_hand}, scope)
    scope[name].__doc__ = doc
    mcp.tool()(scope[name])


expose("start_app", "app_id: str", "Starts an app by its package name.")
expose("stop_app", "app_id: str", "Stops an app.")
expose("list_apps", "include_system_apps: bool = False", "Lists installed apps with their package names.")
expose("current_app_id", "", "The package in the foreground.")
expose("tap", "x: int, y: int", "Taps at screen coordinates.")
expose("tap_text", "text: str", "Taps the first on-screen match across text, description, resource id and accessibility identifier.")
expose("long_press", "x: int, y: int, ms: int = 800", "Presses long at screen coordinates.")
expose("swipe", "x1: int, y1: int, x2: int, y2: int, ms: int = 300", "Swipes or drags from one point to another.")
expose("scroll", "direction: str, distance: float = 0.5, verify: bool = False", "Scrolls content-relative; down reveals rows below.")
expose("scroll_until", "text: str = None, text_contains: str = None, any_contains: str = None, resource_id: str = None, direction: str = 'down', max_swipes: int = 10", "Scrolls until a match is on the screen and returns it.")
expose("find_nodes", "text: str = None, desc: str = None, resource_id: str = None, text_contains: str = None, desc_contains: str = None, any_contains: str = None", "Finds elements in a fresh reading of the screen.")
expose("type", "text: str, clear: bool = False", "Types into the focused field; clear empties it first.")
expose("clear_input", "", "Clears the focused field.")
expose("key", "name_or_code: str", "Presses a key: back, home, enter, delete, tab, ...")
expose("get_clipboard", "", "Reads the clipboard.")
expose("set_clipboard", "value: str", "Sets the clipboard.")
expose("open_deep_link", "deep_link: str", "Opens a link.")
expose("wait_for_text", "text: str, timeout: float = 10.0", "Waits until a text is there.")
expose("wait_for_idle", "timeout: float = 5.0", "Waits until the screen stands still.")
mcp.run()
