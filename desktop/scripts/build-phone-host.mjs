// Builds the game server the Android app runs when a phone hosts
// (src/server/SingleProcessHost.ts on the app's embedded Node 18).
//
//   node desktop/scripts/build-phone-host.mjs <built game dir> <out dir>
//
// <built game dir> is a desktop build's resources/game (for its static
// files). <out dir> gets build/server/Host.mjs and the few static files the
// server reads; the game files themselves stay in the APK's assets/game.
import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const [gameDir, outDir] = process.argv.slice(2);
if (!gameDir || !outDir) {
  console.error("usage: build-phone-host.mjs <built game dir> <out dir>");
  process.exit(1);
}

fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(path.join(outDir, "build/server"), { recursive: true });
fs.mkdirSync(path.join(outDir, "static"), { recursive: true });

execSync(
  [
    "npx esbuild src/server/SingleProcessHost.ts --bundle --platform=node",
    "--format=esm --target=node18 --log-level=warning",
    `--outfile="${path.join(outDir, "build/server/Host.mjs")}"`,
    `--banner:js="import { createRequire as __cr } from 'module'; const require = __cr(import.meta.url);"`,
  ].join(" "),
  { stdio: "inherit" },
);

// Only top-level files: the page template and the manifests. Not _assets/
// (800 MB of game files the app serves from the APK) or the press kit.
const staticDir = path.join(gameDir, "static");
for (const name of fs.readdirSync(staticDir)) {
  const from = path.join(staticDir, name);
  if (fs.statSync(from).isFile()) {
    fs.copyFileSync(from, path.join(outDir, "static", name));
  }
}
console.log(`Built the phone host in ${outDir}`);
