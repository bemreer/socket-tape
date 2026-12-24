/** The on-disk format. Bump `version` on breaking changes. */
export interface Tape {
  version: 1;
  recordedAt: string;
  pageUrl: string;
  connections: TapeConnection[];
}

export interface TapeConnection {
  url: string;
  /** Subprotocol the server picked, or "". */
  protocol: string;
  events: TapeEvent[];
}

/** `t` is milliseconds since the page called `new WebSocket()`. */
export type TapeEvent =
  | { t: number; type: "open" }
  | { t: number; type: "in" | "out"; data: string; binary?: true }
  | { t: number; type: "error" }
  | { t: number; type: "close"; code: number; reason: string; wasClean: boolean };

export type Mode = "record" | "replay";

export interface Status {
  mode: Mode;
  connections: number;
  /** Messages captured (record) or delivered (replay). */
  messages: number;
  /** Incoming messages on the tape; replay only. */
  total: number;
  speed: number;
  paused: boolean;
}

/** What inject.ts exposes on `window` while a tab is recording or replaying. */
export interface PageApi {
  status(): Status;
  stopRecording(): Promise<Tape>;
  setSpeed(speed: number): void;
  setPaused(paused: boolean): void;
}

export const MODE_KEY = "socket-tape:mode";
export const TAPE_EVENT = "socket-tape:tape";

export function parseTape(json: string): Tape {
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    throw new Error("This file is not valid JSON.");
  }
  const tape = value as Partial<Tape> | null;
  if (!tape || !Array.isArray(tape.connections)) throw new Error("This file is not a Socket Tape recording.");
  if (tape.version !== 1) throw new Error(`Unsupported tape version: ${String(tape.version)}.`);
  const valid = tape.connections.every(
    (c) => c && typeof c.url === "string" && Array.isArray(c.events) && c.events.every(isEvent),
  );
  if (!valid) throw new Error("This recording is damaged.");
  return tape as Tape;
}

function isEvent(e: Partial<Record<string, unknown>> | null): boolean {
  if (!e || typeof e.t !== "number") return false;
  if (e.type === "in" || e.type === "out") return typeof e.data === "string";
  if (e.type === "close") return typeof e.code === "number";
  return e.type === "open" || e.type === "error";
}

export function countMessages(tape: Tape, type?: "in" | "out"): number {
  let n = 0;
  for (const c of tape.connections)
    for (const e of c.events) if (type ? e.type === type : e.type === "in" || e.type === "out") n++;
  return n;
}

/** Query strings often hold tokens that change per session, so matching ignores them. */
export function urlKey(url: string): string {
  return url.split(/[?#]/, 1)[0]!;
}

export function toBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export function fromBase64(text: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
}
