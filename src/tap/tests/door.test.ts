// Who gets an answer. A page in any browser of this computer can open our address, so each way in has a test.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { createServer, type IncomingMessage, type Server } from "node:http";
import { type AddressInfo, connect } from "node:net";
import type { Browser } from "../tap.ts";
import { free } from "./agent.ts";
import { guarded, serve } from "../tap.ts";

let PORT: number;
let evil: Server;
let chrome: Server;
let bad: number;
/** what the browser behind us was asked */
let asked: string[] = [];

const listen = (server: Server) =>
  new Promise<number>((ready) => server.listen(0, "127.0.0.1", () => ready((server.address() as AddressInfo).port)));

beforeAll(async () => {
  evil = createServer((_, res) => res.setHeader("content-type", "text/html").end("<script>evil</script>"));
  chrome = createServer((req, res) => {
    asked.push(`${req.method} ${req.url}`);
    res.setHeader("content-type", req.url!.startsWith("/json/c") ? "text/html" : "application/json").end("[]");
  });
  bad = await listen(evil);
  const http = `http://127.0.0.1:${await listen(chrome)}`;
  const browser = { http, ws: http.replace("http", "ws"), version: "x", startedByUs: true, inPage: true, contexts: new Map(), eye: { navigated: new Set(), opened: new Set(), tabs: async () => [] } } as unknown as Browser;
  const app = async () => false;
  PORT = await free();
  await serve({ port: PORT, browser: async () => browser, running: () => browser, app, hello: {}, fast: true, version: "0", known: "x", say() {} });
});
afterAll(() => {
  evil.close();
  chrome.close();
});

/** Asks byte by byte, so that nothing on the way makes the address right. */
const ask = (path: string, headers: Record<string, string> = {}, method = "GET") =>
  new Promise<string>((resolve) => {
    asked = [];
    let said = "";
    const line = connect(PORT, "127.0.0.1");
    line.on("data", (d) => (said += d)).on("close", () => resolve(said)).on("error", () => resolve(said));
    const all = { Host: `127.0.0.1:${PORT}`, Connection: "close", ...headers };
    line.write(`${method} ${path} HTTP/1.1\r\n${Object.entries(all).map(([k, v]) => `${k}: ${v}\r\n`).join("")}\r\n`);
  });
const status = (said: string) => Number(said.split(" ")[1]);

test("a path that names another computer gets nothing", async () => {
  const at = `127.0.0.1:${bad}`;
  for (const path of [
    `//${at}/p.html`,
    `///${at}/p.html`,
    `/\\${at}/p.html`,
    `\\\\${at}/p.html`,
    `/%2F${at}/p.html`,
    `/%2f%2f${at}/p.html`,
    `/%5C${at}/p.html`,
    `/%252F${at}/p.html`,
    `/json//${at}/p.html`,
    `/json/../../${at}`,
    `/json/..//${at}/p.html`,
    `/json/list/..%2F..%2F/${at}`,
    `http://${at}/p.html`,
    `http://${at}/json/list`,
    `@${at}/json`,
  ]) {
    const said = await ask(path);
    expect([path, status(said) >= 400]).toEqual([path, true]);
    expect(said).not.toContain("evil");
    expect(asked).toEqual([]);
  }
});

test("a browser gets no answer, with or without an Origin", async () => {
  const visit = { "Sec-Fetch-Site": "none", "Sec-Fetch-Mode": "navigate", "Sec-Fetch-Dest": "document" };
  for (const headers of [
    { Origin: "https://evil.example" },
    { Origin: "null" },
    { Host: "evil.example" },
    { "Sec-Fetch-Site": "cross-site" },
    { "Sec-Fetch-Site": "same-site" },
    { "Sec-Fetch-Site": "same-origin" },
    { "Sec-Fetch-Mode": "navigate" },
    { "Sec-Fetch-Dest": "iframe" },
    visit,
  ] as Record<string, string>[])
    for (const path of ["/json", "/json/list", "/json/version", "/json/new?about:blank", "/json/close/AB", "/json/activate/AB"]) {
      const said = await ask(path, headers);
      expect([headers, path, status(said)]).toEqual([headers, path, 403]);
      expect(asked).toEqual([]);
    }
  // The person may look at how things are; a page may not.
  expect(status(await ask("/paperhands", visit))).toBe(200);
  expect(status(await ask("/paperhands", { ...visit, "Sec-Fetch-Site": "cross-site" }))).toBe(403);
  // A typed address without the rest of the headers still changes nothing.
  expect(status(await ask("/json/close/AB", { "Sec-Fetch-Site": "none" }))).toBe(403);
});

test("only what tools ask for goes to the browser, and no answer can become a page", async () => {
  for (const path of ["/", "/index.html", "/devtools/inspector.html", "/json/other", "/json/close/", "/json/close/a/b", "/paperhands/x", "/jsonx"])
    expect([path, status(await ask(path))]).toEqual([path, 403]);
  for (const [path, method] of [["/json"], ["/json/"], ["/json/list"], ["/json/version/"], ["/json/protocol"], ["/json/close/AB-1"], ["/json/new?http://a.example//b?c=1", "PUT"]] as const) {
    // Node's own fetch says this much about itself.
    const said = await ask(path, { "Sec-Fetch-Mode": "cors" }, method);
    expect([path, status(said)]).toEqual([path, 200]);
    expect(asked).toEqual([`${method ?? "GET"} ${path}`]);
    expect(said.toLowerCase()).toContain("x-content-type-options: nosniff");
    expect(said.toLowerCase()).not.toContain("text/html");
  }
  expect(status(await ask("/json/version", { "Sec-Fetch-Site": "none", "Sec-Fetch-Mode": "no-cors", "Sec-Fetch-Dest": "empty" }))).toBe(200);
  expect(status(await ask("/json/list", {}, "POST"))).toBe(403);
  expect(status(await ask("/json/list", {}, "OPTIONS"))).toBe(403);
});

test("a line is only for programs too", async () => {
  const wants = { Connection: "Upgrade", Upgrade: "websocket", "Sec-WebSocket-Version": "13", "Sec-WebSocket-Key": "MDEyMzQ1Njc4OWFiY2RlZg==" };
  for (const path of [`//127.0.0.1:${bad}/`, "/devtools/page/../browser", "/devtools/page/", "/json", `/devtools/page/@127.0.0.1:${bad}`])
    expect([path, status(await ask(path, wants))]).toEqual([path, 403]);
  expect(status(await ask("/devtools/browser/x", { ...wants, Origin: "https://evil.example" }))).toBe(403);
  expect(status(await ask("/", { ...wants, Host: "evil.example" }))).toBe(403);
});

test("the address for containers needs its secret", () => {
  const token = "0123456789abcdef0123456789abcdef";
  const gate = guarded(token);
  const enter = (url: string, headers: object = {}) => gate({ url, headers: { host: "host.docker.internal:9334", ...headers } } as IncomingMessage);
  expect(enter(`/${token}/json/version`)).toEqual({ path: "/json/version", base: `host.docker.internal:9334/${token}` });
  expect(enter(`/${token}`)?.path).toBe("/");
  expect(enter(`/${token}//evil.example/`)?.path).toBe("//evil.example/");
  for (const url of ["/", "/json/version", `/${token.slice(1)}X/json`, `/${token}0/json`, `//${token}/json`]) expect(enter(url)).toBeUndefined();
  expect(enter(`/${token}/json`, { host: "evil.example" })).toBeUndefined();
  expect(enter(`/${token}/json`, { origin: "https://evil.example" })).toBeUndefined();
});

test("only a program ends us, never a page", async () => {
  const end = (headers: Record<string, string>, method = "PUT") => ask("/paperhands/end", headers, method);
  expect(await end({ "sec-fetch-site": "cross-site", "sec-fetch-mode": "no-cors" })).toStartWith("HTTP/1.1 403");
  expect(await end({ origin: "https://example.com" })).toStartWith("HTTP/1.1 403");
  expect(await end({ Host: "evil.example" })).toStartWith("HTTP/1.1 403");
  expect(await end({}, "GET")).toStartWith("HTTP/1.1 403");
  expect(await end({})).toStartWith("HTTP/1.1 200");
});
