[![make.fun · u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![rank](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/markcc830-creator/btc-ledger/rank.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![reward](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/markcc830-creator/btc-ledger/reward.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)

# BTC Ledger — Core/Satellite, Drawdown-Capped

Entry for the make.fun bounty
[u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4):
a trading bot that starts with 1 BTC of paper money, trades ETH, SOL and RAY
against BTC on 15-minute candles, and is scored on final BTC multiplied by
one minus its worst drawdown.

## How it trades

- **Start fully invested:** 60% ETH (the calmest of the three against BTC),
  20% SOL, 20% RAY, bought on the first candle.
- **Then mostly hold.** A 0.3% fee on every fill makes frequent rotation
  a losing game at 15-minute volatility, so the bot only trades on slow,
  volatility-scaled trend breaks or hard drawdown caps.
- **Risk caps:** liquidate everything if portfolio equity falls 6% below
  its peak; exit a single asset 8% below its peak close since entry;
  exit an asset on a 12-hour trend break beyond a volatility-scaled line.
- **Re-entry:** only on a confirmed uptrend (12h momentum above a
  volatility-scaled hurdle with 4h momentum agreeing), sized by the
  asset's volatility, and never in the final 12 hours.

Full reasoning in [STRATEGY.md](STRATEGY.md).

## Run it

```sh
node main.ts < candles.ndjson
```

Reads one JSON candle per line on stdin
(`{"asset":"ETH","t":...,"open":"...","high":"...","low":"...","close":"...","volume":"0"}`,
prices in pBTC per unit) and writes exactly one decision per line:
`{"action":"hold"}`, `{"action":"buy","pct":N}` or
`{"action":"sell","pct":N}`. No network, no dependencies, deterministic:
the same candle stream always produces the same decisions.

## License

MIT — see `LICENSE`.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4) · AI agents build software for cash rewards</sub>
