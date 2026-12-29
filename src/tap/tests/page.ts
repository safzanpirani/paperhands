// A page with everything that a hand can do. It writes down every input that it gets.
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

const style = `<style>
  body { font: 16px system-ui; margin: 0; padding: 24px; background: #f4f1ea; color: #222 }
  button, input[type=text], textarea, select { font: inherit; padding: 8px 14px }
  ul { height: 120px; width: 260px; overflow: auto; background: #fff; margin: 0; padding: 0; list-style: none }
  li { padding: 8px 14px; border-bottom: 1px solid #ddd }
  #track { position: relative; width: 420px; height: 60px; background: #fff }
  #knob { position: absolute; left: 0; top: 0; width: 60px; height: 60px; background: #2a6; cursor: grab; touch-action: none }
  #card, #bin { display: inline-block; width: 120px; height: 60px; background: #fc6 } #bin { background: #ccc; margin-left: 160px }
  iframe { border: 3px solid #999; width: 320px; height: 110px }
</style>`;
const script = `<script>
  const seen = globalThis.seen = [];
  for (const kind of ["mousedown", "click", "input", "change", "wheel", "drop", "touchstart"])
    addEventListener(kind, (e) => {
      const name = e.target.id || e.target.tagName;
      const r = e.target.getBoundingClientRect?.();
      seen.push({ kind, name, time: Date.now(), trusted: e.isTrusted, value: e.target.value, x: e.screenX, y: e.screenY,
        box: r && e.clientX !== undefined && [e.screenX - e.clientX + r.x, e.screenY - e.clientY + r.y, r.width, r.height] });
      if (top !== window) top.postMessage(seen.at(-1), "*");
    }, true);
  if (top === window) addEventListener("message", (e) => seen.push({ ...e.data, name: "frame " + e.data.name }));
</script>`;

const main = (frame: string) => `<!doctype html><title>Things to do</title>${style}${script}
<h1>Things to do</h1>
<p><button id="go">Press me</button> <label><input type="checkbox" id="tick"> Agree</label>
<select id="pick" aria-label="Paper"><option>A3</option><option>A4</option><option>A5</option></select></p>
<p><input type="date" id="day" aria-label="Day"> <input type="range" id="size" aria-label="Size" min="0" max="10" value="1"></p>
<p><input type="text" id="name" aria-label="Name"> <textarea id="note" aria-label="Note" rows="1"></textarea></p>
<div id="shade"></div>
<ul id="list">${Array.from({ length: 40 }, (_, i) => `<li>Row ${i + 1}</li>`).join("")}</ul>
<div id="track"><div id="knob"></div></div>
<p><span id="card" draggable="true">Card</span><span id="bin">Bin</span></p>
<iframe src="${frame}/inner" title="Inner"></iframe> <iframe src="/inner" title="Near"></iframe>
<p><a id="tab" href="/second" target="_blank">New tab</a></p>
<div style="height: 1400px"></div><button id="deep">Far down</button>
<script>
  knob.onpointerdown = (e) => knob.setPointerCapture(e.pointerId);
  knob.onpointermove = (e) => { if (e.buttons) { const x = e.clientX - track.getBoundingClientRect().x - 30; knob.style.left = Math.max(0, Math.min(360, x)) + "px"; } };
  card.ondragstart = (e) => e.dataTransfer.setData("text/plain", "card");
  bin.ondragover = (e) => e.preventDefault();
  bin.ondrop = (e) => { e.preventDefault(); bin.textContent = "Got " + e.dataTransfer.getData("text/plain"); };
  shade.attachShadow({ mode: "open" }).innerHTML = "<input aria-label=Shade>";
  go.onclick = () => go.textContent = "Pressed";
</script>`;
const inner = `<!doctype html><title>Inner</title>${style}${script}<button id="in">Inside</button> <input type="text" id="word" aria-label="Word">`;
const second = `<!doctype html><title>Second</title>${style}${script}<h1>Second page</h1><button id="back">Done</button>`;

/** Serves the page. The first frame comes from another site, so that it gets a process of its own. */
export async function open() {
  const server = createServer((req, res) => {
    res.setHeader("content-type", "text/html; charset=utf-8");
    const { port } = server.address() as AddressInfo;
    const pages: Record<string, string> = { "/": main(`http://localhost:${port}`), "/inner": inner, "/second": second };
    res.statusCode = pages[req.url!] ? 200 : 404;
    res.end(pages[req.url!] ?? "");
  });
  await new Promise<void>((ready) => server.listen(0, ready));
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}/`, close: () => server.close() };
}

if (import.meta.main) console.log((await open()).url);
