// Builds the Boten Front app into desktop/out/<name>-<platform>-<arch>/.
//
//   node scripts/build.mjs                 client + server + app folder
//   node scripts/build.mjs --skip-client   reuse the existing ../static build
//   node scripts/build.mjs --server-only   just bundle the server (for `npm start`)
//
// Options:
//   --electron-zip <file>   use an Electron release zip (e.g. to build the
//                           Windows app on another OS) instead of
//                           node_modules/electron/dist
//   --platform win32|linux|darwin   the platform that zip is for

import { execSync } from "child_process";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const here = path.dirname(fileURLToPath(import.meta.url));
const desktopDir = path.resolve(here, "..");
const repoDir = path.resolve(desktopDir, "..");
const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const option = (name) => {
  const i = args.indexOf(name);
  return i === -1 ? undefined : args[i + 1];
};

const pkg = JSON.parse(
  fs.readFileSync(path.join(desktopDir, "package.json"), "utf8"),
);
const run = (cmd, cwd = repoDir) => {
  console.log(`\n> ${cmd}`);
  execSync(cmd, { cwd, stdio: "inherit" });
};

// 1. The game client (the website's production build, into ../static).
if (!flag("--skip-client") && !flag("--server-only")) {
  run("npm run build-prod");
}
if (!fs.existsSync(path.join(repoDir, "static", "index.html"))) {
  console.error(
    "No client build in ../static. Run without --skip-client first.",
  );
  process.exit(1);
}

// 2. The game server, bundled into one file. It finds the client at
//    ../../static relative to itself, so it sits at <game>/build/server.
const serverOut = path.join(desktopDir, "build", "server", "Server.mjs");
fs.mkdirSync(path.dirname(serverOut), { recursive: true });
run(
  [
    "npx esbuild src/server/Server.ts --bundle --platform=node --format=esm",
    "--target=node22 --log-level=warning",
    `--outfile="${serverOut}"`,
    `--banner:js="import { createRequire as __cr } from 'module'; const require = __cr(import.meta.url);"`,
  ].join(" "),
);

// For `npm start` from desktop/, the server looks for desktop/static.
const devStatic = path.join(desktopDir, "static");
if (!fs.existsSync(devStatic)) {
  fs.symlinkSync(path.join(repoDir, "static"), devStatic, "junction");
}
if (flag("--server-only")) process.exit(0);

// 3. The app folder: Electron's runtime with our app and the game beside it.
const platform = option("--platform") ?? process.platform;
const arch = option("--arch") ?? "x64";
const outDir = path.join(
  desktopDir,
  "out",
  `${pkg.productName}-${platform}-${arch}`,
);
fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });

const zip = option("--electron-zip");
if (zip) {
  if (process.platform === "win32") {
    run(
      `powershell -NoProfile -Command "Expand-Archive -Force '${zip}' '${outDir}'"`,
    );
  } else {
    run(`unzip -q "${zip}" -d "${outDir}"`);
  }
} else {
  const dist = path.join(desktopDir, "node_modules", "electron", "dist");
  if (!fs.existsSync(dist)) {
    console.error(
      "Electron is not installed. Run `npm install` in desktop/ first.",
    );
    process.exit(1);
  }
  fs.cpSync(dist, outDir, { recursive: true, verbatimSymlinks: true });
}

const resources =
  platform === "darwin"
    ? path.join(outDir, "Electron.app", "Contents", "Resources")
    : path.join(outDir, "resources");
fs.rmSync(path.join(resources, "default_app.asar"), { force: true });

// The app itself.
const appDir = path.join(resources, "app");
fs.mkdirSync(appDir, { recursive: true });
fs.cpSync(path.join(desktopDir, "src"), path.join(appDir, "src"), {
  recursive: true,
});
const appPkg = {
  name: pkg.name,
  productName: pkg.productName,
  version: pkg.version,
  description: pkg.description,
  main: pkg.main,
  license: pkg.license,
};
fs.writeFileSync(
  path.join(appDir, "package.json"),
  JSON.stringify(appPkg, null, 2),
);

// The game: server bundle and client build.
const gameDir = path.join(resources, "game");
fs.mkdirSync(path.join(gameDir, "build", "server"), { recursive: true });
fs.copyFileSync(serverOut, path.join(gameDir, "build", "server", "Server.mjs"));
fs.cpSync(path.join(repoDir, "static"), path.join(gameDir, "static"), {
  recursive: true,
  dereference: true,
});
for (const f of ["LICENSE", "LICENSE-ASSETS", "LICENSING.md", "CREDITS.md"]) {
  fs.copyFileSync(path.join(repoDir, f), path.join(gameDir, f));
}

// A recognisable executable name.
if (platform === "win32") {
  fs.renameSync(
    path.join(outDir, "electron.exe"),
    path.join(outDir, `${pkg.productName}.exe`),
  );
} else if (platform === "linux") {
  fs.renameSync(
    path.join(outDir, "electron"),
    path.join(outDir, "openfront-friends"),
  );
}

console.log(`\nBuilt ${outDir}`);
