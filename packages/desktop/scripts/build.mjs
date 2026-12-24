// Bundles the app's own code into app/. Everything is included, so the installer needs no node_modules.
import { build } from "esbuild";
import { cpSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";

process.chdir(fileURLToPath(new URL("..", import.meta.url)));
rmSync("app", { recursive: true, force: true });
await build({
  entryPoints: { main: "src/main.ts", preload: "src/preload.ts" },
  outdir: "app",
  outExtension: { ".js": ".cjs" },
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node22",
  external: ["electron"],
  logLevel: "warning",
});
cpSync("setup", "app/setup", { recursive: true });
cpSync("build/tray.png", "app/tray.png");
cpSync("build/tray@2x.png", "app/tray@2x.png");
