import {
  PlayerInfo,
  PlayerType,
  UnitType,
} from "@openfront/engine-api/game/GameTypes";
import { StrikeExecution } from "@openfront/engine/execution/StrikeExecution";
import { Game, Player, Unit } from "@openfront/engine/game/Game";
import { setup } from "../../util/Setup";
import { constructionExecution, executeTicks } from "../../util/utils";

// Cruise missiles against several SAMs of different levels, with targets in
// the open, behind SAMs and under them, flown by the real engine. Ranges are
// scaled down to fit the 200×200 test map: level n reaches 15 + 5n tiles.
const range = (level: number) => 15 + 5 * level;

let game: Game;
let attacker: Player;
let defender: Player;

function conquerRect(
  p: Player,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
) {
  for (let x = x0; x < x1; x++)
    for (let y = y0; y < y1; y++) p.conquer(game.ref(x, y));
}

beforeEach(async () => {
  game = await setup("big_plains", { infiniteGold: true, instantBuild: true }, [
    new PlayerInfo("attacker", PlayerType.Human, null, "attacker"),
    new PlayerInfo("defender", PlayerType.Human, null, "defender"),
  ]);
  attacker = game.player("attacker");
  defender = game.player("defender");
  conquerRect(attacker, 0, 0, 40, 200);
  conquerRect(defender, 40, 0, 200, 200);
  vi.spyOn(game.config(), "samRange").mockImplementation(range);
  vi.spyOn(game.config(), "strikeRange").mockReturnValue(400);
});

function trySam(x: number, y: number, level: number): Unit | undefined {
  constructionExecution(game, defender, x, y, UnitType.SAMLauncher);
  const u = defender
    .units(UnitType.SAMLauncher)
    .find((s) => s.tile() === game.ref(x, y));
  if (u === undefined) return undefined;
  for (let l = 1; l < level; l++) u.increaseLevel();
  return u;
}

function sam(x: number, y: number, level: number): Unit {
  const u = trySam(x, y, level);
  if (u === undefined) throw new Error(`no SAM at ${x},${y}`);
  return u;
}

/**
 * Fires at (tx, ty) from a silo at (sx, sy) and follows the missile tick by
 * tick. Returns whether it hit, and the closest it came to each SAM's edge.
 */
function fire(sx: number, sy: number, tx: number, ty: number, sams: Unit[]) {
  constructionExecution(game, attacker, sx, sy, UnitType.MissileSilo);
  constructionExecution(game, defender, tx, ty, UnitType.City);
  const city = defender
    .units(UnitType.City)
    .find((c) => c.tile() === game.ref(tx, ty));
  if (city === undefined) return null;
  const exec = new StrikeExecution(
    UnitType.CruiseMissile,
    attacker,
    game.ref(tx, ty),
  );
  game.addExecution(exec);
  executeTicks(game, 2);
  const missile = exec.getUnit()!;
  const margin = sams.map(() => Infinity);
  for (let t = 0; t < 400 && exec.isActive(); t++) {
    game.executeNextTick();
    if (!missile.isActive()) break;
    sams.forEach((s, i) => {
      const d = Math.sqrt(game.euclideanDistSquared(missile.tile(), s.tile()));
      margin[i] = Math.min(margin[i], d - range(s.level()));
    });
  }
  return { hit: !city.isActive(), margin, path: missile.trajectory() };
}

const underAnySam = (sams: Unit[], x: number, y: number) =>
  sams.some(
    (s) =>
      Math.sqrt(game.euclideanDistSquared(game.ref(x, y), s.tile())) <=
      range(s.level()),
  );

describe("cruise missiles against SAM clusters", () => {
  test("target behind a line of three SAMs: goes round the end of the line", () => {
    const sams = [sam(100, 60, 1), sam(100, 100, 3), sam(100, 140, 2)];
    const r = fire(10, 100, 170, 100, sams)!;
    expect(r.hit).toBe(true);
    for (const m of r.margin) expect(m).toBeGreaterThan(0);
  });

  test("target behind two overlapping high-level SAMs", () => {
    const sams = [sam(110, 90, 5), sam(115, 120, 4)];
    const r = fire(10, 100, 180, 110, sams)!;
    expect(r.hit).toBe(true);
    for (const m of r.margin) expect(m).toBeGreaterThan(0);
  });

  test("threads the gap between two SAMs when it is wide enough", () => {
    const sams = [sam(100, 40, 2), sam(100, 160, 2)];
    const r = fire(10, 100, 180, 100, sams)!;
    expect(r.hit).toBe(true);
    // Straight through the middle: no detour needed.
    expect(r.path.every((t) => game.y(t) === 100)).toBe(true);
    for (const m of r.margin) expect(m).toBeGreaterThan(0);
  });

  test("target inside a ring of SAMs: shot down", () => {
    const sams = [
      sam(150, 80, 2),
      sam(150, 120, 2),
      sam(130, 100, 2),
      sam(170, 100, 2),
    ];
    expect(underAnySam(sams, 150, 100)).toBe(true);
    const r = fire(10, 100, 150, 100, sams)!;
    expect(r.hit).toBe(false);
  });

  test("target just outside a SAM's circle, inside its clearance: still goes round", () => {
    // The target is 42 tiles from a 40-tile SAM: within the 6-tile clearance
    // but out of the gun. The route must not cut through the circle.
    const sams = [sam(140, 46, 5), sam(114, 37, 3), sam(112, 132, 2)];
    const r = fire(10, 70, 171, 75, sams)!;
    expect(r.hit).toBe(true);
    for (const m of r.margin) expect(m).toBeGreaterThan(0);
  });

  test("random clusters: never enters an avoidable SAM circle, hits whenever the target is outside every circle", () => {
    let seed = 7;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 2 ** 32;
    };
    let hits = 0;
    let downs = 0;
    let sealed = 0;
    for (let c = 0; c < 150; c++) {
      // Fresh state per case: clear the defender's buildings.
      for (const u of [...defender.units(), ...attacker.units()])
        u.delete(false);
      const sams: Unit[] = [];
      const n = 2 + Math.floor(rand() * 4);
      for (let i = 0; i < n; i++) {
        const x = 70 + Math.floor(rand() * 100);
        const y = 20 + Math.floor(rand() * 160);
        if (
          sams.some(
            (s) =>
              game.euclideanDistSquared(s.tile(), game.ref(x, y)) < 16 * 16,
          )
        )
          continue;
        const u = trySam(x, y, 1 + Math.floor(rand() * 5));
        if (u !== undefined) sams.push(u);
      }
      const tx = 150 + Math.floor(rand() * 45);
      const ty = 10 + Math.floor(rand() * 180);
      if (
        sams.some(
          (s) =>
            game.euclideanDistSquared(s.tile(), game.ref(tx, ty)) < 16 * 16,
        )
      )
        continue;
      const covered = underAnySam(sams, tx, ty);
      const r = fire(10, 20 + Math.floor(rand() * 160), tx, ty, sams);
      if (r === null) continue; // the city could not be placed there
      // Every tile the missile flew through, after the launcher.
      const crossed = r.path
        .slice(1)
        .some((t) =>
          sams.some(
            (s) =>
              Math.sqrt(game.euclideanDistSquared(t, s.tile())) <=
              range(s.level()),
          ),
        );
      // It lives exactly when its route stays out of every circle.
      expect(r.hit, `case ${c}`).toBe(!crossed);
      if (covered) {
        expect(r.hit, `case ${c}: target under a SAM`).toBe(false);
        downs++;
      } else if (crossed) {
        // Out in the open but walled off by overlapping circles.
        sealed++;
      } else {
        for (const m of r.margin) expect(m, `case ${c}`).toBeGreaterThan(0);
        hits++;
      }
    }
    console.log(
      `engine cases: ${hits} went round and hit, ${downs} target under a SAM, ${sealed} walled off`,
    );
    expect(hits).toBeGreaterThan(5);
    expect(downs).toBeGreaterThan(2);
  });
});
