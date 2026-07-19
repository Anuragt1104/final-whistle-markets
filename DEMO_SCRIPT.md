# Final Whistle — final 4:48 video script

**Canonical app:** https://web-production-90a993.up.railway.app<br>
**Recording path:** `/demo` → Mexico–England → trade → checkpoints → settle → tamper → recorded devnet evidence

Record clean screen clips first, voiceover second, and the face introduction last. Use 1440×900 at 100% browser zoom, a fresh replay session, captions, and no copyrighted match footage.

| Time | Screen direction | Voiceover |
|---|---|---|
| **0:00–0:12** | Face to camera; logo lands on the final sentence. | “Football changes every second, but prediction markets stay static—and users still trust an operator to declare the winner. Final Whistle makes every material moment tradable, then lets proof, not us, release the money.” |
| **0:12–0:34** | Landing hero → enter live exchange; pan across scoreboard ribbon, featured match, TxLINE health, traded volume and liquidity. | “This is a live sports exchange powered by TxLINE. Fixtures, scores, match state, and events come from its feed. StablePrice, when available, is shown separately as a reference. The exchange price belongs to traders, and when data is unavailable we stop and label it—we never manufacture movement.” |
| **0:34–0:56** | Replay Vault: Mexico–England fixture, event count, capture time, SHA-256. | “A judge should not need to wait for kickoff. These are four real captured TxLINE histories with fixture IDs, observed sequences, timestamps, and raw-stream fingerprints. I’ll replay Mexico–England: 121 normalized records preserved after API access ends.” |
| **0:56–1:27** | Start replay. Select England in Match Result; show quote revision, average execution, impact; buy 25 mock-USDC. | “The historical odds endpoint returned no StablePrice for this fixture, so Final Whistle says model prior instead of inventing consensus. I buy England with mock USDC. The backend quotes against a market revision, commits the fill transactionally to Postgres, and publishes only the changed market over scoped SSE. Events never fabricate volume.” |
| **1:27–1:55** | Jump to England goal, sequence 338; show score, event rail, branch animation. | “Now the observed TxLINE goal arrives at sequence 338. The goal does not fake a trade. It changes the match context and creates new opportunities in the Living Market Graph.” |
| **1:55–2:28** | Jump through VAR, red-card and penalty checkpoints; focus curator strip and four-market cap. | “VAR freezes the moment. A red card changes discipline and tension. A penalty creates a short-lived market with an exact resolving event. The deterministic curator reads phase, intensity, score tension, feed coverage, and recent event rate, then surfaces at most four markets it can actually resolve.” |
| **2:28–2:52** | Pan and zoom. Select a deep node; show ancestry, faded branches, archive cluster. | “This graph is causal, not decorative. Every node records its parent event, depth is unbounded, completed branches archive, and focusing a market preserves its ancestry. The backend keeps the complete graph while the browser renders only the useful frontier.” |
| **2:52–3:15** | Jump to final: 2–3, `game_finalised`, period 100, sequence 1046, trading locked. | “At full time we still do not settle from a guessed scoreboard. TxLINE emits `game_finalised`, period 100, at observed sequence 1046. Only that finality record closes trading and enables proof retrieval.” |
| **3:15–3:48** | Settle Match Result; open receipt pipeline; activate +3 tamper. | “This replay receipt deterministically proves the captured result against its local replay root and settles the application ledger. Now I change one proven stat by three. The first Merkle fold breaks, every downstream stage stops, and the receipt becomes invalid. The failure is the feature: the check gate tells us exactly where trust ended.” |
| **3:48–4:20** | Switch to “Recorded devnet CPI”; highlight USA–Belgium settle and claim links. | “For the real on-chain path, this is a recorded USA–Belgium devnet lifecycle using real TxLINE proof data. Mock USDC entered escrow. A keeper who was not the market authority called our `settle_market`. Our program CPI-called Txoracle `validate_stat` against the anchored root, settlement succeeded, and the winner claimed. A tampered proof cannot pass that path.” |
| **4:20–4:36** | Architecture strip: TxLINE → normalizer → curator/LMSR → Postgres/scoped SSE → proof → Solana. | “TxLINE supplies three things the product cannot fake: the moment through its score stream, finality through an observed sequence, and settlement truth through its Merkle proof. Private replays never replace live state, and durable shared trades survive application restarts.” |
| **4:36–4:48** | Living Graph, then logo and Railway URL. | “Final Whistle is not another static sportsbook screen. It is a living exchange where football creates the questions, traders set the price, and TxLINE proves the answer. Trade the consequence. Settle the truth.” |

## Required visible labels

- `CAPTURED TXLINE EVENT DATA`
- `MODEL PRIOR — HISTORICAL STABLEPRICE UNAVAILABLE`
- `TRADING: DURABLE MOCK-USDC APPLICATION LEDGER`
- `REPLAY PROOF: LOCAL MERKLE VERIFIED`
- `RECORDED DEVNET EVIDENCE — USA v BELGIUM`
- `REAL SETTLE_MARKET → TXORACLE VALIDATE_STAT CPI`

## Recording checklist

- Fresh browser context and pre-connected demo identity.
- Jump in order: goal → VAR → red card → penalty → final. Backward jumps intentionally require reset.
- Keep Mexico–England receipt on the local-replay tab; only switch to the separate USA–Belgium panel for real CPI evidence.
- Disable notifications and unrelated extensions; export between 4:40 and 4:50.
