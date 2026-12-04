import { TileRef } from "@openfront/engine-api/game/GameMap";
import { UnitType } from "@openfront/engine-api/game/GameTypes";
import {
  zInt,
  zPlayerRef,
  zRef,
} from "@openfront/engine-lib/snapshot/SnapshotType";
import { z } from "zod";
import { Execution, Game, Player, Unit } from "../game/Game";
import { WaterPathFinder } from "../pathfinding/PathFinder";
import { PathStatus } from "../pathfinding/types";
import { execSnapshotType } from "../snapshot/ExecutionSnapshot";
import {
  restoreWaterPathFinder,
  WaterPathFinderSchema,
  waterPathFinderState,
} from "../snapshot/PathfinderSnapshots";
import type {
  ExecRecord,
  SnapshotReader,
  SnapshotWriter,
} from "../snapshot/SnapshotContext";

/**
 * A stealth submarine. It leaves the port nearest the ordered water tile,
 * sails there and waits; MoveWarshipExecution sends it somewhere new. It
 * fires atom bombs (PlayerImpl.nukeSpawn) and cruise missiles
 * (PlayerImpl.strikeSpawn) like a missile silo, one at a time, and reloads
 * after Config.SiloCooldown.
 *
 * Enemies normally never see it; the client draws a submarine only for its
 * owner and their friends. Firing a cruise missile gives it away
 * (StrikeExecution): it shows itself, flashing, for
 * Config.subRevealBeforeLaunchTicks before the launch and stays visible for
 * Config.subRevealAfterLaunchTicks after. While visible, enemy warships hunt
 * it; it has half a warship's health.
 */
export class SubmarineExecution implements Execution {
  private active = true;
  private mg: Game;
  private sub: Unit | null = null;
  private pathfinder: WaterPathFinder | undefined;

  constructor(
    private owner: Player,
    private patrolTile: TileRef,
  ) {}

  init(mg: Game, ticks: number): void {
    this.mg = mg;
    this.pathfinder = new WaterPathFinder(mg);
    if (!mg.isValidRef(this.patrolTile)) {
      this.active = false;
      return;
    }
    const spawn = this.owner.canBuild(UnitType.Submarine, this.patrolTile);
    if (spawn === false) {
      console.warn(`${this.owner.name()} cannot build a submarine`);
      this.active = false;
      return;
    }
    this.sub = this.owner.buildUnit(UnitType.Submarine, spawn, {
      targetTile: this.patrolTile,
    });
  }

  /** Whether a finished enemy sonar station has this submarine in range. */
  private spottedBySonar(): boolean {
    const sub = this.sub!;
    const owner = sub.owner();
    return this.mg.anyUnitNearby(
      sub.tile(),
      this.mg.config().sonarRange(),
      [UnitType.SonarStation],
      (sonar) => sonar.owner() !== owner && !sonar.owner().isFriendly(owner),
    );
  }

  tick(ticks: number): void {
    if (this.sub === null || !this.sub.isActive()) {
      this.active = false;
      return;
    }
    this.reload();
    this.sub.setSubmarineSpotted(this.spottedBySonar());
    // Hides again once a launch's reveal window is over or it leaves sonar.
    this.sub.refreshSubmarineState();

    const target = this.sub.targetTile();
    if (target === undefined) return;
    const result = this.pathfinder!.next(this.sub.tile(), target);
    switch (result.status) {
      case PathStatus.COMPLETE:
        this.sub.move(result.node);
        this.sub.setTargetTile(undefined);
        break;
      case PathStatus.NEXT:
        this.sub.move(result.node);
        break;
      case PathStatus.NOT_FOUND:
        this.sub.setTargetTile(undefined);
        break;
    }
  }

  private reload(): void {
    const frontTime = this.sub!.missileTimerQueue()[0];
    if (frontTime === undefined) return;
    if (this.mg.ticks() - frontTime >= this.mg.config().SiloCooldown()) {
      this.sub!.reloadMissile();
    }
  }

  /** The submarine this order built, once it has left port. */
  getSubmarine(): Unit | null {
    return this.sub;
  }

  isActive(): boolean {
    return this.active;
  }

  activeDuringSpawnPhase(): boolean {
    return false;
  }

  snapshot(w: SnapshotWriter): ExecRecord {
    return SubmarineExecutionSnapshot.write({
      active: this.active,
      pathfinder:
        this.pathfinder === undefined
          ? null
          : waterPathFinderState(this.pathfinder),
      owner: w.player(this.owner),
      patrolTile: this.patrolTile,
      sub: w.unitOrNull(this.sub),
    });
  }

  restoreSnapshot(s: SubmarineState, r: SnapshotReader): void {
    this.active = s.active;
    if (s.pathfinder !== null) {
      this.mg = r.game;
      this.pathfinder = restoreWaterPathFinder(r.game, s.pathfinder);
    }
    this.owner = r.player(s.owner);
    this.patrolTile = s.patrolTile;
    this.sub = r.unitOrNull(s.sub);
  }
}

const SubmarineStateSchema = z.object({
  active: z.boolean(),
  pathfinder: WaterPathFinderSchema.nullable(),
  owner: zPlayerRef(),
  // Validated in init, so a pending order may hold any number.
  patrolTile: zInt(),
  sub: zRef().nullable(),
});
type SubmarineState = z.infer<typeof SubmarineStateSchema>;

export const SubmarineExecutionSnapshot = execSnapshotType({
  name: "Submarine",
  version: 1,
  schema: SubmarineStateSchema,
  cls: () => SubmarineExecution,
});
