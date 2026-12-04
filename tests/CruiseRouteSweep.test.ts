import {
  coversRouteEnd,
  planCruiseRoute,
  RouteZone,
  sampleRoute,
} from "@openfront/engine-lib/game/CruiseRoute";

// Deterministic PRNG so the sweep is reproducible.
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

const W = 1000;
const H = 600;
const samRange = (level: number) => 150 - 480 / (level + 5);

test("sweep: routes clear every avoidable SAM circle", () => {
  const rand = rng(12345);
  let detours = 0;
  let fallbacks = 0;
  let worstRatio = 1;
  const failures: string[] = [];
  const CASES = 3000;
  for (let c = 0; c < CASES; c++) {
    const n = 1 + Math.floor(rand() * 6);
    const zones: RouteZone[] = [];
    // A cluster of SAMs somewhere in the middle, levels 1-5.
    const cx = 300 + rand() * 400;
    const cy = 100 + rand() * 400;
    for (let i = 0; i < n; i++) {
      const gun = samRange(1 + Math.floor(rand() * 5));
      zones.push({
        x: Math.round(cx + (rand() - 0.5) * 300),
        y: Math.round(cy + (rand() - 0.5) * 300),
        r: gun + 6,
        core: gun,
      });
    }
    const src = {
      x: Math.round(rand() * 150),
      y: Math.round(rand() * (H - 1)),
    };
    const dst = {
      x: Math.round(W - 1 - rand() * 300),
      y: Math.round(rand() * (H - 1)),
    };
    // Unavoidable only when the gun itself covers an end.
    const inside = (z: RouteZone, p: { x: number; y: number }) =>
      coversRouteEnd(z.core!, Math.hypot(p.x - z.x, p.y - z.y));
    const avoidable = zones.filter((z) => !inside(z, src) && !inside(z, dst));
    const route = planCruiseRoute(src, dst, zones, W, H);
    const straight = route.length === 2;
    // Was the straight line blocked?
    const line = sampleRoute([src, dst], 1);
    const blocked = line.some((p) =>
      avoidable.some((z) => Math.hypot(p.x - z.x, p.y - z.y) < z.core!),
    );
    if (!straight) detours++;
    if (straight && blocked) {
      fallbacks++;
      continue;
    }
    // The tiles the missile actually flies through (speed 6), and finer.
    for (const p of sampleRoute(route, 1)) {
      for (const z of avoidable) {
        // Gun range is r - 6; flying tiles must stay outside it.
        if (Math.hypot(p.x - z.x, p.y - z.y) <= z.core!) {
          failures.push(
            `case ${c}: enters SAM at ${z.x},${z.y} core ${z.core!.toFixed(1)} by ${(z.core! - Math.hypot(p.x - z.x, p.y - z.y)).toFixed(2)} at ${p.x},${p.y}; src ${src.x},${src.y} dst ${dst.x},${dst.y} dstDist ${Math.hypot(dst.x - z.x, dst.y - z.y).toFixed(2)} srcDist ${Math.hypot(src.x - z.x, src.y - z.y).toFixed(2)}`,
          );
          break;
        }
      }
      if (p.x < 0 || p.y < 0 || p.x >= W || p.y >= H)
        failures.push(`case ${c}: leaves map`);
    }
    let len = 0;
    for (let i = 1; i < route.length; i++)
      len += Math.hypot(
        route[i].x - route[i - 1].x,
        route[i].y - route[i - 1].y,
      );
    worstRatio = Math.max(
      worstRatio,
      len / Math.hypot(dst.x - src.x, dst.y - src.y),
    );
  }
  console.log(
    `cases ${CASES}, detours ${detours}, no-way-round ${fallbacks}, worst length ratio ${worstRatio.toFixed(2)}, failures ${failures.length}`,
  );
  expect(failures.slice(0, 5)).toEqual([]);
});
