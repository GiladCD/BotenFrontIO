import {
  Difficulty,
  PlayerInfo,
  PlayerType,
  UnitType,
} from "@openfront/engine-api/game/GameTypes";
import { PseudoRandom } from "@openfront/engine-lib/PseudoRandom";
import { NationStrikeBehavior } from "@openfront/engine/execution/nation/NationStrikeBehavior";
import { Game, Player } from "@openfront/engine/game/Game";
import { setup } from "./util/Setup";
import { constructionExecution, executeTicks } from "./util/utils";

const MAP = "big_plains";

let game: Game;
let nation: Player;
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
      p.conquer(game.ref(x, y));
    }
  }
}

async function start(difficulty: Difficulty) {
  game = await setup(MAP, { instantBuild: true, difficulty }, [
    new PlayerInfo("nation", PlayerType.Nation, null, "nation"),
    new PlayerInfo("enemy", PlayerType.Human, null, "enemy"),
  ]);
  nation = game.player("nation");
  enemy = game.player("enemy");
  conquerRect(nation, 0, 0, 80, 200);
  conquerRect(enemy, 80, 0, 200, 200);
  nation.addGold(50_000_000n);
  enemy.addGold(50_000_000n);
  return new NationStrikeBehavior(new PseudoRandom(42), game, nation);
}

function launched(type: UnitType) {
  executeTicks(game, 3);
  return nation.units(type);
}

describe("NationStrikeBehavior", () => {
  test("sends cruise missiles only where no SAM gun reaches", async () => {
    const behavior = await start(Difficulty.Hard);
    constructionExecution(game, nation, 30, 100, UnitType.MissileSilo);
    constructionExecution(game, nation, 30, 140, UnitType.MissileSilo);
    constructionExecution(game, enemy, 150, 60, UnitType.City);
    constructionExecution(game, enemy, 150, 150, UnitType.City);
    constructionExecution(game, enemy, 160, 150, UnitType.SAMLauncher);
    expect(behavior.maybeLaunchMissile()).toBe(true);
    const missiles = launched(UnitType.CruiseMissile);
    expect(missiles).toHaveLength(1);
    expect(missiles[0].targetTile()).toBe(game.ref(150, 60));
  });

  test("keeps its only silo for nukes", async () => {
    const behavior = await start(Difficulty.Hard);
    constructionExecution(game, nation, 30, 100, UnitType.MissileSilo);
    constructionExecution(game, enemy, 150, 100, UnitType.City);
    expect(behavior.maybeLaunchMissile()).toBe(false);
  });

  test("Easy nations never strike", async () => {
    const behavior = await start(Difficulty.Easy);
    constructionExecution(game, nation, 30, 100, UnitType.MissileSilo);
    constructionExecution(game, nation, 30, 130, UnitType.MissileSilo);
    constructionExecution(game, enemy, 120, 100, UnitType.City);
    expect(behavior.maybeLaunchMissile()).toBe(false);
  });
});
