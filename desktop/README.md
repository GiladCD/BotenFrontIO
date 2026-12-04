# Boten Front (desktop app)

A Windows app for playing Boten Front, a modded copy of OpenFront (with stealth
submarines, cruise and hypersonic missiles)
with friends. One person **hosts** a game server on their PC; everyone else
**joins** it. Everyone needs the app.

## Playing

1. Unzip `BotenFront-Windows.zip` anywhere (e.g. your Desktop) and run
   `Boten Front.exe` inside the folder. Windows SmartScreen may warn
   that the app is unrecognised: click **More info → Run anyway**.
2. **Host:** click **Start hosting**. The first time, Windows asks whether to
   allow the app on networks: tick **Private networks** and click **Allow**.
   Click **Play**, then **Create Lobby**, pick a map and wait for friends.
   Solo games work from here too.
3. **Join:** type one of the addresses the host sees under "Hosting" and
   click **Join**, then use **Join Lobby** (or the host's invite link) in the
   game.

Close the game window (or press Ctrl+L) to get back to the launcher. Closing
the launcher stops hosting.

### Over the internet

Same Wi-Fi works with no setup. For friends at their own homes, the host does
one of:

- **Tailscale (easiest):** everyone installs <https://tailscale.com/download>
  and the host shares their PC with friends (Tailscale admin console →
  Machines → Share). The host's Tailscale address (starts with `100.`) shows in
  the launcher; friends join with it.
- **Port forwarding:** in the router settings, forward TCP port 9000 to the
  host PC's local address. Friends join with the host's internet address,
  shown in the launcher. Some internet providers (CGNAT) don't allow this; use
  Tailscale then.

## How it works

- `src/main.cjs` — Electron main process: launcher window, starts/stops the
  server, opens the game window.
- `src/router.cjs` — one port (9000) in front of the game server, routing
  `/wN/...` to game worker N like `nginx.conf` does in production.
- The game server is the normal `src/server/Server.ts`, bundled with esbuild
  into `build/server/Server.mjs` and run in local (`GAME_ENV=dev`) mode, which
  needs no accounts. Account, store and stats features of the official site
  don't work offline; playing does.

## Building

Needs Node 24 and the repo's dependencies (`npm run inst` at the root).

```
cd desktop
npm install          # downloads Electron
npm run build        # builds the client, bundles the server, assembles the app
```

The app lands in `desktop/out/Boten Front-win32-x64/`. Zip that folder
to share it. `npm run build:skip-client` reuses an existing `static/` build;
`npm start` runs the app straight from source.
