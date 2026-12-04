import {
  PlayerInfo,
  PlayerType,
  UnitType,
} from "@openfront/engine-api/game/GameTypes";
import { cruiseMissileCost } from "@openfront/engine/configuration/EngineConfig";
import { MoveWarshipExecution } from "@openfront/engine/execution/MoveWarshipExecution";
import { NukeExecution } from "@openfront/engine/execution/NukeExecution";
import { StrikeExecution } from "@openfront/engine/execution/StrikeExecution";
import { SubmarineExecution } from "@openfront/engine/execution/SubmarineExecution";
import { WarshipExecution } from "@openfront/engine/execution/WarshipExecution";
import { Game, Player, Unit } from "@openfront/engine/game/Game";
import { setup } from "../../util/Setup";
import { expectSnapshotRoundTrip } from "../../util/Snapshot";
import { TestConfig } from "../../util/TestConfig";
import { constructionExecution, executeTicks } from "../../util/utils";

// half_land_half_ocean: 16x16, land at x < 8, ocean at x >= 8.
const MAP = "half_land_half_ocean";

class NavalConfig extends TestConfig {
  override structureMinDist(): number {
    return 2;
  }
  // The test map is 16 tiles across: shrink the ranges to fit.
  override sonarRange(): number {
    return 6;
  }
  override navalMinePlacementRange(): number {
    return 5;
  }
}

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

beforeEach(async () => {
  game = await setup(
    MAP,
    { instantBuild: true },
    [
      new PlayerInfo("owner", PlayerType.Human, null, "owner"),
      new PlayerInfo("enemy", PlayerType.Human, null, "enemy"),
    ],
    undefined,
    NavalConfig,
  );
  owner = game.player("owner");
  enemy = game.player("enemy");
  owner.addGold(100_000_000n);
  enemy.addGold(100_000_000n);
  conquerRect(owner, 0, 0, 8, 8);
  conquerRect(enemy, 0, 8, 8, 16);
  constructionExecution(game, owner, 7, 2, UnitType.Port);
});

function buildSub(x: number, y: number): Unit {
  const exec = new SubmarineExecution(owner, game.ref(x, y));
  game.addExecution(exec);
  executeTicks(game, 2);
  return exec.getSubmarine()!;
}

function moveTo(unit: Unit, x: number, y: number, ticks = 20) {
  game.addExecution(
    new MoveWarshipExecution(unit.owner(), [unit.id()], game.ref(x, y)),
  );
  executeTicks(game, ticks);
}

describe("sonar station", () => {
  test("is built on the coast", () => {
    expect(enemy.canBuild(UnitType.SonarStation, game.ref(7, 12))).not.toBe(
      false,
    );
    // Never on someone else's land.
    expect(enemy.canBuild(UnitType.SonarStation, game.ref(7, 3))).toBe(false);
  });

  test("reveals an enemy submarine in range, and loses it when it leaves", () => {
    constructionExecution(game, enemy, 7, 13, UnitType.SonarStation);
    const sub = buildSub(13, 2);
    executeTicks(game, 15);
    expect(sub.isRevealed()).toBe(false);

    moveTo(sub, 10, 12);
    expect(sub.isRevealed()).toBe(true);

    moveTo(sub, 13, 2);
    expect(sub.isRevealed()).toBe(false);
  });

  test("its owner's own submarines stay hidden", () => {
    constructionExecution(game, owner, 7, 5, UnitType.SonarStation);
    const sub = buildSub(10, 5);
    executeTicks(game, 15);
    expect(sub.isRevealed()).toBe(false);
  });

  test("an enemy warship hunts a sub the sonar has found", () => {
    constructionExecution(game, enemy, 7, 12, UnitType.Port);
    constructionExecution(game, enemy, 7, 14, UnitType.SonarStation);
    const sub = buildSub(11, 13);
    executeTicks(game, 15);
    const warship = enemy.buildUnit(UnitType.Warship, game.ref(13, 13), {
      patrolTile: game.ref(13, 13),
    });
    game.addExecution(new WarshipExecution(warship));
    executeTicks(game, 3);
    expect(sub.isRevealed()).toBe(true);
    expect(warship.targetUnit()?.id()).toBe(sub.id());
  });

  test("is wrecked by a cruise missile like any structure", () => {
    constructionExecution(game, enemy, 7, 13, UnitType.SonarStation);
    constructionExecution(game, owner, 3, 3, UnitType.MissileSilo);
    const sonar = enemy.units(UnitType.SonarStation)[0];
    game.addExecution(
      new StrikeExecution(UnitType.CruiseMissile, owner, sonar.tile()),
    );
    executeTicks(game, 20);
    expect(sonar.isActive()).toBe(false);
  });

  test("snapshots a sonar watching a sub", async () => {
    constructionExecution(game, enemy, 7, 13, UnitType.SonarStation);
    buildSub(10, 12);
    executeTicks(game, 10);
    await expectSnapshotRoundTrip(game, MAP, 30);
  });
});

describe("naval mines", () => {
  test("go on open water near their layer's land, spaced apart", () => {
    expect(owner.canBuild(UnitType.NavalMine, game.ref(3, 3))).toBe(false);
    expect(owner.canBuild(UnitType.NavalMine, game.ref(10, 3))).not.toBe(false);
    // More than the placement range from any of the owner's land.
    expect(owner.canBuild(UnitType.NavalMine, game.ref(14, 3))).toBe(false);
    constructionExecution(game, owner, 10, 3, UnitType.NavalMine);
    expect(owner.units(UnitType.NavalMine)).toHaveLength(1);
    expect(owner.canBuild(UnitType.NavalMine, game.ref(11, 4))).toBe(false);
    expect(owner.canBuild(UnitType.NavalMine, game.ref(10, 8))).not.toBe(false);
  });

  test("cost like a defense post", () => {
    const config = game.config();
    const mine = config.unitInfo(UnitType.NavalMine).cost(game, owner);
    const post = config.unitInfo(UnitType.DefensePost).cost(game, owner);
    expect(mine).toBe(post);
    expect(mine).toBe(50_000n);
  });

  test("sinks an enemy transport that sails into it", () => {
    constructionExecution(game, owner, 10, 3, UnitType.NavalMine);
    const mine = owner.units(UnitType.NavalMine)[0];
    const boat = enemy.buildUnit(UnitType.TransportShip, game.ref(12, 4), {
      troops: 100,
    });
    executeTicks(game, 2);
    expect(boat.isActive()).toBe(false);
    expect(mine.isActive()).toBe(false);
  });

  test("damages an enemy warship, which survives one", () => {
    constructionExecution(game, owner, 10, 3, UnitType.NavalMine);
    const warship = enemy.buildUnit(UnitType.Warship, game.ref(11, 5), {
      patrolTile: game.ref(11, 5),
    });
    executeTicks(game, 2);
    expect(warship.isActive()).toBe(true);
    const max = game.config().unitInfo(UnitType.Warship).maxHealth!;
    expect(Number(warship.health())).toBe(
      max - game.config().navalMineWarshipDamage(),
    );
    expect(owner.units(UnitType.NavalMine)).toHaveLength(0);
  });

  test("lets cargo ships pass, even an enemy's", () => {
    constructionExecution(game, owner, 10, 3, UnitType.NavalMine);
    const mine = owner.units(UnitType.NavalMine)[0];
    constructionExecution(game, enemy, 7, 13, UnitType.Port);
    const port = enemy.units(UnitType.Port)[0];
    const cargo = enemy.buildUnit(UnitType.TradeShip, game.ref(11, 3), {
      targetUnit: port,
    });
    executeTicks(game, 3);
    expect(mine.isActive()).toBe(true);
    expect(cargo.isActive()).toBe(true);
  });

  test("lets its owner's ships and any submarine pass", () => {
    constructionExecution(game, owner, 10, 3, UnitType.NavalMine);
    const mine = owner.units(UnitType.NavalMine)[0];
    owner.buildUnit(UnitType.Warship, game.ref(11, 3), {
      patrolTile: game.ref(11, 3),
    });
    enemy.buildUnit(UnitType.Submarine, game.ref(10, 4), {});
    executeTicks(game, 5);
    expect(mine.isActive()).toBe(true);
  });

  test("is blown up by a cruise missile", () => {
    constructionExecution(game, owner, 10, 3, UnitType.NavalMine);
    const mine = owner.units(UnitType.NavalMine)[0];
    constructionExecution(game, enemy, 3, 12, UnitType.MissileSilo);
    game.addExecution(
      new StrikeExecution(UnitType.CruiseMissile, enemy, mine.tile()),
    );
    executeTicks(game, 20);
    expect(mine.isActive()).toBe(false);
  });

  test("is blown up by a nuke", () => {
    constructionExecution(game, owner, 10, 3, UnitType.NavalMine);
    const mine = owner.units(UnitType.NavalMine)[0];
    constructionExecution(game, enemy, 3, 12, UnitType.MissileSilo);
    game.addExecution(
      new NukeExecution(UnitType.AtomBomb, enemy, mine.tile(), null),
    );
    executeTicks(game, 60);
    expect(mine.isActive()).toBe(false);
  });

  test("snapshots a laid mine", async () => {
    constructionExecution(game, owner, 10, 3, UnitType.NavalMine);
    await expectSnapshotRoundTrip(game, MAP, 20);
  });
});

describe("cruise missile price creep", () => {
  test("every missile fired makes the next one dearer, up to 1M", () => {
    expect(cruiseMissileCost(0)).toBe(400_000);
    expect(cruiseMissileCost(1)).toBe(440_000);
    expect(cruiseMissileCost(5)).toBe(600_000);
    expect(cruiseMissileCost(100)).toBe(1_000_000);

    const cost = () =>
      game.config().unitInfo(UnitType.CruiseMissile).cost(game, owner);
    expect(cost()).toBe(400_000n);
    constructionExecution(game, owner, 3, 3, UnitType.MissileSilo);
    game.addExecution(
      new StrikeExecution(UnitType.CruiseMissile, owner, game.ref(3, 12)),
    );
    executeTicks(game, 15);
    expect(owner.unitsConstructed(UnitType.CruiseMissile)).toBe(1);
    // The missile is gone, but the next one still costs more.
    expect(owner.units(UnitType.CruiseMissile)).toHaveLength(0);
    expect(cost()).toBe(440_000n);
  });
});
