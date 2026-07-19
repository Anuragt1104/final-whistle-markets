# Final Whistle — submission

## One-sentence pitch

Final Whistle is a living football exchange where TxLINE supplies the moment and observed finality, traders set prices through real shared fills, and a falsifiable Merkle proof can release Solana escrow.

## Links

- **Railway:** https://web-production-90a993.up.railway.app
- **Repository:** https://github.com/Anuragt1104/final-whistle-markets
- **Final Whistle program:** [8wb9GJyG8SCJD3ScUpaXvf3pinwcU2dJPYLn4VuzHHKQ](https://explorer.solana.com/address/8wb9GJyG8SCJD3ScUpaXvf3pinwcU2dJPYLn4VuzHHKQ?cluster=devnet)
- **Txoracle program:** [6pW64gN1s2uqjHkn1unFeEjAwJkPGHoppGvS715wyP2J](https://explorer.solana.com/address/6pW64gN1s2uqjHkn1unFeEjAwJkPGHoppGvS715wyP2J?cluster=devnet)
- **Escrow initialization:** [2e4NEw…V9LtE](https://explorer.solana.com/tx/2e4NEwQAUxtvGyzHLmqJQH5ALVgK7JXyMaAaJies1kNTMxvFF7MScSnoZ7zx4G452GffZa4LvAwShJJkNMTV9LtE?cluster=devnet)
- **Escrow deposit:** [2eYRCW…EjxXZ](https://explorer.solana.com/tx/2eYRCWoWbpxbsYqBpGA4yNh6ri7UN4CN9dCDWCiQVvR8M3H9uppCGTtVQ4xkmoRnjTb6kzCRfLuRLG8tSLfEjxXZ?cluster=devnet)
- **Non-authority settlement with `validate_stat` CPI:** [3QfZDT…247B8](https://explorer.solana.com/tx/3QfZDThx3AXpiaE9YvhmQ56PBciWhPBHNunBY9Pp9DUNsK4TFzWQNJ2vcZ2zCd5tAX2tYphTneEETuk8TSE247B8?cluster=devnet)
- **Winner claim:** [45NZo5…t1FY2X](https://explorer.solana.com/tx/45NZo5kkgGL7qG2mXGSjC27mGTDguY8Uu6Ed1TzeukRLsMzZrUUtFBvTfZxQwjuogWX9KVyRrSNcTzqAcGt1FY2X?cluster=devnet)

## Architecture

`TxLINE fixtures + score SSE → normalization and sequence dedupe → deterministic market curator + LMSR → Postgres exchange repository → scoped browser SSE → final TxLINE sequence → Merkle validation → optional Solana settle_market CPI into Txoracle validate_stat`

The canonical live runtime is immutable. Each historical walkthrough gets a private `replay:<sessionId>` runtime, so a judge starting a replay cannot replace the match seen by another visitor. Checkpoint advancement processes captured records sequentially, then publishes one atomic resulting patch.

## TxLINE feedback

The combination of a low-latency score stream and outcome-verifiable Merkle proofs is the real product primitive: one feed can create a market, close it at an observed final sequence, and independently prove its answer. StablePrice is useful as a separately labeled reference, but historical coverage should be discoverable per fixture and explicit empty responses should be documented. A durable historical-score window and clearer finality examples materially improve judgeable demos.

## Honest boundaries

- Trading uses durable **mock-USDC in an application ledger**; it is not real-money wagering.
- Mexico–England is **captured TxLINE event data**. Its historical StablePrice response was empty, so the opening price is labeled `MODEL PRIOR`.
- The Mexico–England receipt is **local replay Merkle verified / application ledger settled**, not CPI-verified.
- The real on-chain CPI evidence is a separate, permanently labeled recorded USA–Belgium devnet lifecycle.
- The web service defaults to off-chain settlement for demo reliability. On-chain escrow is an explicit devnet proof path.
