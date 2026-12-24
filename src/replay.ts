import { PlaybackClock } from "./clock";
import { countMessages, fromBase64, urlKey, type Tape, type TapeConnection, type TapeEvent } from "./tape";

type Handler = ((event: any) => void) | null;

/** Hands out recorded connections and owns the clock they all share. */
export class Player {
  readonly clock = new PlaybackClock();
  delivered = 0;
  opened = 0;
  total = 0;
  private queues = new Map<string, TapeConnection[]>();
  private ready: Promise<void>;
  private markReady!: () => void;

  constructor() {
    this.ready = new Promise((resolve) => (this.markReady = resolve));
  }

  load(tape: Tape) {
    for (const connection of tape.connections) {
      const key = urlKey(connection.url);
      this.queues.set(key, [...(this.queues.get(key) ?? []), connection]);
    }
    this.total = countMessages(tape, "in");
    this.markReady();
  }

  /** The nth socket the page opens to a URL gets the nth recording of that URL. */
  async take(url: string): Promise<TapeConnection | undefined> {
    await this.ready;
    const connection = this.queues.get(urlKey(url))?.shift();
    if (connection) this.opened++;
    return connection;
  }

  /** A WebSocket stand-in that reads from the tape and never touches the network. */
  createSocketClass(): typeof WebSocket {
    const player = this;

    class ReplayWebSocket extends EventTarget {
      static readonly CONNECTING = 0;
      static readonly OPEN = 1;
      static readonly CLOSING = 2;
      static readonly CLOSED = 3;
      readonly CONNECTING = 0;
      readonly OPEN = 1;
      readonly CLOSING = 2;
      readonly CLOSED = 3;

      readonly url: string;
      readonly extensions = "";
      readonly bufferedAmount = 0;
      protocol = "";
      binaryType: BinaryType = "blob";
      readyState = 0;

      #handlers: Record<string, Handler> = {};
      #cancel = () => {};

      constructor(url: string | URL, _protocols?: string | string[]) {
        super();
        this.url = normalizeUrl(url);
        void this.#start();
      }

      get onopen() { return this.#handlers.open ?? null; }
      set onopen(h: Handler) { this.#on("open", h); }
      get onmessage() { return this.#handlers.message ?? null; }
      set onmessage(h: Handler) { this.#on("message", h); }
      get onerror() { return this.#handlers.error ?? null; }
      set onerror(h: Handler) { this.#on("error", h); }
      get onclose() { return this.#handlers.close ?? null; }
      set onclose(h: Handler) { this.#on("close", h); }

      /** Outgoing messages go nowhere: the tape already holds the answers. */
      send(_data: unknown) {
        if (this.readyState === 0)
          throw new DOMException("Failed to execute 'send' on 'WebSocket': Still in CONNECTING state.", "InvalidStateError");
      }

      close(code?: number, reason = "") {
        if (code !== undefined && code !== 1000 && !(code >= 3000 && code <= 4999))
          throw new DOMException(`The close code must be 1000 or 3000-4999. ${code} is neither.`, "InvalidAccessError");
        if (this.readyState >= 2) return;
        const wasOpen = this.readyState === 1;
        this.readyState = 2;
        this.#cancel();
        setTimeout(() => {
          if (!wasOpen) this.dispatchEvent(new Event("error"));
          this.#finish(wasOpen ? (code ?? 1005) : 1006, reason, wasOpen);
        });
      }

      #on(type: string, handler: Handler) {
        const previous = this.#handlers[type];
        if (previous) this.removeEventListener(type, previous);
        this.#handlers[type] = typeof handler === "function" ? handler : null;
        if (typeof handler === "function") this.addEventListener(type, handler);
      }

      async #start() {
        const connection = await player.take(this.url);
        if (this.readyState !== 0) return;
        if (!connection) {
          console.warn(`[Socket Tape] No recording left for ${urlKey(this.url)}. The connection was refused.`);
          this.dispatchEvent(new Event("error"));
          this.#finish(1006, "", false);
          return;
        }
        this.protocol = connection.protocol ?? "";
        const events = connection.events.filter((e) => e.type !== "out");
        const startedAt = player.clock.now();
        const run = (i: number) => {
          // Deliver everything that is due in one go. One timer per message would
          // cap playback at ~250 messages/s because browsers clamp nested timers.
          for (; i < events.length; i++) {
            const event = events[i]!;
            if (player.clock.paused || startedAt + event.t > player.clock.now() + 0.5) {
              this.#cancel = player.clock.schedule(startedAt + event.t, () => run(i));
              return;
            }
            this.#play(event);
            if (this.readyState >= 2) return;
          }
          // Past the end of the tape the socket stays open and silent.
        };
        run(0);
      }

      #play(event: TapeEvent) {
        switch (event.type) {
          case "open":
            this.readyState = 1;
            this.dispatchEvent(new Event("open"));
            break;
          case "in": {
            player.delivered++;
            let data: unknown = event.data;
            if (event.binary) {
              const bytes = fromBase64(event.data);
              data = this.binaryType === "arraybuffer" ? bytes.buffer : new Blob([bytes]);
            }
            this.dispatchEvent(new MessageEvent("message", { data, origin: new URL(this.url).origin }));
            break;
          }
          case "error":
            this.dispatchEvent(new Event("error"));
            break;
          case "close":
            this.#finish(event.code, event.reason, event.wasClean);
        }
      }

      #finish(code: number, reason: string, wasClean: boolean) {
        this.#cancel();
        this.readyState = 3;
        this.dispatchEvent(new CloseEvent("close", { code, reason, wasClean }));
      }
    }

    Object.defineProperty(ReplayWebSocket, "name", { value: "WebSocket" });
    return ReplayWebSocket as unknown as typeof WebSocket;
  }
}

function normalizeUrl(input: string | URL): string {
  let url: URL;
  try {
    url = new URL(input, globalThis.document?.baseURI);
  } catch {
    throw new DOMException(`The URL '${String(input)}' is invalid.`, "SyntaxError");
  }
  if (url.protocol === "http:") url.protocol = "ws:";
  if (url.protocol === "https:") url.protocol = "wss:";
  if (url.protocol !== "ws:" && url.protocol !== "wss:")
    throw new DOMException(`The URL's scheme must be 'ws' or 'wss'. '${url.protocol}' is not allowed.`, "SyntaxError");
  return url.href;
}
