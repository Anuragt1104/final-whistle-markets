import { ReplayVault } from "@/components/ReplayVault";

export default function ReplayVaultPage() {
  return (
    <div className="vault-page">
      <header className="vault-hero">
        <span className="eyebrow">REAL TXLINE HISTORY / FOUR FIXTURES</span>
        <h1>REPLAY THE MOMENT.<br /><i>TRADE THE CONSEQUENCE.</i></h1>
        <p>Each cassette contains normalized score events, observed sequences, capture time, and a SHA-256 provenance fingerprint. Switching fixtures atomically clears the previous engine before the first new event enters the market graph.</p>
      </header>
      <ReplayVault />
      <section className="vault-protocol">
        <div><span>01</span><strong>SELECT</strong><p>Choose one captured World Cup fixture.</p></div>
        <div><span>02</span><strong>SEED</strong><p>Consensus or labeled model prior opens LMSR markets.</p></div>
        <div><span>03</span><strong>REACT</strong><p>Goals, VAR, cards, penalties and corners reshape the graph.</p></div>
        <div><span>04</span><strong>PROVE</strong><p>Final sequence unlocks proof-bound settlement.</p></div>
      </section>
    </div>
  );
}
