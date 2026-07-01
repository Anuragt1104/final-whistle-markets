// Live TxlineSource — talks to the real TxLINE API.
//
// Auth model (per docs): POST /auth/guest/start -> { token } (JWT, 30d), then
// every data call carries `Authorization: Bearer <jwt>` + `X-Api-Token: <token>`.
//
// NOTE on verification: TxLINE returns proof hashes in its own internal hashing
// scheme. The AUTHORITATIVE verification in live mode is the on-chain
// validateStat CPI against the Txoracle daily root (SETTLEMENT_MODE=on_chain).
// The off-chain Merkle verifier in lib/merkle.ts is authoritative only for
// replay-generated proofs. This is documented in RISKS.md.

import { foldProof, hashStat } from "../merkle";
import type { MerkleNode, ScoresStatValidation, StatToProve } from "../types";
import type {
  NormalizedFixture,
  ProofResult,
  StatValidationArgs,
  TxlineSource,
  TxlineStatusInfo,
} from "./source";

interface LiveConfig {
  baseUrl: string;
  apiToken: string;
  guestJwt?: string;
  competitionId?: number;
}

/** Normalize a TxLINE binary field (base64 or hex) to lowercase hex. */
function toHex(v: unknown): string {
  if (typeof v !== "string") return "";
  if (/^[0-9a-fA-F]+$/.test(v) && v.length % 2 === 0) return v.toLowerCase();
  try {
    return Buffer.from(v, "base64").toString("hex");
  } catch {
    return v;
  }
}

function mapNodes(arr: unknown): MerkleNode[] {
  if (!Array.isArray(arr)) return [];
  return arr.map((n: any) => ({ hash: toHex(n.hash), isRightSibling: !!n.isRightSibling }));
}

function mapStat(s: any): StatToProve | undefined {
  if (!s) return undefined;
  return { key: Number(s.key), value: Number(s.value), period: Number(s.period) };
}

export class LiveTxlineSource implements TxlineSource {
  readonly mode = "live" as const;
  private jwt?: string;

  constructor(private cfg: LiveConfig) {
    this.jwt = cfg.guestJwt;
  }

  private async ensureJwt(): Promise<string> {
    if (this.jwt) return this.jwt;
    const res = await fetch(`${this.cfg.baseUrl}/auth/guest/start`, { method: "POST" });
    if (!res.ok) {
      throw new Error(`TxLINE guest auth failed: ${res.status} ${await safeText(res)}`);
    }
    const json = (await res.json()) as { token?: string };
    if (!json.token) throw new Error("TxLINE guest auth returned no token");
    this.jwt = json.token;
    return this.jwt;
  }

  private async headers(): Promise<Record<string, string>> {
    const jwt = await this.ensureJwt();
    return {
      Authorization: `Bearer ${jwt}`,
      "X-Api-Token": this.cfg.apiToken,
      Accept: "application/json",
    };
  }

  async listFixtures(): Promise<NormalizedFixture[]> {
    const url = new URL(`${this.cfg.baseUrl}/api/fixtures/snapshot`);
    if (this.cfg.competitionId) url.searchParams.set("competitionId", String(this.cfg.competitionId));
    const res = await fetch(url, { headers: await this.headers() });
    if (res.status === 401) {
      // JWT may have expired — clear and retry once.
      this.jwt = undefined;
      const retry = await fetch(url, { headers: await this.headers() });
      if (!retry.ok) throw new Error(`TxLINE fixtures failed: ${retry.status}`);
      return this.mapFixtures(await retry.json());
    }
    if (!res.ok) throw new Error(`TxLINE fixtures failed: ${res.status} ${await safeText(res)}`);
    return this.mapFixtures(await res.json());
  }

  private mapFixtures(rows: any[]): NormalizedFixture[] {
    if (!Array.isArray(rows)) return [];
    return rows.map((r) => {
      const p1Home = !!r.Participant1IsHome;
      return {
        fixtureId: String(r.FixtureId),
        competitionId: Number(r.CompetitionId),
        competition: String(r.Competition ?? "World Cup"),
        homeTeamId: p1Home ? Number(r.Participant1Id) : Number(r.Participant2Id),
        homeTeam: p1Home ? String(r.Participant1) : String(r.Participant2),
        awayTeamId: p1Home ? Number(r.Participant2Id) : Number(r.Participant1Id),
        awayTeam: p1Home ? String(r.Participant2) : String(r.Participant1),
        kickoffTime: Number(r.StartTime),
      };
    });
  }

  async getStatValidation(args: StatValidationArgs): Promise<ProofResult> {
    const url = new URL(`${this.cfg.baseUrl}/api/scores/stat-validation`);
    url.searchParams.set("fixtureId", args.fixtureId);
    url.searchParams.set("seq", String(args.seq));
    url.searchParams.set("statKey", String(args.statKey));
    if (args.statKey2 !== undefined) url.searchParams.set("statKey2", String(args.statKey2));

    const res = await fetch(url, { headers: await this.headers() });
    if (!res.ok) throw new Error(`TxLINE stat-validation failed: ${res.status} ${await safeText(res)}`);
    const raw: any = await res.json();

    const validation: ScoresStatValidation = {
      ts: Number(raw.ts ?? 0),
      statToProve: mapStat(raw.statToProve)!,
      eventStatRoot: toHex(raw.eventStatRoot),
      summary: {
        fixtureId: Number(raw.summary?.fixtureId ?? args.fixtureId),
        updateStats: {
          updateCount: Number(raw.summary?.updateStats?.updateCount ?? 0),
          minTimestamp: Number(raw.summary?.updateStats?.minTimestamp ?? 0),
          maxTimestamp: Number(raw.summary?.updateStats?.maxTimestamp ?? 0),
        },
        eventStatsSubTreeRoot: toHex(raw.summary?.eventStatsSubTreeRoot),
      },
      statProof: mapNodes(raw.statProof),
      subTreeProof: mapNodes(raw.subTreeProof),
      mainTreeProof: mapNodes(raw.mainTreeProof),
      statToProve2: mapStat(raw.statToProve2),
      statProof2: raw.statProof2 ? mapNodes(raw.statProof2) : undefined,
    };

    // Best-effort reconstruction of the claimed root for display. The real check
    // happens on-chain (validateStat) — see file header.
    const claimedRoot = foldProof(hashStat(validation.statToProve), validation.statProof);

    return {
      validation,
      mainRoot: claimedRoot,
      anchored: true,
      source: "live",
      endpoint: `${this.cfg.baseUrl}/api/scores/stat-validation?fixtureId=${args.fixtureId}&seq=${args.seq}&statKey=${args.statKey}${
        args.statKey2 !== undefined ? `&statKey2=${args.statKey2}` : ""
      }`,
    };
  }

  status(): TxlineStatusInfo {
    return {
      mode: "live",
      baseUrl: this.cfg.baseUrl,
      configured: !!this.cfg.apiToken,
      detail: this.cfg.apiToken
        ? `Live mode: ${this.cfg.baseUrl}. Proofs fetched from /api/scores/stat-validation; authoritative verification is on-chain (Txoracle validateStat).`
        : "Live mode selected but TXLINE_API_TOKEN is not set — set it (World Cup free tier) or use TXLINE_SOURCE=replay.",
    };
  }
}

async function safeText(res: Response): Promise<string> {
  try {
    return (await res.text()).slice(0, 200);
  } catch {
    return "";
  }
}
