import { ClientID, GameConfig } from "../Schemas";

/** What a snapshot holds that a host needs before it can restore it. */
export interface SnapshotHeader {
  format: number;
  gitCommit: string;
  gameID: string | null;
  tick: number;
  gameConfig: GameConfig;
  /** The human players, by the clientID their intents must carry. */
  humans: { clientID: ClientID; name: string }[];
  /**
   * Whether the game's map had its oil pockets raised. Snapshots from before
   * oil pockets existed say false, so they restore onto the bare map.
   */
  oilPockets: boolean;
}
