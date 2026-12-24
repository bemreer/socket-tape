// Drives the built extension in a real Chromium: record, kill the backend, replay.
import { cp, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, type BrowserContext, type Page } from "playwright-core";
import { afterAll, beforeAll, expect, test } from "vitest";
import { WebSocketServer } from "ws";

let web: Server, backend: WebSocketServer, browser: BrowserContext, app: Page, popup: Page;

beforeAll(async () => {
  const html = await readFile("demo/index.html");
  web = createServer((_q, r) => r.setHeader("content-type", "text/html").end(html)).listen(8080);
  backend = new WebSocketServer({ port: 8081 });
  backend.on("connection", (socket) => {
    let seq = 0;
    const timer = setInterval(() => socket.send(JSON.stringify({ type: "price", seq: ++seq, price: seq })), 50);
    socket.on("close", () => clearInterval(timer));
  });

  // Clicking the toolbar icon grants activeTab, which automation cannot do.
  // The test copy asks for host access instead; the shipped manifest does not.
  const dir = join(await mkdtemp(join(tmpdir(), "socket-tape-")), "ext");
  await cp("dist", dir, { recursive: true });
  const manifest = JSON.parse(await readFile(join(dir, "manifest.json"), "utf8"));
  await writeFile(join(dir, "manifest.json"), JSON.stringify({ ...manifest, host_permissions: ["<all_urls>"] }));

  browser = await chromium.launchPersistentContext("", {
    executablePath: process.env.CHROME_PATH,
    channel: process.env.CHROME_PATH ? undefined : "chromium",
    args: [`--disable-extensions-except=${dir}`, `--load-extension=${dir}`],
  });
  app = await browser.newPage();
  await app.goto("http://localhost:8080");

  const probe = await browser.newPage();
  await probe.goto("chrome://extensions");
  const id = await probe.evaluate(
    () => new Promise<string>((done) => (globalThis as any).chrome.developerPrivate.getExtensionsInfo({}, (all: any[]) => done(all.find((x) => x.name === "Socket Tape").id))),
  );
  await probe.close();

  popup = await browser.newPage();
  await popup.setViewportSize({ width: 300, height: 260 });
  await popup.addInitScript(() => {
    const original = chrome.tabs.query.bind(chrome.tabs);
    (chrome.tabs as any).query = () => original({ url: "http://localhost:8080/*" });
  });
  await popup.goto(`chrome-extension://${id}/popup.html`);
}, 60_000);

afterAll(async () => {
  await browser?.close();
  web?.close();
  backend?.close();
});

const received = () => app.evaluate(() => (window as any).received as string[]);
const shot = (name: string) => (process.env.SHOTS ? popup.screenshot({ path: `${process.env.SHOTS}/${name}.png` }) : undefined);

test("records, then replays the same messages with the backend down", async () => {
  expect(await app.evaluate(() => WebSocket.toString())).toContain("[native code]");

  await popup.click("#record");
  await popup.waitForSelector('body[data-mode="record"]');
  await app.waitForFunction(() => (window as any).received?.length >= 20);
  await popup.waitForTimeout(500);
  await shot("record");
  await popup.click("#record");
  await popup.waitForSelector('body[data-mode="idle"]');
  await shot("idle");

  const [download] = await Promise.all([popup.waitForEvent("download"), popup.click("#export")]);
  const file = await download.path();
  const tape = JSON.parse(await readFile(file, "utf8"));
  const expected = tape.connections[0].events.filter((e: any) => e.type === "in").map((e: any) => e.data);
  expect(expected.length).toBeGreaterThanOrEqual(20);
  expect(tape.connections[0].events.some((e: any) => e.type === "out" && e.data === "subscribe")).toBe(true);

  for (const client of backend.clients) client.terminate();
  await new Promise((done) => backend.close(done));
  await app.reload();
  await app.waitForFunction(() => document.getElementById("state")!.textContent === "disconnected");

  await popup.evaluate(() => chrome.storage.local.clear());
  await popup.reload();
  await popup.setInputFiles("#file", { name: "tape.json", mimeType: "application/json", buffer: await readFile(file) });
  await popup.waitForSelector("#replay:not([disabled])");

  await popup.click("#replay");
  await popup.waitForSelector('body[data-mode="replay"]');
  await popup.click("#pause");
  await popup.waitForFunction(() => document.getElementById("pause")!.textContent === "Resume");
  const held = (await received()).length;
  await app.waitForTimeout(400);
  expect((await received()).length).toBe(held);
  expect(held).toBeLessThan(expected.length);
  await shot("replay");

  await popup.click('[data-speed="5"]');
  await popup.click("#pause");
  await app.waitForFunction((n) => (window as any).received.length >= n, expected.length);
  expect(await received()).toEqual(expected);
  expect(await app.textContent("#state")).toBe("connected");

  await popup.click("#replay");
  await popup.waitForSelector('body[data-mode="idle"]');
  await app.waitForFunction(() => document.getElementById("state")?.textContent === "disconnected");
  expect(await app.evaluate(() => WebSocket.toString())).toContain("[native code]");
}, 60_000);
