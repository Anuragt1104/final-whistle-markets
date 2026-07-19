import Link from "next/link";

const STORY = [
  {
    number: "01",
    label: "THE MOMENT",
    title: "TXLINE TELLS US WHAT HAPPENED",
    copy: "Goals, cards, corners, VAR and finality arrive as observed, sequenced match truth—not operator opinion.",
    tone: "live",
  },
  {
    number: "02",
    label: "THE PRICE",
    title: "TRADERS DECIDE WHAT IT IS WORTH",
    copy: "Every fill changes the shared LMSR book. Match events create context; they never manufacture volume or rewrite a position.",
    tone: "chalk",
  },
  {
    number: "03",
    label: "THE ANSWER",
    title: "PROOF RELEASES THE MONEY",
    copy: "Observed finality unlocks a Merkle check. A valid proof settles; one changed stat breaks the chain at the exact failed stage.",
    tone: "cyan",
  },
] as const;

export default function LandingPage() {
  return (
    <div className="landing-command">
      <section className="landing-hero">
        <div className="landing-pitch" aria-hidden="true"><i /><i /><i /></div>
        <div className="landing-hero-copy">
          <div className="landing-kicker"><span /> TXLINE-POWERED / SHARED SPORTS EXCHANGE</div>
          <h1>THE MATCH CREATES<br /><em>THE MARKET.</em></h1>
          <p>Football asks a new question every second. Final Whistle turns the material moments into tradable markets, lets people discover the price together, and uses proof—not an operator—to settle the answer.</p>
          <div className="landing-actions">
            <Link className="landing-primary" href="/exchange">ENTER LIVE EXCHANGE <span>↗</span></Link>
            <Link className="landing-secondary" href="/demo">WATCH A REAL REPLAY <span>→</span></Link>
          </div>
          <div className="landing-truthline"><span>REAL MATCH EVENTS</span><i /><span>SHARED PRICES</span><i /><span>FALSIFIABLE SETTLEMENT</span></div>
        </div>

        <div className="landing-market-visual" role="img" aria-label="A match event branching into tradable markets and a proof gate">
          <div className="landing-clock"><small>MATCH CLOCK</small><strong>90:00</strong><span>FINALITY AWAITS SEQUENCE</span></div>
          <div className="landing-root"><small>OBSERVED EVENT</small><strong>GOAL</strong><span>SEQ → MARKET CONTEXT</span></div>
          <div className="landing-branch landing-branch-a"><small>NEXT EVENT</small><strong>WHO SCORES NEXT?</strong><b>TRADERS SET PRICE</b></div>
          <div className="landing-branch landing-branch-b"><small>MATCH RESULT</small><strong>LIVE OUTCOME</strong><b>SHARED LMSR BOOK</b></div>
          <div className="landing-branch landing-branch-c"><small>PROOF GATE</small><strong>VALIDATE STAT</strong><b>TXORACLE CPI</b></div>
          <svg viewBox="0 0 600 520" aria-hidden="true">
            <path d="M120 260 C220 260 225 120 345 120" />
            <path d="M120 260 C220 260 245 270 365 270" />
            <path d="M120 260 C220 260 225 420 345 420" />
          </svg>
        </div>
        <div className="landing-scan" aria-hidden="true" />
      </section>

      <section className="landing-manifesto">
        <header><span>THE COMPLETE VALUE CHAIN</span><h2>FROM WHISTLE<br />TO WITHDRAWAL.</h2><p>One product makes TxLINE indispensable at every stage.</p></header>
        <div className="landing-story-grid">
          {STORY.map((item) => (
            <article className={`landing-story landing-story-${item.tone}`} key={item.number}>
              <span>{item.number}</span><small>{item.label}</small><h3>{item.title}</h3><p>{item.copy}</p>
            </article>
          ))}
        </div>
      </section>

      <section className="landing-demo-path">
        <div className="landing-demo-copy">
          <span className="eyebrow">NO KICKOFF REQUIRED</span>
          <h2>REPLAY THE MOMENT.<br /><em>TRADE THE CONSEQUENCE.</em></h2>
          <p>Enter a captured TxLINE match, buy a position, jump through goal, VAR, red card and penalty, then settle from the observed final sequence. Every replay is private. Every trade survives the story.</p>
          <Link href="/demo">OPEN REPLAY VAULT <span>→</span></Link>
        </div>
        <div className="landing-sequence" aria-label="Replay demonstration sequence">
          <div><small>SEQ 338</small><strong>ENGLAND GOAL</strong><span>CONTEXT SHIFTS</span></div>
          <i />
          <div><small>SEQ 380</small><strong>VAR REVIEW</strong><span>MARKET FREEZES</span></div>
          <i />
          <div><small>SEQ 568</small><strong>RED CARD</strong><span>TENSION SPIKES</span></div>
          <i />
          <div><small>SEQ 1046</small><strong>GAME FINALISED</strong><span>PROOF READY</span></div>
        </div>
      </section>

      <section className="landing-proof">
        <div className="landing-proof-title"><span>THE FAILURE IS THE FEATURE</span><h2>TRUST ENDS<br />EXACTLY HERE.</h2></div>
        <div className="landing-proof-chain">
          <div className="proof-chain-ok"><small>01</small><strong>FINAL EVENT</strong><span>OBSERVED</span></div><i />
          <div className="proof-chain-fail"><small>02</small><strong>PROVEN STATS</strong><span>+3 TAMPER</span></div><i />
          <div className="proof-chain-stop"><small>03</small><strong>MERKLE PATH</strong><span>STOPPED</span></div><i />
          <div className="proof-chain-stop"><small>04</small><strong>ESCROW</strong><span>LOCKED</span></div>
        </div>
        <p>Change one proven value and the chain fails before settlement. The receipt tells you where trust stopped—and never rewrites the stored evidence.</p>
      </section>

      <section className="landing-final-cta">
        <span>FINAL WHISTLE / LIVE MARKET COMMAND</span>
        <h2>TRADE THE CONSEQUENCE.<br /><em>SETTLE THE TRUTH.</em></h2>
        <div><Link className="landing-primary" href="/exchange">OPEN THE MARKET <span>↗</span></Link><Link className="landing-secondary" href="/demo">RUN THE JUDGE STORY <span>→</span></Link></div>
      </section>
    </div>
  );
}
