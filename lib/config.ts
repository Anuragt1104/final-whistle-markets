// Centralized environment config. Read once; safe defaults so the app runs with
// zero configuration in replay mode.

export const APP_VERSION = "0.1.0";

export type SettlementMode = "off_chain" | "on_chain";

export interface AppConfig {
  txlineSource: "replay" | "live";
  txlineBaseUrl: string;
  txlineApiToken: string;
  txlineGuestJwt?: string;
  txlineCompetitionId?: number;
  settlementMode: SettlementMode;
  solanaCluster: string;
  solanaRpc: string;
  fwmProgramId: string;
  txoracleProgramId: string;
  mockUsdcMint: string;
  /** Base58 or JSON byte-array secret for the server keeper that signs settle_market. */
  solanaKeeperSecret: string;
  /** Soft-disable Moment streak share boosts so exchange P&L stays clean for demos. */
  streakBoostEnabled: boolean;
}

export function getConfig(): AppConfig {
  const env = process.env;
  const compId = env.TXLINE_COMPETITION_ID ? Number(env.TXLINE_COMPETITION_ID) : undefined;
  return {
    txlineSource: env.TXLINE_SOURCE === "live" ? "live" : "replay",
    txlineBaseUrl: env.TXLINE_BASE_URL || "https://txline.txodds.com",
    txlineApiToken: env.TXLINE_API_TOKEN || "",
    txlineGuestJwt: env.TXLINE_GUEST_JWT || undefined,
    txlineCompetitionId: Number.isFinite(compId) ? compId : undefined,
    settlementMode: env.SETTLEMENT_MODE === "on_chain" ? "on_chain" : "off_chain",
    solanaCluster: env.NEXT_PUBLIC_SOLANA_CLUSTER || "devnet",
    solanaRpc: env.NEXT_PUBLIC_SOLANA_RPC || "https://api.devnet.solana.com",
    fwmProgramId: env.NEXT_PUBLIC_FWM_PROGRAM_ID || "8wb9GJyG8SCJD3ScUpaXvf3pinwcU2dJPYLn4VuzHHKQ",
    txoracleProgramId:
      env.NEXT_PUBLIC_TXORACLE_PROGRAM_ID || "6pW64gN1s2uqjHkn1unFeEjAwJkPGHoppGvS715wyP2J",
    mockUsdcMint: env.NEXT_PUBLIC_MOCK_USDC_MINT || "DT1pBp2vregQ7BADTHMqaED1J3wSaEfQHMUVtcu6CkNb",
    solanaKeeperSecret: env.SOLANA_KEEPER_SECRET || "",
    // Default OFF — Prediction track demos should show clean trade P&L, not gamification.
    streakBoostEnabled: env.STREAK_BOOST_ENABLED === "1" || env.STREAK_BOOST_ENABLED === "true",
  };
}

/** Mock-USDC uses 6 decimals like real USDC. */
export const USDC_DECIMALS = 6;
export const USDC_UNIT = 10 ** USDC_DECIMALS;
