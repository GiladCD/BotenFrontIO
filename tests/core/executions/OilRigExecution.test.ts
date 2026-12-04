import {
  PlayerInfo,
  PlayerType,
  UnitType,
} from "@openfront/engine-api/game/GameTypes";
import { OilRigExecution } from "@openfront/engine/execution/OilRigExecution";
import { Game, Player, Unit } from "@openfront/engine/game/Game";
import { setup } from "../../util/Setup";
import { expectSnapshotRoundTrip } from "../../util/Snapshot";
import { TestConfig } from "../../util/TestConfig";
import { constructionExecution, executeTicks } from "../../util/utils";

// half_land_half_ocean: 16x16, land at x < 8, ocean at x >= 8. One oil
// pocket is raised in the sea at (13, 8).
const MAP = "half_land_half_ocean";
const POCKET = { x: 13, y: 8 };
const INTERVAL = 20;

class OilConfig extends TestConfig {
  // The test map is too small for the usual structure spacing.
  override structureMinDist(): number {
    return 2;
  }
  override oilTankerInterval(): number {
    return INTERVAL;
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
      const t = game.ref(x, y);
      if (game.isLand(t) && !game.isOilPocket(t)) p.conquer(t);
    }
  }
}

function capturePocket(p: Player) {
  game.forEachTile((t) => {
    if (game.isOilPocket(t)) p.conquer(t);
  });
}

function buildRig(): Unit {
  constructionExecution(game, owner, POCKET.x, POCKET.y, UnitType.OilRig);
  const rig = owner.units(UnitType.OilRig)[0];
  expect(rig).toBeDefined();
  return rig;
}

function tankers(p: Player): Unit[] {
  return p.units(UnitType.TradeShip);
}

describe("OilRigExecution", () => {
  beforeEach(async () => {
    game = await setup(
      MAP,
      { instantBuild: true },
      [
        new PlayerInfo("owner", PlayerType.Human, null, "owner"),
        new PlayerInfo("enemy", PlayerType.Human, null, "enemy"),
      ],
      undefined,
      OilConfig,
      true,
      [],
      (map, mini) => {
        map.addOilPocket(POCKET.x, POCKET.y, 2);
        mini.addOilPocket(POCKET.x >> 1, POCKET.y >> 1, 1);
      },
    );
    owner = game.player("owner");
    enemy = game.player("enemy");
    owner.addGold(50_000_000n);
    enemy.addGold(50_000_000n);
    conquerRect(owner, 0, 0, 8, 8);
    conquerRect(enemy, 0, 8, 8, 16);
  });

  test("goes only on the shore of an oil pocket its builder owns", () => {
    const pocket = game.ref(POCKET.x, POCKET.y);
    expect(owner.canBuild(UnitType.OilRig, pocket)).toBe(false);
    capturePocket(owner);
    const spawn = owner.canBuild(UnitType.OilRig, pocket);
    expect(spawn).not.toBe(false);
    expect(game.isOilPocket(spawn as number)).toBe(true);
    expect(game.isShore(spawn as number)).toBe(true);
    // Not on ordinary land.
    expect(owner.canBuild(UnitType.OilRig, game.ref(2, 2))).toBe(false);
  });

  test("is the only thing that can be built on a pocket", () => {
    capturePocket(owner);
    const pocket = game.ref(POCKET.x, POCKET.y);
    for (const type of [
      UnitType.City,
      UnitType.Port,
      UnitType.Factory,
      UnitType.DefensePost,
      UnitType.SAMLauncher,
      UnitType.MissileSilo,
      UnitType.SonarStation,
    ]) {
      const spawn = owner.canBuild(type, pocket);
      if (spawn !== false) {
        expect(game.isOilPocket(spawn)).toBe(false);
      }
    }
    expect(owner.canBuild(UnitType.OilRig, pocket)).not.toBe(false);
  });

  test("one rig per pocket", () => {
    capturePocket(owner);
    buildRig();
    // The test config lets structures stand 2 tiles apart, so only the
    // one-per-pocket rule stops a second rig on the other shore.
    game.forEachTile((t) => {
      if (game.isOilPocket(t)) {
        expect(owner.canBuild(UnitType.OilRig, t)).toBe(false);
      }
    });
  });

  test("sends tankers to its owner's port, and only the owner is paid", () => {
    constructionExecution(game, owner, 7, 4, UnitType.Port);
    capturePocket(owner);
    buildRig();
    executeTicks(game, INTERVAL - 2);
    expect(tankers(owner)).toHaveLength(0);
    executeTicks(game, 4);
    expect(tankers(owner)).toHaveLength(1);

    const ownerGold = owner.gold();
    const enemyGold = enemy.gold();
    executeTicks(game, 15);
    expect(owner.gold() - ownerGold).toBeGreaterThanOrEqual(40_000n);
    expect(enemy.gold()).toBe(enemyGold);
  });

  test("no port on its sea, no tanker", () => {
    capturePocket(owner);
    buildRig();
    executeTicks(game, INTERVAL * 3);
    expect(tankers(owner)).toHaveLength(0);
  });

  test("an enemy that captures a tanker takes its oil money", () => {
    constructionExecution(game, owner, 7, 2, UnitType.Port);
    constructionExecution(game, enemy, 7, 14, UnitType.Port);
    capturePocket(owner);
    buildRig();
    executeTicks(game, INTERVAL + 1);
    const tanker = tankers(owner)[0];
    expect(tanker).toBeDefined();

    const ownerGold = owner.gold();
    const enemyGold = enemy.gold();
    enemy.captureUnit(tanker);
    executeTicks(game, 15);
    expect(enemy.gold() - enemyGold).toBeGreaterThanOrEqual(40_000n);
    expect(owner.gold()).toBe(ownerGold);
  });

  test("a tanker is paid like a short trade run, not a gold fountain", () => {
    const config = game.config();
    expect(config.oilTankerGold(0, owner)).toBe(40_000n);
    expect(config.oilTankerGold(100, owner)).toBe(43_000n);
    // Capped: a far rig is not worth more than a modest trade.
    expect(config.oilTankerGold(5000, owner)).toBe(70_000n);
    expect(
      new OilConfig(game.config().gameConfig(), false).oilTankerInterval(),
    ).toBe(INTERVAL);
  });

  test("snapshots a rig with a tanker at sea", async () => {
    constructionExecution(game, owner, 7, 4, UnitType.Port);
    capturePocket(owner);
    buildRig();
    executeTicks(game, INTERVAL + 2);
    expect(tankers(owner)).toHaveLength(1);
    await expectSnapshotRoundTrip(game, MAP, 40);
  });

  test("snapshots a rig waiting for its next tanker", async () => {
    capturePocket(owner);
    const rig = buildRig();
    expect(game.executions().some((e) => e instanceof OilRigExecution)).toBe(
      true,
    );
    expect(rig.isActive()).toBe(true);
    await expectSnapshotRoundTrip(game, MAP, 30);
  });
});
