import { UnitType } from "@openfront/engine-api/game/GameTypes";
import { zRef } from "@openfront/engine-lib/snapshot/SnapshotType";
import { z } from "zod";
import { Execution, Game, Unit } from "../game/Game";
import { execSnapshotType } from "../snapshot/ExecutionSnapshot";
import type {
  ExecRecord,
  SnapshotReader,
  SnapshotWriter,
} from "../snapshot/SnapshotContext";

/**
 * Ships a mine goes off against. Not submarines, which slip under it, nor
 * cargo ships (trade ships and oil tankers), which pass safely.
 */
const MINE_TRIGGERS: readonly UnitType[] = [
  UnitType.Warship,
  UnitType.TransportShip,
];

/**
 * A laid naval mine. The first enemy ship to come within
 * Config.navalMineTriggerRange sets it off: a transport sinks, a warship
 * takes Config.navalMineWarshipDamage. Then the mine is gone. It is
 * in plain sight, and a cruise missile or a nuke blows it up like any unit.
 */
export class NavalMineExecution implements Execution {
  private active = true;
  private mg: Game | undefined = undefined;

  constructor(private mine: Unit) {}

  init(mg: Game, ticks: number): void {
    this.mg = mg;
  }

  tick(ticks: number): void {
    const mg = this.mg!;
    if (!this.mine.isActive()) {
      this.active = false;
      return;
    }
    if (this.mine.isUnderConstruction()) return;

    const owner = this.mine.owner();
    const config = mg.config();
    const ships = mg.nearbyUnits(
      this.mine.tile(),
      config.navalMineTriggerRange(),
      MINE_TRIGGERS,
    );
    let victim: Unit | null = null;
    let victimDist = Infinity;
    for (const { unit, distSquared } of ships) {
      if (
        unit.owner() === owner ||
        !owner.canAttackPlayer(unit.owner(), true)
      ) {
        continue;
      }
      if (
        distSquared < victimDist ||
        (distSquared === victimDist && unit.id() < victim!.id())
      ) {
        victim = unit;
        victimDist = distSquared;
      }
    }
    if (victim === null) return;

    if (victim.type() === UnitType.Warship) {
      victim.modifyHealth(-config.navalMineWarshipDamage(), owner);
    } else {
      victim.delete(true, owner);
    }
    this.mine.delete(false);
    this.active = false;
  }

  isActive(): boolean {
    return this.active;
  }

  activeDuringSpawnPhase(): boolean {
    return false;
  }

  snapshot(w: SnapshotWriter): ExecRecord {
    return NavalMineExecutionSnapshot.write({
      active: this.active,
      initialized: this.mg !== undefined,
      mine: w.unit(this.mine),
    });
  }

  restoreSnapshot(s: NavalMineState, r: SnapshotReader): void {
    this.active = s.active;
    if (s.initialized) this.mg = r.game;
    this.mine = r.unit(s.mine);
  }
}

const NavalMineStateSchema = z.object({
  active: z.boolean(),
  initialized: z.boolean(),
  mine: zRef(),
});
type NavalMineState = z.infer<typeof NavalMineStateSchema>;

export const NavalMineExecutionSnapshot = execSnapshotType({
  name: "NavalMine",
  version: 1,
  schema: NavalMineStateSchema,
  cls: () => NavalMineExecution,
});
