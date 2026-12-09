# Strategy

## The problem in one line

The score is final BTC × (1 − worst drawdown) over 288 fifteen-minute
candles (72 hours), starting from 1 BTC, trading ETH, SOL and RAY quoted
in BTC. Every fill pays 0.3%, every order is at least 20% of total
holdings, orders fill at the next candle's open, and an entry with no
filled trade takes no prize. A deep drawdown is paid for twice: once in
the final balance and again in the multiplier. Fees are the other tax:
at 15-minute volatility of roughly 0.3–0.45% per candle against BTC, a
round trip costs about one candle's typical move, so churn destroys the
score (the kit's momentum baseline makes 440 trades on the practice
window and scores 0.62).

## Design choices

**Start fully invested, core/satellite.** The bot buys 60% ETH, 20% SOL
and 20% RAY on the first candle. ETH is the core because it is the
calmest of the three against BTC, which keeps the drawdown multiplier
shallow; SOL and RAY are minimum-size satellites so an idiosyncratic
run in either still contributes. Waiting in cash for a signal wastes a
large fraction of a 72-hour window and still has to pay the entry fee
later; the practice window's gains arrived as a broad alt-versus-BTC
move, which a diversified book captures without picking a winner.

**Hold unless a slow trend breaks.** Trend exits are evaluated only on
12-hour epochs (every 48 candles) using 12-hour log momentum, and only
fire when momentum falls below a volatility-scaled line:
−max(3%, 1.75 × σ₄₈), where σ₄₈ is the asset's recent per-candle
volatility scaled to 48 candles. Wilder assets get a wider line, so
ordinary noise in RAY does not trigger the same exit as a genuine ETH
slide. Checking rarely and demanding a large move keeps turnover near
zero in flat or rising markets.

**Hard drawdown caps.** Two stops sit above the trend rule:

- Portfolio: if total equity falls 6% below its running peak, sell
  everything. This directly caps the score's drawdown multiplier in a
  sustained alt-versus-BTC decline, at the cost of possibly exiting
  before a recovery.
- Per asset: exit a position that closes 8% below its peak close since
  entry, catching a single-asset collapse the portfolio cap might miss.

**Re-entry needs confirmation and is volatility-sized.** While flat in
an asset (after an exit or a liquidation), the bot checks every 4 hours
whether 12-hour momentum exceeds max(1%, 0.5 × σ₄₈) with 4-hour
momentum also positive — a hysteresis band far above the exit line, so
it cannot flip-flop. Position size is capped by volatility: up to 100%
of holdings for a calm asset (σ ≤ 0.35% per candle), 80% up to 0.5%,
60% above that, and never more than settled cash can pay for (pending
sell proceeds do not fund buys). No new buys are opened in the final
12 hours, where a round-trip fee cannot be earned back. Re-entries are
evaluated as each asset's candle arrives, in feed order (ETH, SOL,
RAY), so ties go to the calmer asset.

**The bot tracks its own book.** The protocol sends no balance, so the
bot mirrors the harness accounting itself: cash in pBTC, positions in
1e-12 units, pending orders settled at the next candle's open with the
0.3% fee, orders expiring unfilled if the asset's next candle is
missing. Sell orders ask for 100% of holdings, which the rules cap at
the whole position, so exits always fully close.

## What it deliberately does not do

No leverage or shorting (the market offers neither), no mean-reversion
scalping (fees), no cross-sectional rotation on short momentum (the
practice window whipsaws it), no randomness, no network, no parameters
fitted to individual practice-window candles — thresholds are round
numbers scaled by each asset's own volatility.

## Practice-window result

On the kit's practice window the bot makes its three opening buys and
holds: final BTC 1.0844, worst drawdown 1.90%, score 1.0638 — above the
hold baseline's 1.0000 (which is prize-ineligible for never trading)
and the momentum baseline's 0.6209. The final window is a future
72 hours, so this is a sanity check on behaviour, not a forecast.
