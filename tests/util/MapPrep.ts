import { GameMapImpl } from "@openfront/engine-lib/game/GameMapImpl";
import { Game } from "@openfront/engine/game/Game";

export type PrepareMaps = (
  gameMap: GameMapImpl,
  miniGameMap: GameMapImpl,
) => void;

/**
 * The terrain changes a test game was set up with (Setup's prepareMaps), so a
 * snapshot restore (Snapshot.roundTrip) makes the same changes to its maps.
 */
export const mapPreparers = new WeakMap<Game, PrepareMaps>();
