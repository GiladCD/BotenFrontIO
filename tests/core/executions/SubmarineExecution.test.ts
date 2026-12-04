import {
  PlayerInfo,
  PlayerType,
  UnitType,
} from "@openfront/engine-api/game/GameTypes";
import { MoveWarshipExecution } from "@openfront/engine/execution/MoveWarshipExecution";
import { NukeExecution } from "@openfront/engine/execution/NukeExecution";
import { StrikeExecution } from "@openfront/engine/execution/StrikeExecution";
import { SubmarineExecution } from "@openfront/engine/execution/SubmarineExecution";
import { WarshipExecution } from "@openfront/engine/execution/WarshipExecution";
import { Game, Player } from "@openfront/engine/game/Game";
import { setup } from "../../util/Setup";
import { expectSnapshotRoundTrip } from "../../util/Snapshot";
import { constructionExecution, executeTicks } from "../../util/utils";

// half_land_half_ocean: 16x16, land at x < 8, ocean at x >= 8.
const MAP = "half_land_half_ocean";
const COAST_X = 7;

let game: Game;
let owner: Player;
let enemy: Player;

function conquerRect(
  p: Player,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
) {
  for (let x = x0; x < x1; x++) {
    for (let y = y0; y < y1; y++) {
      if (game.isLand(game.ref(x, y))) p.conquer(game.ref(x, y));
    }
  }
}

function buildSub(x: number, y: number): SubmarineExecution {
  const exec = new SubmarineExecution(owner, game.ref(x, y));
  game.addExecution(exec);
  executeTicks(game, 2);
  return exec;
}

describe("SubmarineExecution", () => {
  beforeEach(async () => {
    game = await setup(MAP, { infiniteGold: true, instantBuild: true }, [
      new PlayerInfo("owner", PlayerType.Human, null, "owner"),
      new PlayerInfo("enemy", PlayerType.Human, null, "enemy"),
    ]);
    owner = game.player("owner");
    enemy = game.player("enemy");
    conquerRect(owner, 0, 0, 8, 8);
    conquerRect(enemy, 0, 8, 8, 16);
    constructionExecution(game, owner, COAST_X, 2, UnitType.Port);
  });

  test("needs a port and a water target", () => {
    expect(owner.canBuild(UnitType.Submarine, game.ref(12, 2))).toBe(
      game.ref(COAST_X, 2),
    );
    expect(owner.canBuild(UnitType.Submarine, game.ref(2, 2))).toBe(false);
    expect(enemy.canBuild(UnitType.Submarine, game.ref(12, 12))).toBe(false);
  });

  test("leaves port, sails to its station and waits there", () => {
    const sub = buildSub(12, 4).getSubmarine()!;
    expect(sub.type()).toBe(UnitType.Submarine);
    executeTicks(game, 30);
    expect(sub.tile()).toBe(game.ref(12, 4));
    executeTicks(game, 10);
    expect(sub.tile()).toBe(game.ref(12, 4));
  });

  test("moves when ordered, like a warship", () => {
    const sub = buildSub(12, 4).getSubmarine()!;
    executeTicks(game, 30);
    game.addExecution(
      new MoveWarshipExecution(owner, [sub.id()], game.ref(14, 12)),
    );
    executeTicks(game, 30);
    expect(sub.tile()).toBe(game.ref(14, 12));
  });

  test("enemy warships do not attack it while it is hidden", () => {
    constructionExecution(game, enemy, COAST_X, 12, UnitType.Port);
    const sub = buildSub(12, 10).getSubmarine()!;
    executeTicks(game, 20);
    const warship = enemy.buildUnit(UnitType.Warship, game.ref(12, 12), {
      patrolTile: game.ref(12, 12),
    });
    game.addExecution(new WarshipExecution(warship));
    executeTicks(game, 100);
    expect(sub.isActive()).toBe(true);
    expect(warship.targetUnit()).toBeUndefined();
  });

  test("launches an atom bomb without any missile silo", () => {
    const sub = buildSub(12, 4).getSubmarine()!;
    executeTicks(game, 30);
    expect(owner.units(UnitType.MissileSilo)).toHaveLength(0);
    expect(owner.canBuild(UnitType.AtomBomb, game.ref(3, 12))).toBe(sub.tile());
    // Only the small nuke: hydrogen bombs and MIRVs still need a silo.
    expect(owner.canBuild(UnitType.HydrogenBomb, game.ref(3, 12))).toBe(false);
    game.addExecution(
      new NukeExecution(UnitType.AtomBomb, owner, game.ref(3, 12)),
    );
    executeTicks(game, 2);
    expect(owner.units(UnitType.AtomBomb)).toHaveLength(1);
    expect(sub.isInCooldown()).toBe(true);
  });

  test("launches cruise missiles and reloads like a silo", () => {
    const sub = buildSub(12, 4).getSubmarine()!;
    executeTicks(game, 30);
    game.addExecution(
      new StrikeExecution(UnitType.CruiseMissile, owner, game.ref(3, 12)),
    );
    executeTicks(game, 2);
    // The slot is taken at once, so it can't fire twice while surfacing.
    expect(sub.isInCooldown()).toBe(true);
    expect(owner.canBuild(UnitType.CruiseMissile, game.ref(3, 14))).toBe(false);
    executeTicks(game, game.config().SiloCooldown());
    expect(sub.isInCooldown()).toBe(false);
  });

  test("firing a cruise missile reveals it: flashing 5 s before, visible 5 s after", () => {
    const config = game.config();
    expect(config.subRevealBeforeLaunchTicks()).toBe(50);
    expect(config.subRevealAfterLaunchTicks()).toBe(50);
    const sub = buildSub(12, 4).getSubmarine()!;
    executeTicks(game, 30);
    expect(sub.isRevealed()).toBe(false);
    expect(sub.toUpdate().submarineState).toEqual({
      revealed: false,
      launching: false,
    });

    const strike = new StrikeExecution(
      UnitType.CruiseMissile,
      owner,
      game.ref(3, 14),
    );
    game.addExecution(strike);
    executeTicks(game, 2);
    // Surfaced and flashing, no missile yet.
    expect(sub.isRevealed()).toBe(true);
    expect(sub.toUpdate().submarineState).toEqual({
      revealed: true,
      launching: true,
    });
    executeTicks(game, config.subRevealBeforeLaunchTicks() - 3);
    expect(strike.getUnit()).toBeNull();

    executeTicks(game, 3);
    // Away: the missile is fired, the sub still visible but not flashing.
    expect(strike.getUnit()).not.toBeNull();
    expect(sub.toUpdate().submarineState).toEqual({
      revealed: true,
      launching: false,
    });

    executeTicks(game, config.subRevealAfterLaunchTicks() - 1);
    expect(sub.isRevealed()).toBe(false);
    expect(sub.toUpdate().submarineState).toEqual({
      revealed: false,
      launching: false,
    });
  });

  test("an atom bomb from a submarine does not reveal it", () => {
    const sub = buildSub(12, 4).getSubmarine()!;
    executeTicks(game, 30);
    game.addExecution(
      new NukeExecution(UnitType.AtomBomb, owner, game.ref(3, 12)),
    );
    executeTicks(game, 2);
    expect(owner.units(UnitType.AtomBomb)).toHaveLength(1);
    expect(sub.isRevealed()).toBe(false);
  });

  test("has half a warship's health", () => {
    const sub = buildSub(12, 4).getSubmarine()!;
    const warshipHealth = game.config().unitInfo(UnitType.Warship).maxHealth!;
    expect(sub.hasHealth()).toBe(true);
    expect(Number(sub.health())).toBe(warshipHealth / 2);
  });

  test("while revealed, an enemy warship shoots it and can sink it", () => {
    constructionExecution(game, enemy, COAST_X, 12, UnitType.Port);
    const sub = buildSub(12, 10).getSubmarine()!;
    executeTicks(game, 20);
    const warship = enemy.buildUnit(UnitType.Warship, game.ref(13, 13), {
      patrolTile: game.ref(13, 13),
    });
    game.addExecution(new WarshipExecution(warship));
    executeTicks(game, 10);
    expect(warship.targetUnit()).toBeUndefined();

    game.addExecution(
      new StrikeExecution(UnitType.CruiseMissile, owner, game.ref(3, 14)),
    );
    executeTicks(game, 3);
    expect(sub.isRevealed()).toBe(true);
    expect(warship.targetUnit()?.id()).toBe(sub.id());
    const healthAtStart = Number(sub.health());
    executeTicks(game, 25);
    // Hit by at least one shell while showing itself.
    expect(!sub.isActive() || Number(sub.health()) < healthAtStart).toBe(true);
    executeTicks(game, 80);
    expect(sub.isActive()).toBe(false);
  });

  test("sunk while surfacing, it never fires", () => {
    const sub = buildSub(12, 4).getSubmarine()!;
    executeTicks(game, 30);
    const strike = new StrikeExecution(
      UnitType.CruiseMissile,
      owner,
      game.ref(3, 12),
    );
    game.addExecution(strike);
    executeTicks(game, 10);
    sub.delete(true, enemy);
    executeTicks(game, game.config().subRevealBeforeLaunchTicks());
    expect(owner.units(UnitType.CruiseMissile)).toHaveLength(0);
    expect(strike.isActive()).toBe(false);
  });

  test("snapshots a submarine surfacing to fire", async () => {
    buildSub(12, 4);
    executeTicks(game, 30);
    game.addExecution(
      new StrikeExecution(UnitType.CruiseMissile, owner, game.ref(3, 12)),
    );
    executeTicks(game, 10);
    await expectSnapshotRoundTrip(game, MAP, 60);
  });

  test("snapshots pending, sailing and on station", async () => {
    game.addExecution(new SubmarineExecution(owner, game.ref(12, 4)));
    await expectSnapshotRoundTrip(game, MAP, 3);
    executeTicks(game, 3);
    expect(owner.units(UnitType.Submarine)).toHaveLength(1);
    await expectSnapshotRoundTrip(game, MAP, 40);
  });
});
