// Single-port front door for a self-hosted OpenFront server: what nginx does
// in production (see ../../nginx.conf), in plain Node so the desktop app can
// run it with no extra installs.
//
//   /wN/...            -> game worker N on 127.0.0.1:(3001 + N), prefix stripped
//   /api/create_game   -> a game worker, round robin (it mints a game id it owns)
//   everything else    -> the master on 127.0.0.1:3000 (pages, assets, /api, /lobbies)
//
// WebSocket upgrades follow the same rules.

const http = require("http");
const net = require("net");

const MASTER_PORT = 3000;
const WORKER_BASE_PORT = 3001;
const WORKER_PATH = /^\/w(\d+)(\/.*)?$/;

function route(url, numWorkers, nextWorker) {
  const qIndex = url.indexOf("?");
  const pathname = qIndex === -1 ? url : url.slice(0, qIndex);
  const query = qIndex === -1 ? "" : url.slice(qIndex);
  const m = WORKER_PATH.exec(pathname);
  if (m) {
    const index = Number(m[1]);
    if (index >= numWorkers) return null;
    return { port: WORKER_BASE_PORT + index, path: (m[2] || "/") + query };
  }
  if (pathname === "/api/create_game") {
    return { port: WORKER_BASE_PORT + nextWorker(), path: url };
  }
  return { port: MASTER_PORT, path: url };
}

/**
 * Starts the router. Resolves with the http.Server once it is listening.
 * @param {{ port: number, host: string, numWorkers: number }} opts
 */
function startRouter({ port, host, numWorkers }) {
  let rr = 0;
  const nextWorker = () => {
    const i = rr % numWorkers;
    rr++;
    return i;
  };

  const forwardedHeaders = (req) => {
    const headers = { ...req.headers };
    const remote = req.socket.remoteAddress ?? "";
    headers["x-real-ip"] = remote;
    headers["x-forwarded-for"] = headers["x-forwarded-for"]
      ? `${headers["x-forwarded-for"]}, ${remote}`
      : remote;
    headers["x-forwarded-proto"] = "http";
    return headers;
  };

  const server = http.createServer((req, res) => {
    const target = route(req.url ?? "/", numWorkers, nextWorker);
    if (target === null) {
      res.writeHead(404).end();
      return;
    }
    const upstream = http.request(
      {
        host: "127.0.0.1",
        port: target.port,
        method: req.method,
        path: target.path,
        headers: forwardedHeaders(req),
      },
      (upRes) => {
        res.writeHead(upRes.statusCode ?? 502, upRes.headers);
        upRes.pipe(res);
      },
    );
    upstream.on("error", () => {
      if (!res.headersSent) res.writeHead(502);
      res.end("Game server is starting or unavailable. Try again in a moment.");
    });
    req.pipe(upstream);
  });

  server.on("upgrade", (req, socket, head) => {
    const target = route(req.url ?? "/", numWorkers, nextWorker);
    if (target === null) {
      socket.destroy();
      return;
    }
    const upstream = net.connect(target.port, "127.0.0.1", () => {
      const headers = forwardedHeaders(req);
      let raw = `${req.method} ${target.path} HTTP/1.1\r\n`;
      for (const [k, v] of Object.entries(headers)) {
        for (const value of Array.isArray(v) ? v : [v]) {
          raw += `${k}: ${value}\r\n`;
        }
      }
      upstream.write(raw + "\r\n");
      if (head && head.length) upstream.write(head);
      upstream.pipe(socket);
      socket.pipe(upstream);
    });
    const close = () => {
      upstream.destroy();
      socket.destroy();
    };
    upstream.on("error", close);
    socket.on("error", close);
  });

  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => resolve(server));
  });
}

module.exports = { startRouter, route };

if (require.main === module) {
  const port = Number(process.env.PORT ?? 9000);
  void startRouter({
    port,
    host: process.env.HOST ?? "0.0.0.0",
    numWorkers: Number(process.env.NUM_WORKERS ?? 2),
  }).then(() => console.log(`router listening on ${port}`));
}
