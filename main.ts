// BTC Ledger entry: a low-turnover, drawdown-capped core/satellite bot.
//
// It starts fully invested (ETH core, SOL and RAY satellites), then only
// trades on slow, volatility-scaled trend breaks or hard drawdown caps.
// See STRATEGY.md for the reasoning. No network, no randomness, no imports:
// stdin lines in, one JSON decision line out per candle.

const STEP_MS = 900_000; // 15 minutes
const START_PBTC = 1_000_000_000_000; // 1 BTC in pBTC
const FEE_KEEP_NUM = 9_970; // a fill keeps 99.70% after the 0.3% fee
const FEE_KEEP_DEN = 10_000;
const QTY_SCALE = 1_000_000_000_000; // quantities are 1e-12 units

const INITIAL_WEIGHT: Record<string, number> = { ETH: 60, SOL: 20, RAY: 20 };
const PORTFOLIO_TRAIL = 0.06; // liquidate if equity falls 6% from its peak
const ASSET_TRAIL = 0.08; // exit one asset 8% below its peak close since entry
const TREND_STEPS = 48; // 12h momentum window for exits and re-entries
const CONFIRM_STEPS = 16; // 4h momentum must agree before re-entering
const EPOCH_STEPS = 48; // trend exits are only checked every 12h
const REENTRY_CHECK_STEPS = 16; // re-entries are checked every 4h
const LAST_ENTRY_STEP = 240; // no new buys in the final 12h of 288 steps
const SELL_COOLDOWN_STEPS = 16;

type Pending = {
  action: "buy" | "sell";
  pct: number;
  decidedAt: number; // candle close time the order was decided on
  equityAtDecision: number; // pBTC, for sizing the fill like the harness
  closeAtDecision: number; // pBTC per unit, for sell quantities
};

type AssetState = {
  closes: number[]; // log of close price in pBTC per unit
  lastClose: number; // pBTC per unit
  quantity: number; // 1e-12 units held
  peakClose: number; // highest close since the position was opened
  initialDone: boolean;
  lastSellStep: number;
  pending: Pending | null;
};

const assets = new Map<string, AssetState>();
let cashPbtc = START_PBTC;
let peakEquityPbtc = START_PBTC;
let stepIndex = -1;
let currentStepTime = -1;
let liquidating = false;

function stateFor(asset: string): AssetState {
  let s = assets.get(asset);
  if (!s) {
    s = {
      closes: [],
      lastClose: 0,
      quantity: 0,
      peakClose: 0,
      initialDone: false,
      lastSellStep: -1_000_000,
      pending: null,
    };
    assets.set(asset, s);
  }
  return s;
}

function equityPbtc(): number {
  let total = cashPbtc;
  for (const s of assets.values()) {
    if (s.quantity > 0 && s.lastClose > 0) {
      total += Math.floor((s.quantity * s.lastClose) / QTY_SCALE);
    }
  }
  return total;
}

function positionValuePbtc(s: AssetState): number {
  if (s.quantity <= 0 || s.lastClose <= 0) return 0;
  return Math.floor((s.quantity * s.lastClose) / QTY_SCALE);
}

// Apply a pending order at this candle's open, mirroring the harness rules.
// An order only fills on the immediately following candle of its asset.
function settlePending(s: AssetState, candleTime: number, open: number): void {
  const order = s.pending;
  s.pending = null;
  if (!order || open <= 0) return;
  if (candleTime !== order.decidedAt + STEP_MS) return; // expired, never filled
  if (order.action === "buy") {
    const spend = Math.floor((order.equityAtDecision * order.pct) / 100);
    if (spend <= 0 || spend > cashPbtc) return;
    const kept = Math.floor((spend * FEE_KEEP_NUM) / FEE_KEEP_DEN);
    const quantity = Math.floor((kept * QTY_SCALE) / open);
    if (quantity <= 0) return;
    cashPbtc -= spend;
    s.quantity += quantity;
    s.peakClose = Math.max(s.peakClose, open);
  } else {
    const wanted = Math.floor(
      (Math.floor((order.equityAtDecision * order.pct) / 100) * QTY_SCALE) /
        order.closeAtDecision,
    );
    const quantity = Math.min(s.quantity, wanted);
    if (quantity <= 0) return;
    const gross = Math.floor((quantity * open) / QTY_SCALE);
    cashPbtc += Math.floor((gross * FEE_KEEP_NUM) / FEE_KEEP_DEN);
    s.quantity -= quantity;
    if (s.quantity <= 0) {
      s.quantity = 0;
      s.peakClose = 0;
    }
  }
}

function momentum(s: AssetState, steps: number): number | null {
  const n = s.closes.length;
  if (n <= steps) return null;
  return s.closes[n - 1] - s.closes[n - 1 - steps];
}

// Per-candle log-return volatility over the recent window.
function volatility(s: AssetState): number {
  const n = s.closes.length;
  const window = Math.min(32, n - 1);
  if (window < 8) return 0.004;
  let mean = 0;
  const rets: number[] = [];
  for (let i = n - window; i < n; i++) {
    const r = s.closes[i] - s.closes[i - 1];
    rets.push(r);
    mean += r;
  }
  mean /= rets.length;
  let variance = 0;
  for (const r of rets) variance += (r - mean) * (r - mean);
  return Math.sqrt(variance / rets.length);
}

// Final guard for every emitted order: percentages must be finite integers
// inside the protocol's 0-100 range, even if an upstream calculation ever
// produced a fractional, negative, or non-finite value.
function checkedOrderPct(pct: number): number {
  if (!Number.isFinite(pct)) return 0;
  return Math.min(100, Math.max(0, Math.floor(pct)));
}

function buyDecision(
  asset: string,
  s: AssetState,
  candleTime: number,
  pct: number,
): string {
  const equity = equityPbtc();
  if (!Number.isFinite(equity) || equity <= 0) return '{"action":"hold"}';
  // Never ask for more than the cash on hand can pay for: pending sells do
  // not fund a buy, so size against cash actually settled.
  let pendingBuys = 0;
  for (const other of assets.values()) {
    if (other.pending && other.pending.action === "buy") {
      pendingBuys += Math.floor(
        (other.pending.equityAtDecision * other.pending.pct) / 100,
      );
    }
  }
  const affordable = Math.floor(
    (100 * Math.max(0, cashPbtc - pendingBuys)) / Math.max(1, equity),
  );
  const size = checkedOrderPct(Math.min(pct, affordable));
  if (size < 20) return '{"action":"hold"}';
  s.pending = {
    action: "buy",
    pct: size,
    decidedAt: candleTime,
    equityAtDecision: equity,
    closeAtDecision: s.lastClose,
  };
  s.peakClose = Math.max(s.peakClose, s.lastClose);
  return `{"action":"buy","pct":${size}}`;
}

function sellAllDecision(
  s: AssetState,
  candleTime: number,
): string {
  const pct = checkedOrderPct(100);
  s.pending = {
    action: "sell",
    pct, // asking for 100% of holdings always closes the position
    decidedAt: candleTime,
    equityAtDecision: equityPbtc(),
    closeAtDecision: s.lastClose,
  };
  s.lastSellStep = stepIndex;
  return `{"action":"sell","pct":${pct}}`;
}

function decide(asset: string, candleTime: number, open: number, close: number): string {
  const s = stateFor(asset);
  settlePending(s, candleTime, open);
  if (candleTime !== currentStepTime) {
    currentStepTime = candleTime;
    stepIndex += 1;
  }
  if (close > 0) {
    s.closes.push(Math.log(close));
    s.lastClose = close;
  }
  const equity = equityPbtc();
  if (equity > peakEquityPbtc) peakEquityPbtc = equity;
  const held = positionValuePbtc(s) > 0.03 * equity;
  if (held && close > s.peakClose) s.peakClose = close;

  // Opening allocation, placed on each asset's first candle. The weights
  // sum to 100, so the bot is fully invested from the second candle.
  if (!s.initialDone) {
    s.initialDone = true;
    const weight = INITIAL_WEIGHT[asset];
    if (weight !== undefined && stepIndex <= 4 && !liquidating) {
      return buyDecision(asset, s, candleTime, weight);
    }
    return '{"action":"hold"}';
  }

  // Hard drawdown cap on the whole portfolio: the score multiplies final
  // BTC by (1 - worst drawdown), so a deep slide is paid for twice.
  if (!liquidating && equity < peakEquityPbtc * (1 - PORTFOLIO_TRAIL)) {
    liquidating = true;
  }
  if (liquidating) {
    if (held) return sellAllDecision(s, candleTime);
    // Stay flat until a re-entry signal (below) qualifies; clear the flag
    // once nothing is held so the re-entry check can run.
    let anythingHeld = false;
    for (const other of assets.values()) {
      if (positionValuePbtc(other) > 0.03 * equity) anythingHeld = true;
      if (other.pending && other.pending.action === "sell") anythingHeld = true;
    }
    if (anythingHeld) return '{"action":"hold"}';
    liquidating = false;
    peakEquityPbtc = equity; // restart the drawdown reference from cash
  }

  if (held) {
    // Per-asset trailing stop, wide enough to ignore ordinary noise.
    if (s.peakClose > 0 && close < s.peakClose * (1 - ASSET_TRAIL)) {
      return sellAllDecision(s, candleTime);
    }
    // Slow trend exit, checked on 12h epochs only, with the threshold
    // scaled by the asset's own volatility (floored at a 3% slide).
    if (stepIndex > 0 && stepIndex % EPOCH_STEPS === 0) {
      const trend = momentum(s, TREND_STEPS);
      if (trend !== null) {
        const sigmaTrend = volatility(s) * Math.sqrt(TREND_STEPS);
        const exitLine = -Math.max(0.03, 1.75 * sigmaTrend);
        if (trend < exitLine) return sellAllDecision(s, candleTime);
      }
    }
    return '{"action":"hold"}';
  }

  // Flat in this asset: re-enter only on a confirmed, volatility-scaled
  // uptrend, checked every 4h, and never late in the window where the
  // round-trip fee cannot be earned back.
  if (
    stepIndex >= TREND_STEPS &&
    stepIndex < LAST_ENTRY_STEP &&
    stepIndex % REENTRY_CHECK_STEPS === 0 &&
    stepIndex - s.lastSellStep >= SELL_COOLDOWN_STEPS &&
    cashPbtc >= 0.2 * equity
  ) {
    const trend = momentum(s, TREND_STEPS);
    const confirm = momentum(s, CONFIRM_STEPS);
    if (trend !== null && confirm !== null && confirm > 0) {
      const vol = volatility(s);
      const sigmaTrend = vol * Math.sqrt(TREND_STEPS);
      if (trend > Math.max(0.01, 0.5 * sigmaTrend)) {
        // Volatility sizing: calmer assets may take the whole book,
        // wilder ones are capped so one slide cannot dominate drawdown.
        const cap = vol <= 0.0035 ? 100 : vol <= 0.005 ? 80 : 60;
        return buyDecision(asset, s, candleTime, cap);
      }
    }
  }
  return '{"action":"hold"}';
}

function handleLine(line: string): string {
  try {
    const msg = JSON.parse(line);
    const asset = String(msg.asset ?? "");
    const candleTime = Number(msg.t);
    const open = Number(msg.open);
    const close = Number(msg.close);
    if (!asset || !Number.isFinite(candleTime) || !(close > 0)) {
      return '{"action":"hold"}';
    }
    return decide(asset, candleTime, open, close);
  } catch {
    return '{"action":"hold"}';
  }
}

// Synchronous stdin loop: answer every line before reading further, exactly
// as the lockstep protocol requires.
const proc = (globalThis as any).process;
const fs = proc.getBuiltinModule ? proc.getBuiltinModule("node:fs") : null;
if (fs) {
  const chunk = Buffer.alloc(65_536);
  let buffered = "";
  for (;;) {
    let bytes = 0;
    try {
      bytes = fs.readSync(0, chunk, 0, chunk.length, null);
    } catch {
      break;
    }
    if (bytes <= 0) break;
    buffered += chunk.toString("utf8", 0, bytes);
    let newline = buffered.indexOf("\n");
    while (newline >= 0) {
      const line = buffered.slice(0, newline).trim();
      buffered = buffered.slice(newline + 1);
      if (line.length > 0) proc.stdout.write(handleLine(line) + "\n");
      newline = buffered.indexOf("\n");
    }
  }
  const rest = buffered.trim();
  if (rest.length > 0) proc.stdout.write(handleLine(rest) + "\n");
}
