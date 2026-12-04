import {
  planCruiseRoute,
  RoutePoint,
  RouteZone,
  sampleRoute,
} from "@openfront/engine-lib/game/CruiseRoute";

function distToZone(p: RoutePoint, z: RouteZone): number {
  return Math.hypot(p.x - z.x, p.y - z.y);
}

/** Smallest distance between a route's segments and a zone's centre. */
function clearance(route: RoutePoint[], z: RouteZone): number {
  let best = Infinity;
  for (const p of sampleRoute(route, 0.5))
    best = Math.min(best, distToZone(p, z));
  return best;
}

function length(route: RoutePoint[]): number {
  let total = 0;
  for (let i = 1; i < route.length; i++) {
    total += Math.hypot(
      route[i].x - route[i - 1].x,
      route[i].y - route[i - 1].y,
    );
  }
  return total;
}

describe("planCruiseRoute", () => {
  const src = { x: 10, y: 100 };
  const dst = { x: 190, y: 100 };

  test("flies straight when nothing is in the way", () => {
    expect(
      planCruiseRoute(src, dst, [{ x: 100, y: 10, r: 20 }], 200, 200),
    ).toEqual([src, dst]);
  });

  test("goes around a zone on the straight line, close to the shortest way", () => {
    const zone = { x: 100, y: 100, r: 46 };
    const route = planCruiseRoute(src, dst, [zone], 200, 200);
    expect(route.length).toBeGreaterThan(2);
    expect(route[0]).toEqual(src);
    expect(route[route.length - 1]).toEqual(dst);
    expect(clearance(route, zone)).toBeGreaterThanOrEqual(zone.r - 1);
    // The tangent path round a circle is about 196 here; stay near it.
    expect(length(route)).toBeLessThan(215);
  });

  test("threads between two zones, avoiding both", () => {
    const zones = [
      { x: 100, y: 60, r: 30 },
      { x: 100, y: 150, r: 30 },
    ];
    const route = planCruiseRoute(src, { x: 190, y: 105 }, zones, 200, 200);
    for (const z of zones)
      expect(clearance(route, z)).toBeGreaterThanOrEqual(z.r - 1);
  });

  test("ignores a zone that covers the target: the missile has to fly in", () => {
    const route = planCruiseRoute(
      src,
      dst,
      [{ x: 180, y: 100, r: 30 }],
      200,
      200,
    );
    expect(route).toEqual([src, dst]);
  });

  test("falls back to the straight line when a wall of zones blocks every way", () => {
    const wall = [0, 40, 80, 120, 160, 200].map((y) => ({ x: 100, y, r: 30 }));
    expect(planCruiseRoute(src, dst, wall, 200, 200)).toEqual([src, dst]);
  });

  test("is deterministic", () => {
    const zones = [
      { x: 100, y: 100, r: 46 },
      { x: 60, y: 140, r: 46 },
    ];
    expect(planCruiseRoute(src, dst, zones, 200, 200)).toEqual(
      planCruiseRoute(src, dst, zones, 200, 200),
    );
  });
});

describe("sampleRoute", () => {
  test("spaces points by the step and ends on the target", () => {
    const pts = sampleRoute(
      [
        { x: 0, y: 0 },
        { x: 10, y: 0 },
        { x: 10, y: 10 },
      ],
      3,
    );
    expect(pts[0]).toEqual({ x: 0, y: 0 });
    expect(pts[pts.length - 1]).toEqual({ x: 10, y: 10 });
    expect(pts).toHaveLength(8);
  });
});
