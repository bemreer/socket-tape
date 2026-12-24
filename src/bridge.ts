// Runs in the extension's isolated world. Page code cannot read
// chrome.storage, so this hands the tape over when the tab is replaying.
import { MODE_KEY, TAPE_EVENT } from "./tape";

let replaying = false;
try {
  replaying = sessionStorage.getItem(MODE_KEY) === "replay";
} catch {
  // Storage is blocked; the tab cannot be in replay mode.
}

if (replaying) {
  void chrome.storage.local.get("tape").then(({ tape }) => {
    if (tape) document.dispatchEvent(new CustomEvent(TAPE_EVENT, { detail: JSON.stringify(tape) }));
  });
}
