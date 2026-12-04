import { TileRef } from "@openfront/engine-api/game/GameMap";
import { MessageType, UnitType } from "@openfront/engine-api/game/GameTypes";
import {
  planCruiseRoute,
  RouteZone,
  sampleRoute,
} from "@openfront/engine-lib/game/CruiseRoute";
import {
  zInt,
  zNum,
  zPlayerRef,
  zRef,
  zTile,
} from "@openfront/engine-lib/snapshot/SnapshotType";
import { z } from "zod";
import { Execution, Game, isUnit, Player, Unit } from "../game/Game";
import { UnitTypeSchema } from "../snapshot/CommonSchemas";
import { execSnapshotType } from "../snapshot/ExecutionSnapshot";
import type {
  ExecRecord,
  SnapshotReader,
  SnapshotWriter,
} from "../snapshot/SnapshotContext";

export type StrikeType = UnitType.CruiseMissile;

export const STRIKE_TYPES: readonly StrikeType[] = [UnitType.CruiseMissile];

/**
 * Units a strike's blast passes over: anything already in the air, and
 * trains (TrainExecution keeps driving a carriage destroyed mid-tick, which
 * corrupts the unit grid; trains die with the stations they run between).
 */
const UNTOUCHED: ReadonlySet<UnitType> = new Set([
  UnitType.Train,
  UnitType.AtomBomb,
  UnitType.HydrogenBomb,
  UnitType.MIRV,
  UnitType.MIRVWarhead,
  UnitType.SAMMissile,
  UnitType.Shell,
  ...STRIKE_TYPES,
]);

/** Everything a strike can hit. */
const GROUND_TARGETS: readonly UnitType[] = Object.values(UnitType).filter(
  (t) => !UNTOUCHED.has(t),
);

/**
 * A cruise missile: fired from a missile silo or a submarine, long range,
 * blowing up a small circle (Config.cruiseMissileMagnitude). It plans a route
 * around every enemy SAM site's range (Config.samGatlingRange plus
 * Config.cruiseRouteClearance), using the same planner the aiming preview
 * draws. A gun it cannot avoid, one covering the target or the launcher,
 * downs it the moment it comes within range; the gun has no cooldown.
 *
 * Fired from a submarine, the launch gives the sub away: it shows itself to
 * everyone, flashing, for Config.subRevealBeforeLaunchTicks, then fires from
 * wherever it has got to, and stays visible for
 * Config.subRevealAfterLaunchTicks more. A sub sunk meanwhile never fires.
 *
 * The blast destroys every unit that is not the attacker's or a friend's
 * inside the outer radius, and knocks the land inside the inner radius out
 * of its owner's hands, killing the troops on it. Unlike a nuke it leaves no
 * fallout and never breaks an alliance: PlayerImpl.strikeSpawn refuses any
 * strike that would hit a friend.
 */
export class StrikeExecution implements Execution {
  private active = true;
  private mg: Game;
  private unit: Unit | null = null;
  private src: TileRef | null = null;
  private speed = 0;
  /** Tiles the missile occupies, one per tick, launcher first. */
  private path: TileRef[] = [];
  private index = 0;
  /** A submarine getting ready to fire, and the tick it fires at. */
  private sub: Unit | null = null;
  private fireAt = -1;

  constructor(
    private type: StrikeType,
    private player: Player,
    private dst: TileRef,
  ) {}

  init(mg: Game, ticks: number): void {
    this.mg = mg;
    this.speed = mg.config().strikeSpeed(this.type);
  }

  tick(ticks: number): void {
    if (this.unit === null) {
      if (this.sub !== null) {
        this.waitForSubmarine(ticks);
      } else {
        this.start(ticks);
      }
      return;
    }

    if (!this.unit.isActive()) {
      this.active = false;
      return;
    }

    this.index = Math.min(this.index + 1, this.path.length - 1);
    this.unit.move(this.path[this.index]);
    if (this.interceptedByAirDefence()) return;

    if (this.index >= this.path.length - 1) {
      this.blast(this.dst);
      this.active = false;
      this.unit.setReachedTarget();
      this.unit.delete(false);
    } else {
      this.unit.setTrajectoryIndex(this.index);
    }
  }

  /** Picks the launcher; a silo fires now, a submarine surfaces first. */
  private start(ticks: number): void {
    const spawn = this.player.canBuild(this.type, this.dst);
    if (spawn === false) {
      console.warn(`${this.player.name()} cannot launch ${this.type}`);
      this.active = false;
      return;
    }
    const launcher = this.player
      .units(UnitType.MissileSilo, UnitType.Submarine)
      .find((l) => l.tile() === spawn);
    // The slot is taken now, so the launcher can't fire twice meanwhile.
    launcher?.launch();
    if (launcher?.type() === UnitType.Submarine) {
      const config = this.mg.config();
      this.sub = launcher;
      this.fireAt = ticks + config.subRevealBeforeLaunchTicks();
      launcher.revealSubmarine(
        this.fireAt,
        this.fireAt + config.subRevealAfterLaunchTicks(),
      );
      return;
    }
    this.fire(spawn, ticks);
  }

  private waitForSubmarine(ticks: number): void {
    const sub = this.sub!;
    if (!sub.isActive()) {
      // Sunk while surfacing: the missile is lost with it.
      this.active = false;
      return;
    }
    if (ticks < this.fireAt) return;
    const owner = this.mg.owner(this.dst);
    if (
      owner === this.player ||
      (owner.isPlayer() && this.player.isFriendly(owner))
    ) {
      // The target changed hands to us or a friend while surfacing.
      this.active = false;
      return;
    }
    this.fire(sub.tile(), ticks);
  }

  private fire(spawn: TileRef, ticks: number): void {
    this.src = spawn;
    this.path = strikePath(this.mg, this.player, this.type, spawn, this.dst);
    this.index = 0;
    this.unit = this.player.buildUnit(this.type, spawn, {
      targetTile: this.dst,
      trajectory: [...this.path],
    });
    this.mg.recordMotionPlan({
      kind: "grid",
      unitId: this.unit.id(),
      planId: 1,
      startTick: ticks + 1,
      ticksPerStep: 1,
      path: this.unit.trajectory(),
    });
    const target = this.mg.owner(this.dst);
    if (target.isPlayer()) {
      this.mg.displayIncomingUnit(
        this.unit.id(),
        "events_display.cruise_missile_inbound",
        MessageType.CRUISE_MISSILE_INBOUND,
        target.id(),
      );
    }
  }

  /**
   * Cruise missiles fall to any enemy SAM's gatling gun in range. Destroys
   * the missile and returns true when it is intercepted.
   */
  private interceptedByAirDefence(): boolean {
    const unit = this.unit!;
    const config = this.mg.config();
    const gun = this.mg.nearbyUnits(
      unit.tile(),
      config.maxSamRange(),
      UnitType.SAMLauncher,
      ({ unit: sam, distSquared }) =>
        isUnit(sam) &&
        isEnemySam(sam, this.player) &&
        distSquared <= config.samGatlingRange(sam.level()) ** 2,
    );
    if (gun.length === 0) return false;
    const shooter = this.closest(gun).owner();
    this.mg.displayMessage(
      "events_display.missile_intercepted",
      MessageType.SAM_HIT,
      shooter.id(),
      undefined,
      { unit: "unit_type.cruise_missile" },
    );
    unit.delete(true, shooter);
    this.active = false;
    return true;
  }

  private closest(units: Array<{ unit: Unit; distSquared: number }>): Unit {
    let best = units[0];
    for (const u of units) {
      if (
        u.distSquared < best.distSquared ||
        (u.distSquared === best.distSquared && u.unit.id() < best.unit.id())
      ) {
        best = u;
      }
    }
    return best.unit;
  }

  /** The warhead going off at `at`. */
  private blast(at: TileRef): void {
    const mg = this.mg;
    const { inner, outer } = mg.config().cruiseMissileMagnitude();
    const inner2 = inner * inner;
    const outer2 = outer * outer;

    // Land inside the inner circle is knocked loose, and the troops on it
    // die: one tile's share of the owner's army per tile.
    const cx = mg.x(at);
    const cy = mg.y(at);
    for (let y = cy - inner; y <= cy + inner; y++) {
      for (let x = cx - inner; x <= cx + inner; x++) {
        if (!mg.isValidCoord(x, y)) continue;
        const t = mg.ref(x, y);
        if (mg.euclideanDistSquared(at, t) > inner2) continue;
        const owner = mg.owner(t);
        if (!owner.isPlayer() || owner === this.player) continue;
        const tiles = owner.numTilesOwned();
        if (tiles > 0) owner.removeTroops(Math.floor(owner.troops() / tiles));
        owner.relinquish(t);
      }
    }

    for (const { unit } of mg.nearbyUnits(
      at,
      outer,
      GROUND_TARGETS,
      undefined,
      true,
    )) {
      if (!unit.isActive()) continue;
      if (mg.euclideanDistSquared(at, unit.tile()) > outer2) continue;
      if (unit.owner() === this.player) continue;
      if (this.player.isFriendly(unit.owner(), true)) continue;
      unit.delete(true, this.player);
    }
  }

  /** The missile this strike put in the air, once launched. */
  getUnit(): Unit | null {
    return this.unit;
  }

  owner(): Player {
    return this.player;
  }

  isActive(): boolean {
    return this.active;
  }

  activeDuringSpawnPhase(): boolean {
    return false;
  }

  snapshot(w: SnapshotWriter): ExecRecord {
    return StrikeExecutionSnapshot.write({
      active: this.active,
      // init sets mg and the speed.
      initialized: this.mg !== undefined,
      path: this.path,
      index: this.index,
      sub: w.unitOrNull(this.sub),
      fireAt: this.fireAt,
      unit: w.unitOrNull(this.unit),
      type: this.type,
      player: w.player(this.player),
      dst: this.dst,
      src: this.src,
      speed: this.speed,
    });
  }

  restoreSnapshot(s: StrikeState, r: SnapshotReader): void {
    this.active = s.active;
    this.speed = s.speed;
    if (s.initialized) this.mg = r.game;
    this.path = s.path;
    this.index = s.index;
    this.sub = r.unitOrNull(s.sub);
    this.fireAt = s.fireAt;
    this.unit = r.unitOrNull(s.unit);
    this.type = s.type as StrikeType;
    this.player = r.player(s.player);
    this.dst = s.dst;
    this.src = s.src;
  }
}

const StrikeStateSchema = z.object({
  active: z.boolean(),
  initialized: z.boolean(),
  path: z.array(zTile()),
  index: zInt(),
  sub: zRef().nullable(),
  fireAt: zInt(),
  unit: zRef().nullable(),
  type: UnitTypeSchema,
  player: zPlayerRef(),
  dst: zTile(),
  src: zTile().nullable(),
  speed: zNum(),
});
type StrikeState = z.infer<typeof StrikeStateSchema>;

export const StrikeExecutionSnapshot = execSnapshotType({
  name: "Strike",
  version: 1,
  schema: StrikeStateSchema,
  cls: () => StrikeExecution,
});

function isEnemySam(sam: Unit, player: Player): boolean {
  const owner = sam.owner();
  return (
    owner !== player && !owner.isFriendly(player) && !sam.isUnderConstruction()
  );
}

/** The gun ranges a cruise missile fired by `player` steers around. */
export function cruiseAvoidZones(mg: Game, player: Player): RouteZone[] {
  const config = mg.config();
  return mg
    .units(UnitType.SAMLauncher)
    .filter((sam) => isEnemySam(sam, player))
    .map((sam) => {
      const gun = config.samGatlingRange(sam.level());
      return {
        x: mg.x(sam.tile()),
        y: mg.y(sam.tile()),
        r: gun + config.cruiseRouteClearance(),
        core: gun,
      };
    });
}

/**
 * The tiles a cruise missile fired by `player` from `src` flies through to
 * `dst`, one per tick: around every enemy SAM's range where a way round
 * exists.
 */
export function strikePath(
  mg: Game,
  player: Player,
  type: StrikeType,
  src: TileRef,
  dst: TileRef,
): TileRef[] {
  const pt = (t: TileRef) => ({ x: mg.x(t), y: mg.y(t) });
  const route = planCruiseRoute(
    pt(src),
    pt(dst),
    cruiseAvoidZones(mg, player),
    mg.width(),
    mg.height(),
  );
  const path = sampleRoute(route, mg.config().strikeSpeed(type)).map((p) =>
    mg.ref(p.x, p.y),
  );
  if (path.length < 2) path.push(dst);
  path[0] = src;
  path[path.length - 1] = dst;
  return path;
}
