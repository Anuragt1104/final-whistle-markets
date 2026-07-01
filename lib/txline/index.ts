import { getConfig } from "../config";
import { LiveTxlineSource } from "./liveClient";
import { ReplayTxlineSource } from "./replayClient";
import type { TxlineSource } from "./source";

export type { TxlineSource, NormalizedFixture, ProofResult, TxlineStatusInfo, ScoreState } from "./source";

/**
 * Build the active TxlineSource from env. In live mode without a token we fall
 * back to replay so the app always runs — the status() detail explains why.
 */
export function createTxlineSource(bootTime: number): TxlineSource {
  const cfg = getConfig();
  if (cfg.txlineSource === "live" && cfg.txlineApiToken) {
    return new LiveTxlineSource({
      baseUrl: cfg.txlineBaseUrl,
      apiToken: cfg.txlineApiToken,
      guestJwt: cfg.txlineGuestJwt,
      competitionId: cfg.txlineCompetitionId,
    });
  }
  return new ReplayTxlineSource(bootTime);
}
