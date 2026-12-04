import {
  PlayerInfo,
  PlayerType,
  UnitType,
} from "@openfront/engine-api/game/GameTypes";
import { setup } from "../../util/Setup";

describe("moving a deleted unit", () => {
  test("does not put it back in the unit grid", async () => {
    const game = await setup("half_land_half_ocean", { infiniteGold: true }, [
      new PlayerInfo("p", PlayerType.Human, null, "p"),
    ]);
    const p = game.player("p");
    const sea = game.ref(12, 4);
    const ship = p.buildUnit(UnitType.Warship, sea, { patrolTile: sea });
    ship.delete(false);
    // An execution later in the same tick still drives the dead unit.
    ship.move(game.ref(12, 5));
    expect(
      game.nearbyUnits(game.ref(12, 5), 3, [UnitType.Warship]).length,
    ).toBe(0);
  });
});
