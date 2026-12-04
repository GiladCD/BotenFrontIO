import { GameMapImpl } from "@openfront/engine-lib/game/GameMapImpl";
import {
  addOilPockets,
  chooseOilPocketSites,
  OIL_POCKET_RADIUS,
  oilPocketCount,
  oilPocketShape,
} from "@openfront/engine-lib/game/OilPockets";
import { getSpawnTiles } from "@openfront/engine/execution/Util";

const LAND = 0x80;
const OCEAN = 0x20;

/** A w×h map: land in the `landCols` leftmost columns, ocean elsewhere. */
function coastMap(w: number, h: number, landCols: number): GameMapImpl {
  const bytes = new Uint8Array(w * h);
  let land = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (x < landCols) {
        bytes[y * w + x] = LAND | 5;
        land++;
      } else {
        const depth = Math.min(31, (x - landCols + 1) >> 1);
        bytes[y * w + x] = OCEAN | depth;
      }
    }
  }
  return new GameMapImpl(w, h, bytes, land);
}

describe("oil pockets", () => {
  test("more ocean, more pockets, never more than ten", () => {
    expect(oilPocketCount(10_000)).toBe(0);
    expect(oilPocketCount(20_000)).toBe(1);
    expect(oilPocketCount(200_000)).toBe(4);
    expect(oilPocketCount(1_200_000)).toBe(9);
    expect(oilPocketCount(10_000_000)).toBe(10);
  });

  test("sites are deep ocean, spread out, and the same every time", () => {
    const map = coastMap(400, 300, 40);
    const sites = chooseOilPocketSites(map);
    const ocean = (400 - 40) * 300;
    expect(sites).toHaveLength(oilPocketCount(ocean));
    for (const s of sites) {
      // Depth 8 or more: at least 16 tiles from the coast.
      expect(s.x - 40).toBeGreaterThanOrEqual(15);
      // ...and at most about 37, so it is worth fighting over.
      expect(s.x - 40).toBeLessThanOrEqual(37);
      expect(s.y).toBeGreaterThanOrEqual(24);
    }
    for (let i = 0; i < sites.length; i++) {
      for (let j = i + 1; j < sites.length; j++) {
        const dx = sites[i].x - sites[j].x;
        const dy = sites[i].y - sites[j].y;
        expect(dx * dx + dy * dy).toBeGreaterThanOrEqual(64);
      }
    }
    expect(chooseOilPocketSites(coastMap(400, 300, 40))).toEqual(sites);
  });

  test("a small sea gets none", () => {
    expect(chooseOilPocketSites(coastMap(100, 100, 30))).toEqual([]);
  });

  test("each pocket is its own random, connected blob", () => {
    const shapes = [1, 2, 3, 4, 5].map((seed) => oilPocketShape(seed));
    for (const shape of shapes) {
      expect(shape.length).toBeGreaterThanOrEqual(9);
      expect(shape.length).toBeLessThanOrEqual(20);
      expect(shape).toContainEqual([0, 0]);
      for (const [dx, dy] of shape) {
        expect(Math.abs(dx)).toBeLessThanOrEqual(OIL_POCKET_RADIUS);
        expect(Math.abs(dy)).toBeLessThanOrEqual(OIL_POCKET_RADIUS);
      }
      // One island: every tile reachable from the centre.
      const left = new Set(shape.map(([x, y]) => `${x},${y}`));
      const queue = ["0,0"];
      left.delete("0,0");
      while (queue.length > 0) {
        const [x, y] = queue.pop()!.split(",").map(Number);
        for (const n of [
          `${x + 1},${y}`,
          `${x - 1},${y}`,
          `${x},${y + 1}`,
          `${x},${y - 1}`,
        ]) {
          if (left.delete(n)) queue.push(n);
        }
      }
      expect(left.size).toBe(0);
    }
    // Not all the same shape, and the same seed gives the same one.
    const keys = new Set(shapes.map((s) => JSON.stringify([...s].sort())));
    expect(keys.size).toBeGreaterThan(1);
    expect(oilPocketShape(3)).toEqual(shapes[2]);
  });

  test("raising pockets makes small islands on both maps", () => {
    const map = coastMap(400, 300, 40);
    const mini = coastMap(200, 150, 20);
    const landBefore = map.numLandTiles();
    addOilPockets(map, mini);
    const pockets = map.oilPockets();
    expect(pockets.length).toBeGreaterThan(0);
    expect(mini.oilPockets()).toHaveLength(pockets.length);

    for (const p of pockets) {
      expect(p.radius).toBeLessThanOrEqual(OIL_POCKET_RADIUS);
      const centre = map.ref(p.x, p.y);
      expect(map.isLand(centre)).toBe(true);
      expect(map.isOilPocket(centre)).toBe(true);
      let tiles = 0;
      let shore = 0;
      for (let dy = -4; dy <= 4; dy++) {
        for (let dx = -4; dx <= 4; dx++) {
          const t = map.ref(p.x + dx, p.y + dy);
          if (map.isOilPocket(t)) {
            tiles++;
            if (map.isShoreline(t)) shore++;
          } else {
            expect(map.isWater(t)).toBe(true);
          }
        }
      }
      expect(tiles).toBeGreaterThanOrEqual(9);
      expect(tiles).toBeLessThanOrEqual(20);
      expect(shore).toBeGreaterThan(0);
      const m = mini
        .oilPockets()
        .find((q) => q.x === p.x >> 1 && q.y === p.y >> 1);
      expect(m).toBeDefined();
      expect(mini.isLand(mini.ref(m!.x, m!.y))).toBe(true);
    }
    // Water beside a pocket is shoreline.
    const p = pockets[0];
    let x = p.x;
    while (map.isOilPocket(map.ref(x, p.y))) x++;
    expect(map.isShoreline(map.ref(x, p.y))).toBe(true);
    expect(map.numLandTiles()).toBeGreaterThan(landBefore);
    // Ordinary land is not a pocket.
    expect(map.isOilPocket(map.ref(5, 5))).toBe(false);
  });

  test("nobody spawns on a pocket", () => {
    const map = coastMap(400, 300, 40);
    addOilPockets(map, coastMap(200, 150, 20));
    const p = map.oilPockets()[0];
    expect(getSpawnTiles(map, map.ref(p.x, p.y))).toEqual([]);
    expect(getSpawnTiles(map, map.ref(p.x, p.y), true)).toBeNull();
  });
});
