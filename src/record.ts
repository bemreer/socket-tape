import { toBase64, type Tape, type TapeConnection, type TapeEvent } from "./tape";

export class Recorder {
  readonly connections: TapeConnection[] = [];
  messages = 0;
  private recording = true;
  private pending = new Set<Promise<void>>();

  /** A WebSocket subclass that behaves like the native one and notes every event. */
  wrap(Native: typeof WebSocket): typeof WebSocket {
    const recorder = this;

    return class WebSocket extends Native {
      #note: (event: TapeEvent) => void;
      #startedAt = performance.now();

      constructor(url: string | URL, protocols?: string | string[]) {
        super(url, protocols);
        const connection: TapeConnection = { url: this.url, protocol: "", events: [] };
        recorder.connections.push(connection);
        this.#note = (event) => {
          if (recorder.recording) connection.events.push(event);
        };
        // These listeners are added before the page's own, so events are noted
        // even if the page's handlers throw.
        this.addEventListener("open", () => {
          connection.protocol = this.protocol;
          this.#note({ t: this.#elapsed(), type: "open" });
        });
        this.addEventListener("message", (e) => this.#message("in", e.data));
        this.addEventListener("error", () => this.#note({ t: this.#elapsed(), type: "error" }));
        this.addEventListener("close", (e) =>
          this.#note({ t: this.#elapsed(), type: "close", code: e.code, reason: e.reason, wasClean: e.wasClean }),
        );
      }

      override send(data: string | ArrayBufferLike | Blob | ArrayBufferView<ArrayBufferLike>) {
        super.send(data as string);
        this.#message("out", data);
      }

      #elapsed() {
        return Math.round((performance.now() - this.#startedAt) * 10) / 10;
      }

      #message(type: "in" | "out", data: unknown) {
        if (!recorder.recording) return;
        recorder.messages++;
        const t = this.#elapsed();
        if (typeof data === "string") return this.#note({ t, type, data });
        // Reserve the slot now: reading a Blob is async and must not reorder the tape.
        const event: TapeEvent = { t, type, data: "", binary: true };
        this.#note(event);
        if (data instanceof Blob) {
          const job: Promise<void> = data
            .arrayBuffer()
            .then((buffer) => void (event.data = toBase64(new Uint8Array(buffer))))
            .finally(() => recorder.pending.delete(job));
          recorder.pending.add(job);
        } else if (ArrayBuffer.isView(data)) {
          event.data = toBase64(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
        } else {
          event.data = toBase64(new Uint8Array(data as ArrayBuffer));
        }
      }
    };
  }

  /** Stops noting events. The page's sockets stay connected. */
  async stop(pageUrl: string): Promise<Tape> {
    this.recording = false;
    await Promise.allSettled(this.pending);
    return { version: 1, recordedAt: new Date().toISOString(), pageUrl, connections: this.connections };
  }
}
