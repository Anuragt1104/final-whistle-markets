import Link from "next/link";

export function TrustRail({
  fixtureId,
  finalSeq,
  finalitySource,
  source,
}: {
  fixtureId: string;
  finalSeq?: number;
  finalitySource?: string;
  source: "replay" | "live";
}) {
  const final = Boolean(finalSeq);
  return (
    <section className="trust-rail" aria-label="Settlement provenance">
      <div className="trust-stage trust-stage-ready">
        <span>01</span><div><small>DATA INPUT</small><strong>{source === "live" ? "TXLINE LIVE" : "CAPTURED TXLINE"}</strong></div>
      </div>
      <i />
      <div className="trust-stage trust-stage-ready">
        <span>02</span><div><small>SCORE STREAM</small><strong>SEQUENCE OBSERVED</strong></div>
      </div>
      <i />
      <div className={`trust-stage ${final ? "trust-stage-proof" : ""}`}>
        <span>03</span><div><small>FINALITY</small><strong>{final ? `${finalitySource ?? "FINAL"} / ${finalSeq}` : "AWAITING RECORD"}</strong></div>
      </div>
      <i />
      <Link className="trust-stage trust-stage-link" href={`/verify?fixtureId=${fixtureId}`}>
        <span>04</span><div><small>TXORACLE CPI</small><strong>{final ? "OPEN PROOF CONSOLE" : "LOCKED"}</strong></div>
      </Link>
    </section>
  );
}
