import {
  PlayerInfo,
  PlayerType,
  UnitType,
} from "@openfront/engine-api/game/GameTypes";
import { AllianceRequestExecution } from "@openfront/engine/execution/alliance/AllianceRequestExecution";
import { StrikeExecution } from "@openfront/engine/execution/StrikeExecution";
import { Game, Player } from "@openfront/engine/game/Game";
import { setup } from "../../util/Setup";
import { expectSnapshotRoundTrip } from "../../util/Snapshot";
import { constructionExecution, executeTicks } from "../../util/utils";

const MAP = "big_plains";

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
  for (let x = x0; x < x1; x++) {
    for (let y = y0; y < y1; y++) {
      p.conquer(game.ref(x, y));
    }
  }
}

function launch(
  x: number,
  y: number,
  type: UnitType.CruiseMissile = UnitType.CruiseMissile,
): StrikeExecution {
  const exec = new StrikeExecution(type, attacker, game.ref(x, y));
  game.addExecution(exec);
  executeTicks(game, 2);
  return exec;
}

function runUntilDone(exec: StrikeExecution, maxTicks = 500): number {
  let ticks = 0;
  while (exec.isActive() && ticks < maxTicks) {
    game.executeNextTick();
    ticks++;
  }
  return ticks;
}

describe("StrikeExecution: blast and targeting", () => {
  beforeEach(async () => {
    game = await setup(MAP, { infiniteGold: true, instantBuild: true }, [
      new PlayerInfo("attacker", PlayerType.Human, null, "attacker"),
      new PlayerInfo("defender", PlayerType.Human, null, "defender"),
    ]);
    attacker = game.player("attacker");
    defender = game.player("defender");
    conquerRect(attacker, 0, 0, 80, 200);
    conquerRect(defender, 80, 0, 200, 200);
    attacker.addTroops(100_000);
    defender.addTroops(100_000);
  });

  test("never targets the attacker's own or a friend's land", () => {
    constructionExecution(game, attacker, 10, 100, UnitType.MissileSilo);
    expect(attacker.canBuild(UnitType.CruiseMissile, game.ref(60, 100))).toBe(
      false,
    );
    game.addExecution(new AllianceRequestExecution(attacker, defender.id()));
    game.executeNextTick();
    game.addExecution(new AllianceRequestExecution(defender, attacker.id()));
    executeTicks(game, 2);
    expect(attacker.isAlliedWith(defender)).toBe(true);
    expect(attacker.canBuild(UnitType.CruiseMissile, game.ref(100, 100))).toBe(
      false,
    );
  });

  test("refuses a strike whose blast would reach the attacker's structures", () => {
    constructionExecution(game, attacker, 10, 100, UnitType.MissileSilo);
    constructionExecution(game, attacker, 78, 100, UnitType.City);
    // Two tiles over the border, within the blast of the attacker's city.
    expect(attacker.canBuild(UnitType.CruiseMissile, game.ref(81, 100))).toBe(
      false,
    );
  });

  test("destroys the structure it hits and knocks out a small patch of land", () => {
    constructionExecution(game, attacker, 10, 100, UnitType.MissileSilo);
    constructionExecution(game, defender, 120, 100, UnitType.City);
    constructionExecution(game, defender, 120, 130, UnitType.City);
    const [hit, spared] = defender.units(UnitType.City);
    const tilesBefore = defender.numTilesOwned();
    const troopsBefore = defender.troops();

    const exec = launch(120, 100, UnitType.CruiseMissile);
    expect(attacker.units(UnitType.CruiseMissile)).toHaveLength(1);
    runUntilDone(exec);

    expect(hit.isActive()).toBe(false);
    expect(spared.isActive()).toBe(true);
    expect(attacker.units(UnitType.CruiseMissile)).toHaveLength(0);
    // The inner circle is knocked loose: no longer the defender's, and not
    // the attacker's either.
    expect(game.hasOwner(game.ref(120, 100))).toBe(false);
    const lost = tilesBefore - defender.numTilesOwned();
    const { inner } = game.config().cruiseMissileMagnitude();
    expect(lost).toBeGreaterThan(0);
    expect(lost).toBeLessThanOrEqual((2 * inner + 1) ** 2);
    expect(defender.troops()).toBeLessThan(troopsBefore);
  });

  test("there are no airstrikes or airfields any more", () => {
    expect(Object.values(UnitType)).not.toContain("Airstrike");
    expect(Object.values(UnitType)).not.toContain("Airfield");
  });

  test("snapshots pending and in flight", async () => {
    constructionExecution(game, attacker, 10, 100, UnitType.MissileSilo);
    constructionExecution(game, defender, 120, 100, UnitType.City);
    game.addExecution(
      new StrikeExecution(UnitType.CruiseMissile, attacker, game.ref(120, 100)),
    );
    await expectSnapshotRoundTrip(game, MAP, 3);
    executeTicks(game, 4);
    expect(attacker.units(UnitType.CruiseMissile)).toHaveLength(1);
    await expectSnapshotRoundTrip(game, MAP, 20);
  });
});

describe("StrikeExecution: cruise missiles", () => {
  beforeEach(async () => {
    game = await setup(MAP, { infiniteGold: true, instantBuild: true }, [
      new PlayerInfo("attacker", PlayerType.Human, null, "attacker"),
      new PlayerInfo("defender", PlayerType.Human, null, "defender"),
    ]);
    attacker = game.player("attacker");
    defender = game.player("defender");
    conquerRect(attacker, 0, 0, 80, 200);
    conquerRect(defender, 80, 0, 200, 200);
    attacker.addTroops(100_000);
    defender.addTroops(100_000);
  });

  test("a cruise missile costs 400k and has a very long range", () => {
    vi.spyOn(game.config(), "infiniteGold").mockReturnValue(false);
    const cost = (type: UnitType) =>
      game.config().unitInfo(type).cost(game, attacker);
    expect(cost(UnitType.CruiseMissile)).toBe(400_000n);
    expect(game.config().strikeRange(UnitType.CruiseMissile)).toBe(450);
  });

  test("fires from a missile silo and destroys its target", () => {
    expect(attacker.canBuild(UnitType.CruiseMissile, game.ref(150, 100))).toBe(
      false,
    );
    constructionExecution(game, attacker, 10, 100, UnitType.MissileSilo);
    constructionExecution(game, defender, 150, 100, UnitType.City);
    const city = defender.units(UnitType.City)[0];
    const exec = launch(150, 100, UnitType.CruiseMissile);
    expect(attacker.units(UnitType.CruiseMissile)).toHaveLength(1);
    expect(attacker.units(UnitType.MissileSilo)[0].isInCooldown()).toBe(true);
    runUntilDone(exec);
    expect(city.isActive()).toBe(false);
    expect(exec.getUnit()!.reachedTarget()).toBe(true);
  });

  test("a SAM's gatling gun downs every cruise missile, with no cooldown", () => {
    constructionExecution(game, attacker, 10, 60, UnitType.MissileSilo);
    constructionExecution(game, attacker, 10, 140, UnitType.MissileSilo);
    constructionExecution(game, defender, 150, 100, UnitType.City);
    constructionExecution(game, defender, 160, 100, UnitType.SAMLauncher);
    const city = defender.units(UnitType.City)[0];
    const first = launch(150, 100, UnitType.CruiseMissile);
    const second = launch(150, 100, UnitType.CruiseMissile);
    runUntilDone(first);
    runUntilDone(second);
    for (const exec of [first, second]) {
      expect(exec.getUnit()!.isActive()).toBe(false);
      expect(exec.getUnit()!.reachedTarget()).toBe(false);
    }
    expect(city.isActive()).toBe(true);
  });

  test("the gun reaches as far as the SAM's drawn range", () => {
    constructionExecution(game, attacker, 10, 100, UnitType.MissileSilo);
    constructionExecution(game, defender, 150, 100, UnitType.City);
    const range = game.config().samRange(1);
    expect(game.config().samGatlingRange(1)).toBe(range);
    // Near the edge of the SAM's range, well away from the SAM itself.
    constructionExecution(
      game,
      defender,
      150,
      100 + range - 3,
      UnitType.SAMLauncher,
    );
    const city = defender.units(UnitType.City)[0];
    const exec = launch(150, 100, UnitType.CruiseMissile);
    runUntilDone(exec);
    expect(exec.getUnit()!.reachedTarget()).toBe(false);
    expect(city.isActive()).toBe(true);
  });

  test("routes around a SAM gun between the launcher and the target", () => {
    constructionExecution(game, attacker, 10, 100, UnitType.MissileSilo);
    constructionExecution(game, defender, 190, 100, UnitType.City);
    // Right on the straight line; its gun covers neither end.
    constructionExecution(game, defender, 100, 100, UnitType.SAMLauncher);
    const sam = defender.units(UnitType.SAMLauncher)[0];
    const city = defender.units(UnitType.City)[0];
    const exec = launch(190, 100, UnitType.CruiseMissile);
    const path = exec.getUnit()!.trajectory();
    const gun = game.config().samGatlingRange(sam.level());
    for (const t of path) {
      expect(game.euclideanDistSquared(t, sam.tile())).toBeGreaterThan(
        gun * gun,
      );
    }
    // A detour, not the straight line.
    expect(path.some((t) => Math.abs(game.y(t) - 100) > gun)).toBe(true);
    expect(path[path.length - 1]).toBe(game.ref(190, 100));
    runUntilDone(exec);
    expect(exec.getUnit()!.reachedTarget()).toBe(true);
    expect(city.isActive()).toBe(false);
    expect(sam.isActive()).toBe(true);
  });

  test("flies straight when no gun is in the way", () => {
    constructionExecution(game, attacker, 10, 100, UnitType.MissileSilo);
    constructionExecution(game, defender, 150, 100, UnitType.City);
    constructionExecution(game, defender, 150, 190, UnitType.SAMLauncher);
    const exec = launch(150, 100, UnitType.CruiseMissile);
    const path = exec.getUnit()!.trajectory();
    expect(path.every((t) => game.y(t) === 100)).toBe(true);
  });

  test("SAM missiles leave cruise missiles to the gun", () => {
    constructionExecution(game, attacker, 10, 100, UnitType.MissileSilo);
    constructionExecution(game, defender, 150, 100, UnitType.City);
    // Covers the flight path with missiles but not with its gun.
    constructionExecution(game, defender, 100, 160, UnitType.SAMLauncher);
    const city = defender.units(UnitType.City)[0];
    runUntilDone(launch(150, 100, UnitType.CruiseMissile));
    expect(defender.units(UnitType.SAMMissile)).toHaveLength(0);
    expect(city.isActive()).toBe(false);
  });

  test("snapshots a cruise missile on a detour", async () => {
    constructionExecution(game, attacker, 10, 100, UnitType.MissileSilo);
    constructionExecution(game, defender, 190, 100, UnitType.City);
    constructionExecution(game, defender, 100, 100, UnitType.SAMLauncher);
    game.addExecution(
      new StrikeExecution(UnitType.CruiseMissile, attacker, game.ref(190, 100)),
    );
    executeTicks(game, 6);
    await expectSnapshotRoundTrip(game, MAP, 40);
  });

  test("snapshots a cruise missile in flight", async () => {
    constructionExecution(game, attacker, 10, 100, UnitType.MissileSilo);
    constructionExecution(game, defender, 150, 100, UnitType.City);
    game.addExecution(
      new StrikeExecution(UnitType.CruiseMissile, attacker, game.ref(150, 100)),
    );
    await expectSnapshotRoundTrip(game, MAP, 3);
    executeTicks(game, 4);
    expect(attacker.units(UnitType.CruiseMissile)).toHaveLength(1);
    await expectSnapshotRoundTrip(game, MAP, 30);
  });
});
