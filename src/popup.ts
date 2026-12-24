import { countMessages, MODE_KEY, parseTape, type Mode, type Status, type Tape } from "./tape";

type PageWindow = Window & { __socketTape?: import("./tape").PageApi };

const $ = <T extends HTMLElement = HTMLButtonElement>(id: string) => document.getElementById(id) as T;

let tabId = 0;
let tape: Tape | undefined;
let status: Status | null = null;

/** Runs a self-contained function in the page and returns its result. */
async function inPage<A extends unknown[], R>(func: (...args: A) => R, ...args: A): Promise<Awaited<R>> {
  const [result] = await chrome.scripting.executeScript({ target: { tabId }, world: "MAIN", func, args });
  return result?.result as Awaited<R>;
}

const readStatus = () => inPage(() => (window as PageWindow).__socketTape?.status() ?? null);

/** The mode lives in sessionStorage: per tab, and readable before the page's first script. */
async function switchMode(mode: Mode | null) {
  await inPage(
    (key, value) => (value ? sessionStorage.setItem(key, value) : sessionStorage.removeItem(key)),
    MODE_KEY,
    mode,
  );
  await chrome.tabs.reload(tabId);
}

async function stopRecording() {
  const recorded = await inPage(() => (window as PageWindow).__socketTape!.stopRecording());
  if (countMessages(recorded) > 0) {
    tape = recorded;
    await chrome.storage.local.set({ tape });
  } else {
    showError("Nothing was recorded, so your previous tape was kept.");
  }
  await switchMode(null);
}

function showError(message: string) {
  $("error").textContent = message;
}

function render() {
  const mode = status?.mode;
  document.body.dataset.mode = mode ?? "idle";
  $("record").textContent = mode === "record" ? "Stop recording" : "Record";
  $("replay").textContent = mode === "replay" ? "Back to live" : "Replay";
  $("record").disabled = mode === "replay";
  $("replay").disabled = mode === "record" || (!tape && mode !== "replay");
  $("export").disabled = !tape;
  $("import").disabled = mode !== undefined;
  $("controls").hidden = mode !== "replay";

  if (status?.mode === "record") {
    $("headline").textContent = `${status.messages} messages`;
    $("detail").textContent = `Recording ${plural(status.connections, "connection")}. Reloading the page starts over.`;
  } else if (status?.mode === "replay") {
    $("headline").textContent = `${status.messages} / ${status.total}`;
    $("detail").textContent = "Playing the tape. This tab's WebSockets are offline.";
    $("pause").textContent = status.paused ? "Resume" : "Pause";
    for (const b of document.querySelectorAll<HTMLButtonElement>("[data-speed]"))
      b.setAttribute("aria-pressed", String(Number(b.dataset.speed) === status.speed));
  } else if (tape) {
    $("headline").textContent = `${countMessages(tape)} messages`;
    const host = URL.canParse(tape.pageUrl) ? new URL(tape.pageUrl).host : "unknown page";
    $("detail").textContent = `${host}, ${new Date(tape.recordedAt).toLocaleString()}`;
  } else {
    $("headline").textContent = "No tape yet";
    $("detail").textContent = "Record reloads the page and captures its WebSockets.";
  }
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

async function refresh() {
  try {
    status = await readStatus();
  } catch {
    // The tab is mid-reload; keep the last known status until the next tick.
  }
  render();
}

function onClick(id: string, action: () => void | Promise<void>) {
  $(id).addEventListener("click", async () => {
    showError("");
    try {
      await action();
    } catch (error) {
      showError(error instanceof Error ? error.message : String(error));
    }
    await refresh();
  });
}

onClick("record", () => (status?.mode === "record" ? stopRecording() : switchMode("record")));
onClick("replay", () => switchMode(status?.mode === "replay" ? null : "replay"));
onClick("pause", () => inPage((p) => (window as PageWindow).__socketTape?.setPaused(p), !status?.paused));
onClick("export", () => {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([JSON.stringify(tape, null, 2)], { type: "application/json" }));
  link.download = `socket-tape-${tape!.recordedAt.replace(/[:.]/g, "-")}.json`;
  link.click();
});
onClick("import", () => $<HTMLInputElement>("file").click());

for (const button of document.querySelectorAll<HTMLButtonElement>("[data-speed]"))
  button.addEventListener("click", async () => {
    await inPage((s) => (window as PageWindow).__socketTape?.setSpeed(s), Number(button.dataset.speed));
    await refresh();
  });

$<HTMLInputElement>("file").addEventListener("change", async (e) => {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (!file) return;
  showError("");
  try {
    const imported = parseTape(await file.text());
    await chrome.storage.local.set({ tape: imported });
    tape = imported;
  } catch (error) {
    showError((error as Error).message);
  }
  render();
});

async function start() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  tabId = tab?.id ?? 0;
  tape = (await chrome.storage.local.get("tape")).tape as Tape | undefined;
  try {
    status = await readStatus();
  } catch {
    render();
    for (const id of ["record", "replay"]) $(id).disabled = true;
    showError("Chrome does not allow extensions on this page. Open an http or https page.");
    return;
  }
  render();
  setInterval(refresh, 400);
}

void start();
