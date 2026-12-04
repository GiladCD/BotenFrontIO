// Boten Front: a desktop app for playing OpenFront with friends.
//
// Host: runs the game server on this PC (the same server the website runs,
// in its local "dev" mode, which needs no accounts) behind a single-port
// router, and opens the game. Friends on the same network, or over the
// internet with port forwarding or a tunnel, join that address.
// Join: opens the game served by a friend's PC.

const { app, BrowserWindow, ipcMain, shell, Menu } = require("electron");
const { spawn, execFile } = require("child_process");
const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");
const { startRouter } = require("./router.cjs");

const DEFAULT_PORT = 9000;
const NUM_WORKERS = 2;
const INTERNAL_PORTS = [3000, 3001, 3002];

// In a packaged build the game lives next to app.asar (resources/game);
// during development it is desktop/ itself.
const GAME_DIR = app.isPackaged
  ? path.join(process.resourcesPath, "game")
  : path.join(__dirname, "..");
const SERVER_ENTRY = path.join(GAME_DIR, "build", "server", "Server.mjs");
const ICON = path.join(__dirname, "icon.png");

let launcher = null;
let gameWindow = null;
let serverProcess = null;
let router = null;
let hostPort = null;

// ---------------------------------------------------------------------------
// Settings (last join address, host port)
// ---------------------------------------------------------------------------

const settingsPath = () => path.join(app.getPath("userData"), "settings.json");

function readSettings() {
  try {
    return JSON.parse(fs.readFileSync(settingsPath(), "utf8"));
  } catch {
    return {};
  }
}

function writeSettings(patch) {
  const next = { ...readSettings(), ...patch };
  try {
    fs.mkdirSync(path.dirname(settingsPath()), { recursive: true });
    fs.writeFileSync(settingsPath(), JSON.stringify(next, null, 2));
  } catch {
    // Settings are a convenience; failing to save them is not an error.
  }
  return next;
}

// ---------------------------------------------------------------------------
// Network helpers
// ---------------------------------------------------------------------------

/** IPv4 addresses friends can use to reach this PC, best guess first. */
function localAddresses() {
  const out = [];
  for (const [name, addrs] of Object.entries(os.networkInterfaces())) {
    for (const a of addrs ?? []) {
      if (a.family !== "IPv4" || a.internal) continue;
      let kind = "Same Wi-Fi / network";
      if (a.address.startsWith("100.") || /tailscale/i.test(name)) {
        kind = "Tailscale (internet)";
      } else if (a.address.startsWith("169.254.")) {
        continue;
      } else if (/radmin|hamachi|zerotier/i.test(name)) {
        kind = "VPN (internet)";
      }
      out.push({ address: a.address, kind, name });
    }
  }
  return out;
}

function getJson(url, timeoutMs) {
  return new Promise((resolve, reject) => {
    const req = http.get(url, { timeout: timeoutMs }, (res) => {
      let body = "";
      res.on("data", (c) => (body += c));
      res.on("end", () => {
        try {
          resolve({ status: res.statusCode, json: JSON.parse(body) });
        } catch {
          resolve({ status: res.statusCode, json: null });
        }
      });
    });
    req.on("timeout", () => req.destroy(new Error("timeout")));
    req.on("error", reject);
  });
}

async function isGameServer(baseUrl, timeoutMs = 4000) {
  try {
    const r = await getJson(`${baseUrl}/api/health`, timeoutMs);
    return r.status === 200 && r.json && r.json.status === "ok";
  } catch {
    return false;
  }
}

function portAccepting(port) {
  return new Promise((resolve) => {
    const s = require("net").connect(port, "127.0.0.1", () => {
      s.destroy();
      resolve(true);
    });
    s.on("error", () => resolve(false));
  });
}

function portFree(port, host = "0.0.0.0") {
  return new Promise((resolve) => {
    const s = require("net").createServer();
    s.once("error", () => resolve(false));
    s.once("listening", () => s.close(() => resolve(true)));
    s.listen(port, host);
  });
}

/** Public internet address, for port-forwarding setups. Best effort. */
function publicAddress() {
  return new Promise((resolve) => {
    const req = require("https").get(
      "https://api.ipify.org",
      { timeout: 4000 },
      (res) => {
        let body = "";
        res.on("data", (c) => (body += c));
        res.on("end", () =>
          resolve(
            /^\d+\.\d+\.\d+\.\d+$/.test(body.trim()) ? body.trim() : null,
          ),
        );
      },
    );
    req.on("timeout", () => req.destroy());
    req.on("error", () => resolve(null));
  });
}

/**
 * Turns what a player typed ("192.168.1.5", "100.64.0.2:9000",
 * "http://my-pc.ts.net") into a base URL. Bare addresses get port 9000.
 */
function normalizeAddress(input) {
  let s = String(input ?? "").trim();
  if (s === "") throw new Error("Type your friend's address first.");
  if (!/^https?:\/\//i.test(s)) s = `http://${s}`;
  const url = new URL(s);
  if (
    url.port === "" &&
    url.protocol === "http:" &&
    !url.hostname.includes(".ts.net")
  ) {
    url.port = String(DEFAULT_PORT);
  }
  return url.origin;
}

// ---------------------------------------------------------------------------
// Hosting
// ---------------------------------------------------------------------------

function stopServer() {
  if (router) {
    router.close();
    router = null;
  }
  if (serverProcess && serverProcess.exitCode === null) {
    const pid = serverProcess.pid;
    if (process.platform === "win32") {
      // The server forks worker processes; /T takes the whole tree down.
      execFile("taskkill", ["/pid", String(pid), "/T", "/F"], () => {});
    } else {
      try {
        process.kill(-pid, "SIGTERM");
      } catch {
        serverProcess.kill("SIGTERM");
      }
    }
  }
  serverProcess = null;
  hostPort = null;
}

async function startHosting(port) {
  if (hostPort !== null) return hostInfo();
  if (!fs.existsSync(SERVER_ENTRY)) {
    throw new Error(
      "The game server is missing from this copy of the app. Rebuild it with `npm run app:build`.",
    );
  }
  for (const p of [port, ...INTERNAL_PORTS]) {
    if (!(await portFree(p))) {
      throw new Error(
        `Port ${p} is already in use. Close other copies of the game (or anything else using ports ${port} and 3000-3002) and try again.`,
      );
    }
  }

  const logPath = path.join(app.getPath("userData"), "server.log");
  const log = fs.createWriteStream(logPath, { flags: "w" });
  serverProcess = spawn(process.execPath, [SERVER_ENTRY], {
    cwd: GAME_DIR,
    detached: process.platform !== "win32",
    windowsHide: true,
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: "1",
      GAME_ENV: "dev",
      NUM_WORKERS: String(NUM_WORKERS),
      NO_PUBLIC_LOBBIES: "1",
      DOMAIN: "localhost",
      GIT_COMMIT: "FRIENDS",
      TURNSTILE_SITE_KEY: "1x00000000000000000000AA",
      API_KEY: "WARNING_DEV_API_KEY_DO_NOT_USE_IN_PRODUCTION",
      ADMIN_BOT_API_KEY: "WARNING_DEV_ADMIN_BOT_KEY_DO_NOT_USE_IN_PRODUCTION",
    },
  });
  serverProcess.stdout.pipe(log);
  serverProcess.stderr.pipe(log);
  const proc = serverProcess;
  proc.on("exit", (code) => {
    if (serverProcess === proc) {
      serverProcess = null;
      hostPort = null;
      if (router) {
        router.close();
        router = null;
      }
      launcher?.webContents.send("host-stopped", code);
    }
  });

  // Wait for the master and both workers.
  const deadline = Date.now() + 60_000;
  for (;;) {
    if (serverProcess !== proc) {
      throw new Error(
        `The game server stopped while starting. Details: ${logPath}`,
      );
    }
    const masterUp = await isGameServer("http://127.0.0.1:3000", 1500);
    const workersUp = await Promise.all(
      INTERNAL_PORTS.slice(1).map((p) => portAccepting(p)),
    );
    if (masterUp && workersUp.every(Boolean)) break;
    if (Date.now() > deadline) {
      stopServer();
      throw new Error(
        `The game server took too long to start. Details: ${logPath}`,
      );
    }
    await new Promise((r) => setTimeout(r, 500));
  }

  router = await startRouter({
    port,
    host: "0.0.0.0",
    numWorkers: NUM_WORKERS,
  });
  hostPort = port;
  writeSettings({ hostPort: port });
  return hostInfo();
}

async function hostInfo() {
  return {
    hosting: hostPort !== null,
    port: hostPort,
    addresses: localAddresses(),
    publicAddress: hostPort !== null ? await publicAddress() : null,
  };
}

// ---------------------------------------------------------------------------
// Windows
// ---------------------------------------------------------------------------

function createLauncher() {
  launcher = new BrowserWindow({
    width: 760,
    height: 720,
    resizable: true,
    title: "Boten Front",
    icon: ICON,
    backgroundColor: "#0b1220",
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      sandbox: true,
    },
  });
  launcher.removeMenu();
  launcher.loadFile(path.join(__dirname, "launcher.html"));
  launcher.on("closed", () => {
    launcher = null;
    if (!gameWindow) app.quit();
  });
}

function openGame(baseUrl, label) {
  if (gameWindow) {
    gameWindow.loadURL(baseUrl);
    gameWindow.focus();
    return;
  }
  gameWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    title: `Boten Front — ${label}`,
    icon: ICON,
    backgroundColor: "#000000",
    autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, sandbox: true },
  });
  gameWindow.setMenu(
    Menu.buildFromTemplate([
      {
        label: "Game",
        submenu: [
          {
            label: "Back to launcher",
            accelerator: "CmdOrCtrl+L",
            click: () => gameWindow?.close(),
          },
          { label: "Reload", accelerator: "F5", role: "reload" },
          { label: "Fullscreen", accelerator: "F11", role: "togglefullscreen" },
          { type: "separator" },
          { label: "Quit", role: "quit" },
        ],
      },
    ]),
  );
  // Links to Discord, the wiki etc. open in the normal browser.
  gameWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith(baseUrl)) return { action: "allow" };
    shell.openExternal(url);
    return { action: "deny" };
  });
  gameWindow.loadURL(baseUrl);
  launcher?.hide();
  gameWindow.on("closed", () => {
    gameWindow = null;
    if (launcher) launcher.show();
    else createLauncher();
  });
}

// ---------------------------------------------------------------------------
// IPC from the launcher
// ---------------------------------------------------------------------------

ipcMain.handle("settings", () => ({
  ...readSettings(),
  defaultPort: DEFAULT_PORT,
  version: app.getVersion(),
}));

ipcMain.handle("host-start", async (_e, port) => {
  const p = Number(port) || DEFAULT_PORT;
  if (p < 1024 || p > 65535)
    throw new Error("Pick a port between 1024 and 65535.");
  return startHosting(p);
});

ipcMain.handle("host-info", () => hostInfo());

ipcMain.handle("host-stop", () => {
  stopServer();
  return hostInfo();
});

ipcMain.handle("host-play", () => {
  if (hostPort === null) throw new Error("Start hosting first.");
  openGame(`http://localhost:${hostPort}`, "Hosting");
});

ipcMain.handle("join", async (_e, address) => {
  const base = normalizeAddress(address);
  writeSettings({ lastJoin: String(address).trim() });
  if (!(await isGameServer(base))) {
    throw new Error(
      `Couldn't reach a game at ${base}. Check the address, that your friend clicked "Start hosting", and that their firewall allows the app.`,
    );
  }
  openGame(base, `Playing on ${new URL(base).host}`);
});

ipcMain.handle("open-external", (_e, url) => {
  if (/^https:\/\//.test(url)) shell.openExternal(url);
});

ipcMain.handle("open-log", () => {
  shell.openPath(path.join(app.getPath("userData"), "server.log"));
});

// ---------------------------------------------------------------------------
// App lifecycle
// ---------------------------------------------------------------------------

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    const w = gameWindow ?? launcher;
    if (w) {
      if (w.isMinimized()) w.restore();
      w.focus();
    }
  });
  app.whenReady().then(createLauncher);
  app.on("window-all-closed", () => app.quit());
  app.on("before-quit", stopServer);
  process.on("exit", stopServer);
}
