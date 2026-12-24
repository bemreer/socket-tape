// Serves the demo page separately, so it still loads when the backend is down.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";

createServer(async (_req, res) => {
  res.setHeader("content-type", "text/html; charset=utf-8");
  res.end(await readFile(new URL("./index.html", import.meta.url)));
}).listen(8080, () => console.log("Demo page on http://localhost:8080"));
