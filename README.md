# Socket Tape

A Chrome extension that records a page's WebSocket traffic and plays it back without the backend.

![The demo page is disconnected because its backend is down. Clicking Replay in the extension brings the recorded prices back, then playback is sped up to 5x and paused.](docs/demo.gif)

Caught a bug that only shows up with live data? Record it once, export the JSON, and replay the same messages with the same timing until it is fixed. Your app needs no changes.

- Replays messages in their original order and rhythm, with pause and 5x speed
- Exports and imports recordings as plain JSON, so you can attach one to a bug report
- Keeps everything on your machine: no account, no server, no analytics

## Install

Needs Chrome 111 or later.

### Option 1: Download the zip

1. Download `socket-tape-v0.1.0.zip` from the [latest release](https://github.com/bemreer/socket-tape/releases/latest) and unzip it.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and pick the unzipped `socket-tape` folder.

Keep the folder where it is: Chrome loads the extension from there. To update, replace its contents with a newer release and click the reload icon on the extension's card.

### Option 2: Build from source

```sh
git clone https://github.com/bemreer/socket-tape.git
cd socket-tape
npm install
npm run build
```

Then follow steps 2 and 3 above, picking the `dist` folder instead.

## Try the demo

The demo needs the source: follow option 2 first.

```sh
npm run demo:ws    # fake price feed, port 8081
npm run demo:web   # demo page, port 8080 (second terminal)
```

1. Open http://localhost:8080 and click **Record** in the extension popup. The page reloads.
2. Wait a few seconds, then click **Stop recording**.
3. Stop `demo:ws` with Ctrl+C. Reload the page: it says "disconnected".
4. Click **Replay**. The same prices come back with no backend running.

## How it works

A content script runs before the page's own scripts. While recording, it replaces `window.WebSocket` with a subclass that notes each event and its time. While replaying, it swaps in a stand-in that reads from the tape and never opens a connection. In every other tab the native `WebSocket` is left alone.

- The nth socket opened to a URL gets the nth recording of that URL. Query strings are ignored, because they often hold session tokens.
- Once the recordings for a URL run out, further connections are refused.
- Outgoing messages are recorded for reference. During replay they are dropped, and the answers come from the tape.

## Before you share a recording

Recordings contain full URLs and message bodies, which can include access tokens and personal data. Check the JSON before you post it anywhere.

## Limits

- Only WebSockets are replayed. HTTP requests still go to the network.
- Sockets opened in iframes or workers are not captured.
- Only one tape is stored at a time. Export the ones you want to keep.
- Reloading the page while recording starts the recording over.
- Binary messages are stored as base64 and not decoded.

## Development

```sh
npm run watch      # rebuild on change
npm run typecheck
npm test           # playback logic
npm run test:e2e   # record and replay in a real browser
```

The end-to-end test needs Chromium: run `npx playwright-core install chromium`, or set `CHROME_PATH`.

## License

MIT
