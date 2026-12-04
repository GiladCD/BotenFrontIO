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
 * A finished sonar station. The spotting itself is the submarine's side
 * (SubmarineExecution asks each tick whether an enemy sonar has it in range,
 * so a sub in reach of several is still one check); this execution only
 * lives as long as the station does.
 */
export class SonarStationExecution implements Execution {
  private active = true;

  constructor(private sonar: Unit) {}

  init(mg: Game, ticks: number): void {}

  tick(ticks: number): void {
    if (!this.sonar.isActive()) {
      this.active = false;
    }
  }

  isActive(): boolean {
    return this.active;
  }

  activeDuringSpawnPhase(): boolean {
    return false;
  }

  snapshot(w: SnapshotWriter): ExecRecord {
    return SonarStationExecutionSnapshot.write({
      active: this.active,
      sonar: w.unit(this.sonar),
    });
  }

  restoreSnapshot(s: SonarStationState, r: SnapshotReader): void {
    this.active = s.active;
    this.sonar = r.unit(s.sonar);
  }
}

const SonarStationStateSchema = z.object({
  active: z.boolean(),
  sonar: zRef(),
});
type SonarStationState = z.infer<typeof SonarStationStateSchema>;

export const SonarStationExecutionSnapshot = execSnapshotType({
  name: "SonarStation",
  version: 1,
  schema: SonarStationStateSchema,
  cls: () => SonarStationExecution,
});
