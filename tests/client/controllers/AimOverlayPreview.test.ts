import { UnitType } from "@openfront/engine-api/game/GameTypes";
import { planCruiseRoute } from "@openfront/engine-lib/game/CruiseRoute";
import { EventBus } from "@openfront/shared/EventBus";
import { describe, expect, test, vi } from "vitest";
import { BuildPreviewController } from "../../../src/client/controllers/BuildPreviewController";

const W = 200;
const H = 200;
const GUN = 40;
const CLEARANCE = 6;

let nextId = 1;
function unit(
  x: number,
  y: number,
  owner: unknown,
  cooling = false,
  type: UnitType = UnitType.SAMLauncher,
) {
  const id = nextId++;
  return {
    id: () => id,
    type: () => type,
    tile: () => y * W + x,
    owner: () => owner,
    isActive: () => true,
    isUnderConstruction: () => false,
    isInCooldown: () => cooling,
    level: () => 1,
  };
}

function fixture(type: UnitType = UnitType.CruiseMissile) {
  const me: any = { isFriendly: () => false, smallID: () => 1 };
  const enemy = { isFriendly: () => false, smallID: () => 2 };
  const mine: Record<string, any[]> = {
    [UnitType.MissileSilo]: [],
    [UnitType.Submarine]: [],
  };
  const sams: any[] = [];
  const buildings: any[] = [];
  me.units = (...types: UnitType[]) => types.flatMap((t) => mine[t] ?? []);
  const game = {
    x: (t: number) => t % W,
    y: (t: number) => Math.floor(t / W),
    ref: (x: number, y: number) => y * W + x,
    width: () => W,
    height: () => H,
    myPlayer: () => me,
    units: (...ts: UnitType[]) =>
      ts.flatMap((t) =>
        t === UnitType.SAMLauncher
          ? sams
          : [...buildings, ...Object.values(mine).flat()].filter(
              (b) => b.type() === t,
            ),
      ),
    euclideanDistSquared: (a: number, b: number) =>
      ((a % W) - (b % W)) ** 2 + (Math.floor(a / W) - Math.floor(b / W)) ** 2,
    config: () => ({
      strikeRange: () => 450,
      samGatlingRange: (_level: number) => GUN,
      cruiseRouteClearance: () => CLEARANCE,
      strikeSpeed: () => 6,
    }),
  };
  const updateAimOverlay = vi.fn();
  const controller = new BuildPreviewController(
    game as any,
    new EventBus(),
    { ghostStructure: type } as any,
    {} as any,
    { updateAimOverlay, updateNukeTrajectory: () => {} } as any,
    {} as any,
  ) as any;
  controller.ghostUnit = { buildableUnit: { type } };
  return {
    me,
    enemy,
    mine,
    sams,
    buildings,
    updateAimOverlay,
    aimAt: (x: number, y: number) =>
      controller.updateAimOverlayPreview(y * W + x),
    last: () => updateAimOverlay.mock.lastCall?.[0],
    controller,
  };
}

describe("aiming overlay", () => {
  test("draws the cruise route the engine will fly, around a SAM gun", () => {
    const f = fixture(UnitType.CruiseMissile);
    f.mine[UnitType.MissileSilo].push(unit(10, 100, f.me));
    f.sams.push(unit(100, 100, f.enemy));
    f.aimAt(150, 100);
    const data = f.last();
    expect(data.kind).toBe("cruise");
    expect(data.doomed).toBe(false);
    expect(data.zones).toEqual([{ x: 100, y: 100, r: GUN }]);
    expect(data.route).toEqual(
      planCruiseRoute(
        { x: 10, y: 100 },
        { x: 150, y: 100 },
        [{ x: 100, y: 100, r: GUN + CLEARANCE, core: GUN }],
        W,
        H,
      ),
    );
    expect(data.route.length).toBeGreaterThan(2);
  });

  test("marks a target under a gun as doomed", () => {
    const f = fixture(UnitType.CruiseMissile);
    f.mine[UnitType.Submarine].push(unit(10, 100, f.me));
    f.sams.push(unit(150, 110, f.enemy));
    f.aimAt(150, 100);
    expect(f.last().doomed).toBe(true);
  });

  test("marks a walled-off target as doomed: no way round", () => {
    const f = fixture(UnitType.CruiseMissile);
    f.mine[UnitType.MissileSilo].push(unit(10, 100, f.me));
    // A wall of overlapping SAMs from the top of the map to the bottom.
    for (let y = 0; y <= 200; y += 50) f.sams.push(unit(100, y, f.enemy));
    f.aimAt(150, 100);
    expect(f.last().route).toHaveLength(2);
    expect(f.last().doomed).toBe(true);
  });

  test("a clear detour is not doomed", () => {
    const f = fixture(UnitType.CruiseMissile);
    f.mine[UnitType.MissileSilo].push(unit(10, 100, f.me));
    f.sams.push(unit(100, 100, f.enemy));
    f.aimAt(150, 100);
    expect(f.last().route.length).toBeGreaterThan(2);
    expect(f.last().doomed).toBe(false);
  });

  test("ignores friendly SAMs", () => {
    const f = fixture(UnitType.CruiseMissile);
    f.mine[UnitType.MissileSilo].push(unit(10, 100, f.me));
    f.sams.push(unit(100, 100, f.me));
    f.aimAt(150, 100);
    expect(f.last().zones).toEqual([]);
    expect(f.last().route).toHaveLength(2);
  });

  test("clears when the ghost is something else", () => {
    const f = fixture(UnitType.CruiseMissile);
    f.mine[UnitType.MissileSilo].push(unit(10, 100, f.me));
    f.aimAt(150, 100);
    f.controller.ghostUnit = { buildableUnit: { type: UnitType.City } };
    f.aimAt(150, 100);
    expect(f.last()).toBeNull();
  });
});
