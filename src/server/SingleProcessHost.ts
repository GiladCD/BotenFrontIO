// Entry point for hosting from a phone (the Android app's "Host"): the master
// and one game worker in a single Node process.
//
// Server.ts forks workers with the cluster module and the two halves talk
// over process IPC. An embedded Node (nodejs-mobile in the Android app) can
// neither fork nor spawn, so here cluster.fork starts the worker in this same
// process, and the IPC channel is an in-memory pair of queues with the same
// shape: the master holds a Worker-like object (send / "message"), the worker
// uses process.send and process.on("message"). Messages are copied through
// JSON, as cluster IPC does, and delivered on a later turn of the event loop.
//
// The master listens on 3000 and the worker on 3001, as in Server.ts; the
// app's front door on port 9000 routes /w0/... and /api/create_game to the
// worker and everything else to the master (like desktop/src/router.cjs).

import cluster, { type Worker } from "cluster";
import { EventEmitter } from "events";
import { startMaster } from "./Master";
import { startWorker } from "./Worker";

type SendCallback = (error: Error | null) => void;

function copy(message: unknown): unknown {
  return JSON.parse(JSON.stringify(message)) as unknown;
}

function callbackOf(args: unknown[]): SendCallback | undefined {
  return args.find((a): a is SendCallback => typeof a === "function");
}

/** The master's handle on the in-process worker. */
class InProcessWorker extends EventEmitter {
  readonly process = { pid: process.pid };

  send(message: unknown, ...rest: unknown[]): boolean {
    const payload = copy(message);
    const cb = callbackOf(rest);
    setImmediate(() => {
      process.emit("message", payload, undefined);
      cb?.(null);
    });
    return true;
  }
}

let started = false;

export async function startSingleProcessHost(): Promise<void> {
  process.env.NUM_WORKERS = "1";

  const fork = (env?: Record<string, unknown>): Worker => {
    if (started) {
      throw new Error("the single-process host runs exactly one worker");
    }
    started = true;
    for (const [k, v] of Object.entries(env ?? {})) {
      process.env[k] = String(v);
    }
    const worker = new InProcessWorker();
    // Worker -> master.
    process.send = ((message: unknown, ...rest: unknown[]) => {
      const payload = copy(message);
      const cb = callbackOf(rest);
      setImmediate(() => {
        worker.emit("message", payload);
        cb?.(null);
      });
      return true;
    }) as typeof process.send;
    setImmediate(() => {
      startWorker().catch((error: unknown) => {
        console.error("Game worker failed to start:", error);
        process.exit(1);
      });
    });
    return worker as unknown as Worker;
  };
  (cluster as unknown as { fork: typeof fork }).fork = fork;

  await startMaster();
}

// Run when this file is the entry point (the phone host bundle), not when a
// test imports it.
if (process.env.SINGLE_PROCESS_HOST === "1") {
  startSingleProcessHost().catch((error: unknown) => {
    console.error("Failed to start the host:", error);
    process.exit(1);
  });
}
