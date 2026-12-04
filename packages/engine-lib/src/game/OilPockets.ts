import { PseudoRandom } from "../PseudoRandom";
import { GameMapImpl } from "./GameMapImpl";

/** Furthest, in full-map tiles, a pocket's land reaches from its centre. */
export const OIL_POCKET_RADIUS = 3;
/** Fewest and most tiles of land in a pocket. */
const MIN_POCKET_TILES = 9;
const MAX_POCKET_TILES = 20;
/** Most pockets any map gets. */
const MAX_POCKETS = 10;
/** No pockets on maps with less open ocean than this. */
const MIN_OCEAN_TILES = 15_000;
/**
 * Least water depth (floor(distance to land / 2)) a pocket centre needs: 8
 * puts it at least 16 tiles out, beyond the structure spacing of anything on
 * the coast, so a whole rig fits.
 */
const MIN_DEPTH = 8;
/**
 * Most water depth a pocket centre may have: 18 keeps it within about 37
 * tiles of a coast, close enough that someone will want to fight for it.
 */
const MAX_DEPTH = 18;
/** Tiles a pocket keeps from the map's edge. */
const EDGE_MARGIN = 24;
/** Candidate centres are sampled on a grid this coarse. */
const STRIDE = 3;

/**
 * How many pockets a map with this much open ocean gets: about one per
 * 120×120 tiles' worth of sea (the square root keeps big maps from getting
 * dozens), from 1 on small seas to MAX_POCKETS.
 */
export function oilPocketCount(oceanTiles: number): number {
  if (oceanTiles < MIN_OCEAN_TILES) return 0;
  let root = 0;
  while ((root + 1) * (root + 1) <= oceanTiles) root++;
  return Math.max(1, Math.min(MAX_POCKETS, Math.round(root / 120)));
}

/**
 * Where a map's oil pockets go, as centres in its own tiles. Pure and
 * deterministic: the same terrain always gives the same sites, on every
 * client and on every reload of a snapshot. Sites are open ocean (not lakes),
 * 16 to 37 tiles off a coast, spread out across the sea.
 */
export function chooseOilPocketSites(
  map: GameMapImpl,
): { x: number; y: number }[] {
  const w = map.width();
  const h = map.height();
  let oceanTiles = 0;
  const candidates: number[] = [];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const t = y * w + x;
      if (map.isLand(t) || !map.isOcean(t)) continue;
      oceanTiles++;
      if (
        x % STRIDE === 0 &&
        y % STRIDE === 0 &&
        x >= EDGE_MARGIN &&
        y >= EDGE_MARGIN &&
        x < w - EDGE_MARGIN &&
        y < h - EDGE_MARGIN &&
        map.magnitude(t) >= MIN_DEPTH &&
        map.magnitude(t) <= MAX_DEPTH
      ) {
        candidates.push(t);
      }
    }
  }
  const count = oilPocketCount(oceanTiles);
  if (count === 0 || candidates.length === 0) return [];

  // Spread: start with pockets about 70% of the sea's per-pocket square
  // apart, halving that until the count fits.
  let sideRoot = 0;
  const perPocket = Math.floor(oceanTiles / count);
  while ((sideRoot + 1) * (sideRoot + 1) <= perPocket) sideRoot++;
  let spacing = Math.floor((sideRoot * 7) / 10);

  const random = new PseudoRandom(w * 7919 + h * 104_729 + candidates.length);
  const sites: { x: number; y: number }[] = [];
  while (sites.length < count && spacing >= 8) {
    const spacing2 = spacing * spacing;
    for (
      let attempt = 0;
      attempt < count * 40 && sites.length < count;
      attempt++
    ) {
      const t = candidates[random.nextInt(0, candidates.length)];
      const x = t % w;
      const y = (t - x) / w;
      const clear = sites.every(
        (s) => (s.x - x) * (s.x - x) + (s.y - y) * (s.y - y) >= spacing2,
      );
      if (clear) sites.push({ x, y });
    }
    spacing >>= 1;
  }
  return sites;
}

/**
 * A pocket's shape: a random blob of 9 to 20 tiles grown out from the centre
 * one neighbour at a time (preferring tiles that touch two or more), so it is always one connected island, never more
 * than OIL_POCKET_RADIUS tiles from the centre. The same seed always gives
 * the same blob.
 */
export function oilPocketShape(seed: number): [number, number][] {
  const random = new PseudoRandom(seed);
  const size = random.nextInt(MIN_POCKET_TILES, MAX_POCKET_TILES + 1);
  const cells: [number, number][] = [[0, 0]];
  const taken = new Set<number>([0]);
  const key = (dx: number, dy: number) => (dy + 16) * 33 + (dx + 16);
  const steps: [number, number][] = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ];
  while (cells.length < size) {
    const [cx, cy] = cells[random.nextInt(0, cells.length)];
    const [sx, sy] = steps[random.nextInt(0, 4)];
    const dx = cx + sx;
    const dy = cy + sy;
    if (
      Math.abs(dx) > OIL_POCKET_RADIUS ||
      Math.abs(dy) > OIL_POCKET_RADIUS ||
      taken.has(key(dx, dy))
    ) {
      continue;
    }
    // Chunky, not stringy: a tile touching only one other is usually passed
    // over, so thin arms are rare.
    let touching = 0;
    for (const [ax, ay] of steps) {
      if (taken.has(key(dx + ax, dy + ay))) touching++;
    }
    if (touching < 2 && !random.chance(4)) continue;
    taken.add(key(dx, dy));
    cells.push([dx, dy]);
  }
  return cells;
}

/**
 * The same blob on the half-scale mini map: every mini tile that covers any
 * of the pocket's tiles.
 */
function miniShape(
  x: number,
  y: number,
  shape: readonly [number, number][],
): [number, number][] {
  const mx = x >> 1;
  const my = y >> 1;
  const seen = new Set<string>();
  const out: [number, number][] = [];
  for (const [dx, dy] of shape) {
    const ox = ((x + dx) >> 1) - mx;
    const oy = ((y + dy) >> 1) - my;
    const k = `${ox},${oy}`;
    if (!seen.has(k)) {
      seen.add(k);
      out.push([ox, oy]);
    }
  }
  return out;
}

/**
 * Raises the oil pockets on a game map and its half-scale mini map (the
 * pathfinding map). Called once per load, before either map is used.
 */
export function addOilPockets(map: GameMapImpl, miniMap: GameMapImpl): void {
  for (const { x, y } of chooseOilPocketSites(map)) {
    const shape = oilPocketShape(x * 65_537 + y * 257 + map.width());
    map.addOilPocket(x, y, shape);
    miniMap.addOilPocket(x >> 1, y >> 1, miniShape(x, y, shape));
  }
}
