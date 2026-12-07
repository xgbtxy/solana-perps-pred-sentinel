# Solana Perps & Prediction Sentinel (`v0.1.0`) — 2.5-Minute Demo Script

> **Target Duration:** `<= 2:30` (150 seconds)  
> **Hackathon:** Solana Foundation — Perps and Prediction Markets (`$50,000` Main Track)  
> **Live Terminal URL:** `https://solana-perps-pred-sentinel.yan8925298.workers.dev`  
> **Repository:** `https://github.com/xgbtxy/solana-perps-pred-sentinel`  
> **Compliance Positioning:** 100% read-only analytics & unsigned Solana Memo v2 attestations. Zero private keys, zero custody, zero trade execution. Not financial or wagering advice.

---

## Part 1 — Loom / Video Walkthrough Script

### `0:00 – 0:25` · The Wedge: Why Perps & Prediction Markets Need One Unified Brain
- **Screen:** Open the dark-mode Interactive Judge Terminal (`GET /`). Highlight the header badges (`v0.1.0 · solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp · USDC EPjFWd... · x402 PAYWALL: ACTIVE`).
- **Voiceover:**
  > "Hi Solana judges — this is **Solana Perps & Prediction Sentinel**, built from scratch for the Perps and Prediction Markets Hackathon. Perpetual futures traders on Drift and Jupiter Perps and event-contract traders on Polymarket and Kalshi constantly price the exact same underlying catalysts — yet almost no agent cross-checks them before sizing risk. Sentinel bridges both worlds in one zero-key, read-only analytical engine settled natively in **Solana USDC via x402 v2**."

### `0:25 – 1:05` · Flagship Tool: `cross_market_divergence` + Unsigned Solana Memo v2
- **Screen:** Stay on **Tab 1: Cross-Market Divergence (Flagship)**. Click **`SOL (Euphoric Perp vs Skeptical Odds)`**, then **`BTC (Short Crowded vs Bullish Odds)`**, pointing to the **Dual-Axis Sentiment SVG Gauge**, then click **`Copy Memo v2`**.
- **Voiceover:**
  > "Watch what happens on `SOL`: `SOL-PERP` traders are paying `+59.6%` annualized funding APR at a `+42.8 bps` Mark-Oracle premium, yet the matched `SOL > $80` prediction market prices only a `28%` implied probability on `$50k` of verified CLOB depth. Sentinel immediately flags `PERPS_EUPHORIC_VS_PREDICTION_SKEPTICAL` (`54/100` divergence index) and outputs a non-directional cash-and-carry observation scenario. Clicking `BTC` flips to `PERPS_PANIC_SHORT_VS_PREDICTION_RESILIENT` (`-36.8%` negative funding vs `68%` bullish event odds). Every decision generates a canonical SHA-256 digest and an **unsigned Solana Memo v2 instruction** (`keys: []`) so any keeper wallet can anchor its pre-trade audit on Solana."

### `1:05 – 1:45` · Perps Squeeze Radar & Prediction CLOB Microstructure Traps
- **Screen:** Switch to **Tab 2: Perps Funding & Basis Radar** (click `TRAP-PERP`), then **Tab 3: Prediction Orderbook Depth Audit** (click `SOL >$80`, `Lag Trap (>=0.98)`, and `Paper Depth Trap`), and finally click **`Test NO SAFE PICK Guard`** on the Compare Matrix.
- **Voiceover:**
  > "In Tab 2, `perps_funding_radar` scans live Solana perps across Drift Protocol and Jupiter Perps, catching extreme `OI/24hVol` leverage overhangs. In Tab 3, `prediction_depth_audit` normalizes raw Polymarket CLOB & Kalshi orderbooks to compute exact `$100 / $1,000 / $5,000` VWAP slippage and closed-form safe clip caps — catching `Paper Depth Trap` (`$185k` headline liquidity vs `$481` real book depth) and `Lag Trap` (`0.982` contract stuck unresolved past its end date). And when every candidate in `market_compare_matrix` is `HIGH` or `CRITICAL`, the **`NO SAFE PICK`** guardrail refuses to recommend a trade."

### `1:45 – 2:20` · Native Solana USDC x402 v2 Paywall & Streamable HTTP MCP
- **Screen:** Click **`Inspect Live 402`** to display the live Solana Mainnet USDC `PAYMENT-REQUIRED` challenge, then click **`Copy Claude MCP`**.
- **Voiceover:**
  > "Every tool is monetized at `$0.01` to `$0.02` in **Solana Mainnet USDC** via **x402 v2**, with free `?sample=true` previews, OpenAPI 3.1, `/.well-known/x402`, and Glama A-grade Streamable HTTP MCP annotations so Claude, Cursor, or any Solana trading agent connects in one click. Thanks for watching!"

---

## Part 2 — Build-in-Public X Post Copy

```text
Built Solana Perps & Prediction Sentinel v0.1.0 for the @solana Perps & Prediction Markets Hackathon! ⚡🛡️

100% read-only microstructure & cross-market divergence intelligence for AI agents & traders — settled per call in Solana USDC via x402 v2:

• Perps Funding & Mark-Oracle Basis Radar (Drift + Jupiter Perps)
• Real Polymarket CLOB & Kalshi $100/$1K/$5K VWAP slippage + Resolution Lag Radar
• Flagship `perps_vs_prediction_signal` cross-market divergence gauge
• Unsigned Solana Memo v2 SHA-256 attestations (zero private keys!)
• Streamable HTTP MCP (`/mcp`) for Claude & Cursor

Code (MIT): https://github.com/xgbtxy/solana-perps-pred-sentinel
```
