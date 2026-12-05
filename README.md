# Token Radar — radar-4

![Token Radar](badge/token-radar-01.svg)
![Rank](badge/token-radar-01/riefz86/makefun-token-radar-01-v2/rank.svg)
![Reward](badge/token-radar-01/riefz86/makefun-token-radar-01-v2/reward.svg)

Which pre-token protocol is worth farming next? A radar over every protocol in
the snapshot that records no token, ranked by the implied value of the token it
might one day issue — fitted from the snapshot's own figures (TVL, seven-day
growth, and how long it has run with no token), with a farm plan, its cost, and
its time on every row.

Ref: 9hts85as

## How it works

`main.ts` (Node 22, standard library only, no network) reads
`/input/snapshot.json` and fits everything from that snapshot alone:

- **Size curve.** OLS of log market cap on log TVL over the 128 protocols
  whose token already trades. A two-segment variant (split at $1B TVL) and
  four extra terms (age, chains, growth, category) are tested with
  leave-one-out and walk-forward misses; a term is kept only when it beats
  the base on both tests by at least 1%. A shuffled-growth negative control
  checks the tests can tell signal from noise.
- **Launch odds.** Logistic regression over the standalone peers, with
  category shares shrunk toward the base rate. Six feature sets are compared
  on 10-fold and walk-forward Brier scores; the best set that beats the base
  rate on both is kept. Growth clipping at ±15% vs ±25% is tested the same
  way.
- **Range.** P10/P25/P75/P90 of the base curve's leave-one-out residuals,
  with calibration reported (share of residuals inside the stated bands).
- **Board.** All 40 watchlist protocols plus every other rankable pre-token
  protocol, ranked by implied value (launch value × launch odds). Farm
  economics — plan sized from TVL, hold from age, six transactions of gas,
  a 5% pool drop, a 2% annual capital charge — give each row a FARM /
  MARGINAL / SKIP verdict and six concrete steps with cost and time.
- **Evidence.** The program bakes a “Method & evidence” block into
  `index.html` at runtime: the fitted equation, every test table, the
  ledger, and the top 10 with one line of reason each — so the dossier's
  text carries the evidence, not just the code.

## Run

```sh
node main.ts [--input <dir>] [--output <dir>]
```

Writes `board.json`, `data.js`, `dashboard/`, `screenshots/` and
`dossier.json` to the output directory (defaults `/input`, `/output`).
Two runs to different output directories are byte-identical.

## License

MIT — see `LICENSE`. SPDX-License-Identifier: MIT.
