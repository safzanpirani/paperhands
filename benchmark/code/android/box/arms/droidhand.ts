// droidhand's own protocol as one MCP tool. droidhand ships no MCP server: agents get its skill and the command
// `droidhand call --text --op -`. This gives them the same: the skill is the description, the request the argument.
import { readFileSync } from "node:fs";
import { serve } from "./mcp_stdio.ts";
const skill = readFileSync(process.env.DROIDHAND_SKILL!, "utf8").replace(/^---[\s\S]*?---\s*/, "");
const picture = "/tmp/droidhand-capture.jpg";
await serve("droidhand", process.env.DROIDHAND_VERSION ?? "", [{
  name: "droidhand_call",
  description: "Runs `droidhand call --text --op -` with `request` as the JSON on stdin, and returns what it prints. With a `capture` request the picture comes back too.\n\n" + skill,
  inputSchema: { type: "object", properties: { request: { type: "object", description: "The JSON request, such as {\"method\":\"observe\"}", additionalProperties: true } }, required: ["request"] },
  async run({ request }) {
    if (typeof request === "string") request = JSON.parse(request);
    const image = request.method === "capture" || request.capture === true;
    const p = Bun.spawn(["droidhand", "call", "--text", "--op", "-", ...(image ? ["--out-body", picture] : [])], { stdin: new Blob([JSON.stringify(request)]), stdout: "pipe", stderr: "pipe" });
    const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
    const content: any[] = [{ type: "text", text: [out, err].filter(Boolean).join("\n").trim() || "(no output)" }];
    if (image && code === 0) content.push({ type: "image", data: readFileSync(picture).toString("base64"), mimeType: "image/jpeg" });
    return { content, isError: code !== 0 };
  },
}]);
