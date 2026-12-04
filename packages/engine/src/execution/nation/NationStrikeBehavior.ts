import { TileRef } from "@openfront/engine-api/game/GameMap";
import { Difficulty, UnitType } from "@openfront/engine-api/game/GameTypes";
import { PseudoRandom } from "@openfront/engine-lib/PseudoRandom";
import { Game, Player, Unit } from "../../game/Game";
import { ConstructionExecution } from "../ConstructionExecution";

/**
 * Gold a nation keeps after buying a strike, as a multiple of its price:
 * these are raids, not what the economy is for.
 */
const SPEND_RESERVE_MULTIPLE = 2n;

/**
 * Strike targets in the order a nation prefers them: the enemy's nukes first,
 * then what feeds its economy.
 */
const TARGET_PRIORITY: readonly UnitType[] = [
  UnitType.MissileSilo,
  UnitType.Factory,
  UnitType.City,
  UnitType.Port,
  UnitType.DefensePost,
];

/**
 * How a nation uses cruise missiles: at the most valuable enemy structure
 * outside every SAM's range (the missile routes around the guns on the way).
 * Missiles fire from submarines and spare silos: one silo is kept for nukes.
 * Stateless: every choice is made from the game as it stands, with the
 * nation's shared PRNG.
 */
export class NationStrikeBehavior {
  constructor(
    private random: PseudoRandom,
    private game: Game,
    private player: Player,
  ) {}

  private difficulty(): Difficulty {
    return this.game.config().gameConfig().difficulty;
  }

  private canUse(type: UnitType): boolean {
    if (this.difficulty() === Difficulty.Easy) return false;
    if (this.game.config().isUnitDisabled(type)) return false;
    const cost = this.game.unitInfo(type).cost(this.game, this.player);
    return this.player.gold() >= cost * SPEND_RESERVE_MULTIPLE;
  }

  private isEnemy(other: Player): boolean {
    return (
      other !== this.player &&
      !this.player.isFriendly(other) &&
      this.player.canAttackPlayer(other)
    );
  }

  private readyLaunchers(types: UnitType[]): Unit[] {
    return this.player
      .units(types)
      .filter((l) => !l.isUnderConstruction() && !l.isInCooldown());
  }

  /**
   * Fires one cruise missile from a ready silo or submarine if
   * a fitting target is in reach. Returns whether it did.
   */
  maybeLaunchMissile(): boolean {
    // One ready silo stays in reserve for nukes (and MIRV retaliation);
    // spare silos and every submarine fire missiles.
    const launchers = [
      ...this.readyLaunchers([UnitType.MissileSilo]).slice(1),
      ...this.readyLaunchers([UnitType.Submarine]),
    ];
    if (launchers.length === 0) return false;
    return (
      this.canUse(UnitType.CruiseMissile) &&
      this.strikeBestTarget(
        UnitType.CruiseMissile,
        launchers,
        TARGET_PRIORITY,
        (tile) => !this.inGatlingRange(tile),
      )
    );
  }

  private strikeBestTarget(
    type: UnitType,
    launchers: Unit[],
    priority: readonly UnitType[],
    safe: (tile: TileRef) => boolean,
  ): boolean {
    const range = this.game.config().strikeRange(type);
    for (const targetType of priority) {
      const candidates: Unit[] = [];
      const seen = new Set<number>();
      for (const launcher of launchers) {
        for (const { unit } of this.game.nearbyUnits(
          launcher.tile(),
          range,
          targetType,
        )) {
          if (seen.has(unit.id())) continue;
          seen.add(unit.id());
          if (!this.isEnemy(unit.owner())) continue;
          if (!safe(unit.tile())) continue;
          candidates.push(unit);
        }
      }
      if (candidates.length === 0) continue;
      const target = candidates[this.random.nextInt(0, candidates.length)];
      if (this.player.canBuild(type, target.tile()) === false) continue;
      this.game.addExecution(
        new ConstructionExecution(this.player, type, target.tile()),
      );
      return true;
    }
    return false;
  }

  private enemySams(tile: TileRef, range: number) {
    return this.game.nearbyUnits(
      tile,
      range,
      UnitType.SAMLauncher,
      ({ unit }) => this.isEnemy(unit.owner() as Player),
    );
  }

  private inGatlingRange(tile: TileRef): boolean {
    const config = this.game.config();
    return this.enemySams(tile, config.maxSamRange()).some(
      ({ unit, distSquared }) =>
        distSquared <= config.samGatlingRange(unit.level()) ** 2,
    );
  }
}
