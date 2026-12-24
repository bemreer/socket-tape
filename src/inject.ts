// Runs in the page's own world before any page script. If the tab is neither
// recording nor replaying, it leaves the page untouched.
import { Recorder } from "./record";
import { Player } from "./replay";
import { MODE_KEY, TAPE_EVENT, type PageApi, type Tape } from "./tape";

function readMode(): string | null {
  try {
    return sessionStorage.getItem(MODE_KEY);
  } catch {
    return null; // Storage is blocked, for example in a sandboxed page.
  }
}

function expose(api: PageApi) {
  Object.defineProperty(window, "__socketTape", { value: api });
}

const mode = readMode();

if (mode === "record") {
  const recorder = new Recorder();
  window.WebSocket = recorder.wrap(window.WebSocket);
  expose({
    status: () => ({
      mode, connections: recorder.connections.length, messages: recorder.messages, total: 0, speed: 1, paused: false,
    }),
    stopRecording: () => recorder.stop(location.href),
    setSpeed() {},
    setPaused() {},
  });
} else if (mode === "replay") {
  const player = new Player();
  window.WebSocket = player.createSocketClass();
  document.addEventListener(TAPE_EVENT, (e) => player.load(JSON.parse((e as CustomEvent<string>).detail) as Tape), {
    once: true,
  });
  expose({
    status: () => ({
      mode, connections: player.opened, messages: player.delivered, total: player.total,
      speed: player.clock.speed, paused: player.clock.paused,
    }),
    stopRecording: () => Promise.reject(new Error("Not recording.")),
    setSpeed: (speed) => player.clock.setSpeed(speed),
    setPaused: (paused) => player.clock.setPaused(paused),
  });
}
