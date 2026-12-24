import { build, context } from "esbuild";
import { cp, rm } from "node:fs/promises";

await rm("dist", { recursive: true, force: true });
await cp("public", "dist", { recursive: true });

const options = {
  entryPoints: ["src/inject.ts", "src/bridge.ts", "src/popup.ts"],
  bundle: true,
  format: "iife",
  target: "chrome111",
  outdir: "dist",
  logLevel: "info",
};

if (process.argv.includes("--watch")) await (await context(options)).watch();
else await build(options);
