# Solana Perps & Prediction Sentinel (`v0.2.0`) — 2.5-Minute Demo Script

> **Target Duration:** `<= 2:30` (150 seconds)  
> **Hackathon:** Solana Foundation — Perps and Prediction Markets (`$50,000` Main Track)  
> **Live Terminal URL:** `https://solana-perps-pred-sentinel.yan8925298.workers.dev`  
> **Repository:** `https://github.com/xgbtxy/solana-perps-pred-sentinel`  
> **Demo Video (40s 1440×900 MP4 · `v0.2.0`):** `https://github.com/xgbtxy/solana-perps-pred-sentinel/releases/download/v0.2.0/solana-perps-pred-sentinel-demo-v0.2.0.mp4`  
> **Compliance Positioning:** 100% read-only analytics, Solana Mainnet-Beta L1 Anchor account verification & unsigned Solana Memo v2 SHA-256 attestations. Zero private keys, zero custody, zero trade execution. Not financial or wagering advice.

---

## Part 1 — Loom / Video Walkthrough Script

### `0:00 – 0:25` · Live Solana Mainnet-Beta L1 JLP Pool & Program Anchor Verification
- **Screen:** Open the dark-mode Interactive Judge Terminal (`GET /`). Highlight the `v0.2.0` header badges and the auto-hydrated live **Solana Mainnet-Beta L1 Anchor Decoder Banner** (`Slot · JLP On-Chain AUM ~$577M+ · 6 Custodies Verified · Gate: SAFE (HEALTHY) · catalog:live`, backed by 4-RPC failover & 45s cache). Click **`Probe Live Solana L1 RPC`** to switch to **Tab 5 (`Solana L1 JLP & Program Health`)** and show real-time RPC decoding of the 6 JLP Custody SPL Vaults (`SOL`, `ETH`, `WBTC`, `USDC`, `USDT`, `JupUSD`) plus `executable: true` on Jupiter Perps and Drift V2.
- **Voiceover:**
  > "Hi Solana judges — this is **Solana Perps & Prediction Sentinel v0.2.0**, built for the Perps and Prediction Markets Hackathon. Before sizing any trade, an autonomous agent must verify both Solana L1 solvency and cross-market positioning. Clicking **Probe Live Solana L1 RPC** queries Solana Mainnet-Beta directly, byte-decoding the **Jupiter JLP Pool** `u128` AUM (`$580M+`), all **6 Custody accounts and SPL Token Vaults**, and verifying **Jupiter Perps** and **Drift Protocol V2** program executability — with automatic fail-closed `BLOCK` gating if L1 state degrades."

### `0:25 – 1:05` · Dedicated Pre-Trade Risk Guard (`GET/POST /api/pretrade-risk` — Leverage Cap & Liquidation Margin)
- **Screen:** Switch to **Tab 2: Pre-Trade Risk Guard (Leverage & Liq)**. Show `SOL-PERP` + `LONG` + `3x` (`BLOCK`, recommended max `1x`, 4-factor SVG breakdown, net liquidation safety margin, carry drag, prediction event-risk note, and safer peer alternatives). Toggle **`SHORT`** (`SAFE`, constructive carry), then click **`ETH-PERP`** at **`3x`** (`SAFE`, `10x` max cap) vs **`20x`** (`BLOCK` escalation with `LEVERAGE_LIQUIDATION_BREACH` at `0%` net safety margin!).
- **Voiceover:**
  > "In **Tab 2**, our dedicated `perps_pretrade_risk_guard` — exposed over MCP and `GET/POST /api/pretrade-risk` — computes a 0-to-100 4-factor pre-trade risk score, recommended max leverage cap, and net liquidation safety margin after Mark-Oracle basis and 7-day funding drag. Watch `SOL-PERP` `LONG` at `3x` trigger `BLOCK` with a `1x` cap and surface safer peer alternatives, while `ETH-PERP` stays `SAFE` at `3x` yet escalates immediately to `BLOCK` at `20x` as net liquidation buffer collapses."

### `1:05 – 1:40` · Flagship `cross_market_divergence` & Unsigned Solana Memo v2 Attestation
- **Screen:** Switch to **Tab 1: Cross-Market Divergence (Flagship)**. Click **`SOL`** + **`LONG`**, then **`BTC`** + **`SHORT`**, pointing to the **Dual-Axis Sentiment SVG Gauge** and **Pre-Trade Verdict**, then click **`Copy Memo v2`**.
- **Voiceover:**
  > "Next, watch cross-market divergence on `SOL`: `SOL-PERP` traders pay `+59.6%` annualized funding APR at a `+42.8 bps` Mark-Oracle premium, while the matched `SOL > $80` prediction market prices only a `28%` probability. Clicking **Copy Memo v2** generates a canonical SHA-256 digest and an **unsigned Solana Memo v2 instruction** (`keys: []`) so any keeper wallet can anchor its pre-trade risk audit on Solana with zero server private keys."

### `1:40 – 2:05` · Perps Radar, Prediction CLOB Traps & `NO SAFE PICK` Guardrail
- **Screen:** Briefly show **Tab 3: Perps Funding & Basis Radar** (`TRAP-PERP`), **Tab 4: Prediction Orderbook Depth Audit** (`Lag Trap (>=0.98)` and `Paper Depth Trap`), and click **`Test NO SAFE PICK Guard`** on the Compare Matrix.
- **Voiceover:**
  > "In Tab 4, `prediction_depth_audit` normalizes raw Polymarket CLOB and Kalshi books to expose `$185k` paper liquidity illusions and unresolved post-expiry lag traps. And `market_compare_matrix` enforces **`NO SAFE PICK`** whenever every candidate is high or critical risk."

### `2:05 – 2:25` · Native Solana USDC x402 v2 Paywall & Streamable HTTP MCP
- **Screen:** Click **`Inspect 402 ($0.01)`** to display the live Solana Mainnet USDC `PAYMENT-REQUIRED` challenge, then click **`Copy Claude MCP`**.
- **Voiceover:**
  > "All 6 paid tools settle per call at `$0.01` to `$0.02` in **Solana Mainnet USDC** via **x402 v2**, with free `?sample=true` previews, OpenAPI 3.1, `/.well-known/x402`, Official MCP Registry `v0.2.0`, and Glama A-grade Streamable HTTP MCP annotations. Thanks for watching!"

---

## Part 2 — Build-in-Public X Post Copy

```text
Shipped Solana Perps & Prediction Sentinel v0.2.0 for the @solana Perps & Prediction Markets Hackathon! ⚡🛡️

100% read-only Solana L1 verification + pre-trade leverage/liquidation risk guard — settled per call in Solana USDC via x402 v2:

• Pre-Trade Risk Guard (GET/POST /api/pretrade-risk): 0-100 risk score, SAFE/CAUTION/BLOCK verdict, max leverage cap & net liquidation safety margin
• Direct Solana Mainnet-Beta L1 Anchor binary decode of Jupiter JLP Pool AUM + 6 Custodies/SPL Vaults + Drift/Jupiter liveness
• Real Polymarket CLOB & Kalshi $100/$1K/$5K VWAP slippage + Cross-Market Divergence
• Unsigned Solana Memo v2 SHA-256 attestations (zero private keys!)

Live: https://solana-perps-pred-sentinel.yan8925298.workers.dev
Code (MIT): https://github.com/xgbtxy/solana-perps-pred-sentinel
```
