import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { Player } from "../src/replay";
import { fromBase64, parseTape, toBase64, type Tape, type TapeEvent } from "../src/tape";

const tapeOf = (...connections: TapeEvent[][]): Tape => ({
  version: 1, recordedAt: "2026-01-01T00:00:00Z", pageUrl: "http://x/",
  connections: connections.map((events) => ({ url: "ws://x/feed?token=old", protocol: "", events })),
});
const message = (t: number, data: string): TapeEvent => ({ t, type: "in", data });

function play(tape: Tape) {
  const player = new Player();
  const Socket = player.createSocketClass();
  player.load(tape);
  const connect = () => {
    const socket = new Socket("ws://x/feed?token=new");
    const got: string[] = [];
    socket.onmessage = (e) => got.push(e.data);
    return { socket, got };
  };
  return { player, connect };
}

beforeEach(() => {
  vi.useFakeTimers();
  // Node has no CloseEvent in some versions.
  globalThis.CloseEvent ??= class extends Event {
    code; reason; wasClean;
    constructor(type: string, init: CloseEventInit) {
      super(type);
      this.code = init.code; this.reason = init.reason; this.wasClean = init.wasClean;
    }
  } as unknown as typeof CloseEvent;
});
afterEach(() => vi.useRealTimers());

test("delivers messages in order at the recorded times, ignoring the query string", async () => {
  const { connect } = play(tapeOf([{ t: 5, type: "open" }, message(100, "a"), { t: 150, type: "out", data: "x" }, message(200, "b")]));
  const { socket, got } = connect();
  await vi.advanceTimersByTimeAsync(50);
  expect(socket.readyState).toBe(1);
  await vi.advanceTimersByTimeAsync(60);
  expect(got).toEqual(["a"]);
  await vi.advanceTimersByTimeAsync(100);
  expect(got).toEqual(["a", "b"]);
});

test("pause holds messages and 5x shortens the gaps", async () => {
  const { player, connect } = play(tapeOf([{ t: 0, type: "open" }, message(1000, "a"), message(2000, "b")]));
  const { got } = connect();
  await vi.advanceTimersByTimeAsync(500);
  player.clock.setPaused(true);
  await vi.advanceTimersByTimeAsync(10_000);
  expect(got).toEqual([]);
  player.clock.setPaused(false);
  player.clock.setSpeed(5);
  await vi.advanceTimersByTimeAsync(110);
  expect(got).toEqual(["a"]);
  await vi.advanceTimersByTimeAsync(200);
  expect(got).toEqual(["a", "b"]);
});

test("pausing inside a handler stops a burst", async () => {
  const { player, connect } = play(tapeOf([{ t: 0, type: "open" }, message(10, "a"), message(10, "b")]));
  const { socket, got } = connect();
  socket.addEventListener("message", () => player.clock.setPaused(true), { once: true });
  await vi.advanceTimersByTimeAsync(100);
  expect(got).toEqual(["a"]);
  player.clock.setPaused(false);
  await vi.advanceTimersByTimeAsync(20);
  expect(got).toEqual(["a", "b"]);
});

test("keeps up with 5000 messages per second", async () => {
  const events: TapeEvent[] = [{ t: 0, type: "open" }];
  for (let i = 0; i < 5000; i++) events.push(message(i / 5, String(i)));
  const { got } = await (async () => {
    const c = play(tapeOf(events)).connect();
    await vi.advanceTimersByTimeAsync(1010);
    return c;
  })();
  expect(got).toHaveLength(5000);
  expect(got.at(-1)).toBe("4999");
});

test("a reconnect gets the next recording, then is refused", async () => {
  const closed: TapeEvent = { t: 20, type: "close", code: 1011, reason: "boom", wasClean: true };
  const { connect } = play(tapeOf([{ t: 0, type: "open" }, message(10, "first"), closed], [{ t: 0, type: "open" }, message(10, "second")]));
  const one = connect();
  const codes: number[] = [];
  one.socket.onclose = (e) => codes.push(e.code);
  await vi.advanceTimersByTimeAsync(50);
  const two = connect();
  await vi.advanceTimersByTimeAsync(50);
  vi.spyOn(console, "warn").mockImplementation(() => {});
  const three = connect();
  three.socket.onclose = (e) => codes.push(e.code);
  await vi.advanceTimersByTimeAsync(50);
  expect([one.got, two.got, three.got]).toEqual([["first"], ["second"], []]);
  expect(codes).toEqual([1011, 1006]);
});

test("close() by the page stops delivery", async () => {
  const { connect } = play(tapeOf([{ t: 0, type: "open" }, message(10, "a"), message(10, "b")]));
  const { socket, got } = connect();
  socket.addEventListener("message", () => socket.close());
  await vi.advanceTimersByTimeAsync(100);
  expect(got).toEqual(["a"]);
  expect(socket.readyState).toBe(3);
});

test("base64 survives a round trip on large payloads", () => {
  const bytes = Uint8Array.from({ length: 100_000 }, (_, i) => i % 256);
  expect(fromBase64(toBase64(bytes))).toEqual(bytes);
});

test("rejects files that are not tapes", () => {
  expect(() => parseTape("nope")).toThrow("not valid JSON");
  expect(() => parseTape("{}")).toThrow("not a Socket Tape");
  expect(() => parseTape('{"version":2,"connections":[]}')).toThrow("Unsupported");
  expect(() => parseTape('{"version":1,"connections":[{"url":"ws://x","events":[{"type":"in"}]}]}')).toThrow("damaged");
});
