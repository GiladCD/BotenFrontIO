import { UnitType } from "@openfront/engine-api/game/GameTypes";
import { zInt, zRef } from "@openfront/engine-lib/snapshot/SnapshotType";
import { findClosestBy } from "@openfront/engine-lib/Util";
import { z } from "zod";
import { Execution, Game, Unit } from "../game/Game";
import { execSnapshotType } from "../snapshot/ExecutionSnapshot";
import type {
  ExecRecord,
  SnapshotReader,
  SnapshotWriter,
} from "../snapshot/SnapshotContext";
import { TradeShipExecution } from "./TradeShipExecution";

/**
 * A finished oil rig: every Config.oilTankerInterval ticks it sends an oil
 * tanker (a trade ship) to its owner's nearest port on the same sea. The
 * owner is paid when the tanker docks; an enemy warship can capture it on the
 * way, like any trade ship. No port on that sea, no tanker.
 */
export class OilRigExecution implements Execution {
  private active = true;
  private mg: Game | undefined = undefined;
  private nextTanker = -1;

  constructor(private rig: Unit) {}

  init(mg: Game, ticks: number): void {
    this.mg = mg;
    this.nextTanker = mg.ticks() + mg.config().oilTankerInterval();
  }

  tick(ticks: number): void {
    const mg = this.mg!;
    if (!this.rig.isActive()) {
      this.active = false;
      return;
    }
    if (this.rig.isUnderConstruction() || mg.ticks() < this.nextTanker) {
      return;
    }
    this.nextTanker = mg.ticks() + mg.config().oilTankerInterval();
    const port = this.destinationPort();
    if (port === null) return;
    mg.addExecution(
      new TradeShipExecution(this.rig.owner(), this.rig, port, true),
    );
  }

  /** The owner's closest finished port on the rig's sea. */
  destinationPort(): Unit | null {
    const mg = this.mg!;
    const rigTile = this.rig.tile();
    const components = new Set<number>();
    for (const n of mg.neighbors(rigTile)) {
      if (!mg.isWater(n)) continue;
      const c = mg.getWaterComponent(n);
      if (c !== null) components.add(c);
    }
    return findClosestBy(
      this.rig.owner().units(UnitType.Port),
      (port) => mg.manhattanDist(port.tile(), rigTile),
      (port) =>
        port.isActive() &&
        !port.isUnderConstruction() &&
        !port.isMarkedForDeletion() &&
        [...components].some((c) => mg.hasWaterComponent(port.tile(), c)),
    );
  }

  isActive(): boolean {
    return this.active;
  }

  activeDuringSpawnPhase(): boolean {
    return false;
  }

  snapshot(w: SnapshotWriter): ExecRecord {
    return OilRigExecutionSnapshot.write({
      active: this.active,
      initialized: this.mg !== undefined,
      rig: w.unit(this.rig),
      nextTanker: this.nextTanker,
    });
  }

  restoreSnapshot(s: OilRigState, r: SnapshotReader): void {
    this.active = s.active;
    if (s.initialized) this.mg = r.game;
    this.rig = r.unit(s.rig);
    this.nextTanker = s.nextTanker;
  }
}

const OilRigStateSchema = z.object({
  active: z.boolean(),
  initialized: z.boolean(),
  rig: zRef(),
  nextTanker: zInt(),
});
type OilRigState = z.infer<typeof OilRigStateSchema>;

export const OilRigExecutionSnapshot = execSnapshotType({
  name: "OilRig",
  version: 1,
  schema: OilRigStateSchema,
  cls: () => OilRigExecution,
});
