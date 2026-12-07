# Submission: Solana Perps & Prediction Sentinel (`v0.1.0`)

**Hackathon:** Solana Foundation — **Perps and Prediction Markets Hackathon** (`https://hackathons.solana.com/hackathons/perps-and-prediction-markets`)  
**Track Targeted:** **Main Track (`$50,000` Solana Foundation Prize Pool — Trading Agents & Risk/Analytics Infrastructure)**  
**Built:** December 2026 (100% original greenfield build created specifically during the Dec 1–8, 2026 hackathon window)  
**Compliance Statement:** 100% read-only perpetuals & prediction market analytics. Holds **zero private keys**, executes **zero trades**, provides **no custody**, and is **not financial, investment, or event-wagering advice**.

---

## Verified Official Hackathon Rules Audit (`2026-12-07`)

Verified directly against `https://hackathons.solana.com/hackathons/perps-and-prediction-markets`:

1. **Timeline & Prize Structure (`$51,000` Total)**:
   - **Submission Deadline:** Tuesday, December 8, 2026 at 4:00 PM ET (`2026-12-08 16:00 ET`), with judging running through December 15, 2026.
   - **Main Track (`$50,000`, Solana Foundation):** Awarded across every submission with **6 ranked prizes** — 1st `$9,900`, 2nd `$9,000`, 3rd `$8,500`, 4th `$8,000`, 5th `$7,500`, 6th `$7,100`.
   - **Official Eligible Build Categories:**
     - *Perpetuals:* perp DEXs & order books, **margin and risk engines**, liquidations & keepers
     - *Prediction markets:* new market designs, AMMs & market makers, **resolution and oracles**
     - *Trading:* **terminals, aggregators and routers, bots and agents**
     - *Infrastructure:* **price feeds, data and analytics, risk dashboards, settlement**
   - **Official Judging Criteria:** Centered on *"Could this be a real product that people will actually use?"* across four pillars: **(a) Real user and problem**, **(b) Working end-to-end demo**, **(c) A reason it belongs on Solana**, and **(d) Quality of execution**.
2. **PREDICT Spark `$1,000` Sponsor Bounty Assessment (Intentional Main-Track Focus)**:
   - The PREDICT Spark `$1,000` bounty (*Best use of the pm-AMM*) explicitly stipulates: *"The pm-AMM must be a core part of the product, not a side feature or a mock"*, places its largest judging weight on **real on-chain users, trades, volume, and fees generated on the pm-AMM**, and awards a `$1,000` investment rather than a pure grant.
   - Accordingly, **we target the `$50,000` Solana Foundation Main Track exclusively**, avoiding superficial side-feature claims and focusing 100% on deep, production-grade execution across **Solana Perpetuals + Prediction Markets**.
3. **Eligibility & Smart Contract Compliance**:
   - Open globally to individuals and teams (one submission per team, requiring at least one GitHub, live demo, or video link; no geographic exclusion on the official rules page).
   - Deploying a custom on-chain Rust/Anchor program is **not required** for the Trading Terminals/Agents and Data/Analytics/Risk Infrastructure verticals. Our **read-only analytical engine + native Solana Mainnet USDC (`EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v`) x402 v2 micropayments + unsigned Solana Memo v2 (`MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr`) SHA-256 attestations** is 100% compliant and non-custodial.

---

## One-Liner

An autonomous, zero-key **Solana perpetuals funding/basis radar & prediction market orderbook depth/divergence MCP server** that fuses **Drift / Jupiter Perps positioning** with **Polymarket CLOB & Kalshi implied probabilities**, emits **unsigned Solana Memo v2 SHA-256 decision attestations**, and settles per-call agent usage in **Solana Mainnet USDC via x402 v2**.

---

## Alignment with the 4 Official Judging Criteria

### 1. Real User & Problem: Bridging the Perps ↔ Prediction Markets Blind Spot
Traders and autonomous AI agents operating across **perpetual futures** and **prediction markets** systematically lose money to three hidden microstructure traps:
1. **Unhedged Perp Crowding & Basis Dislocations:** Leveraged perpetual traders frequently bid `SOL-PERP` or `BTC-PERP` into `+60%` to `+120%` annualized funding APR while event-contract markets price a far lower probability of spot reaching the implied target (`PERPS_EUPHORIC_VS_PREDICTION_SKEPTICAL` — or the inverse short-squeeze setup `PERPS_PANIC_SHORT_VS_PREDICTION_RESILIENT`).
2. **Prediction Market "Paper Liquidity" Traps:** Headline liquidity figures often mask thin central limit order books where a `$1,000` or `$5,000` exit blows through multiple price levels or cannot fill at all.
3. **Convergence & Oracle Resolution Lag (`>=0.95` / `<=0.05`):** Agents buying "near-certain" `98¢` outcome shares near or past `endDate` suffer unexpected UMA/oracle dispute delays and severe annualized capital lockup drag.

### 2. Why It Belongs on Solana
1. **Native Solana Perps Telemetry:** Scans **Drift Protocol** (`data.api.drift.trade/contracts`) and **Jupiter Perpetuals** (`perps-api.jup.ag/v1/market-stats` for `SOL`, `BTC`, `ETH` JLP perps on Solana) cross-checked against global linear perp benchmarks to surface real-time funding APR, Mark-Oracle basis, and Solana cross-venue spread.
2. **Sub-Cent Agentic Settlement in Solana USDC (`x402 v2`):** Every analytical call (`$0.01–$0.02`) settles directly in **Solana Mainnet USDC** (`EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v` on `solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp`) — economics that only work on Solana's sub-second, sub-cent finality.
3. **Unsigned Solana Memo v2 On-Chain Audit Trail:** Every report computes a canonical **SHA-256 `decisionDigest`** and returns an unsigned **Solana Memo v2 instruction** (`MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr`, `keys: []`) so any Solana wallet or keeper bot can anchor its pre-trade risk check on-chain without trusting the server with private keys.

### 3. Working End-to-End Product & 4 Standardized Tools
Available simultaneously via **Zero-CDN Dark Interactive Judge Terminal (`GET /`)**, **REST (`POST /api/*`)**, and **Streamable HTTP MCP (`POST /mcp`)**:
- **`perps_funding_radar` (`$0.01` Solana USDC / `?sample=true` `$0`):** Ranks Solana perpetuals by annualized funding APR, Mark-Oracle basis (bps), `OI / 24hVol` leverage overhang, carry regime, and `0–100` squeeze risk score.
- **`prediction_depth_audit` (`$0.01` Solana USDC / `?sample=true` `$0`):** Walks real Polymarket CLOB & Kalshi orderbooks (normalizing Polymarket's raw ascending-bid / descending-ask wire order), computing exact `$100 / $1,000 / $5,000` VWAP exit & entry slippage, closed-form `maxSafeExitClipUsd` (`<= 150 bps`), Paper-vs-Real liquidity ratio, and Resolution Lag status.
- **`cross_market_divergence` (`$0.02` Solana USDC / `?sample=true` `$0`):** Flagship synthesis tool pairing `SOL`, `BTC`, or `ETH` perpetual funding/basis sentiment (`-100..+100`) against matched Polymarket/Kalshi implied bullish conviction (`-100..+100`) to emit `perps_vs_prediction_signal`, non-directional observation scenarios, and Memo v2 attestation.
- **`market_compare_matrix` (`$0.02` Solana USDC / `?sample=true` `$0`):** Ranks `2–5` perpetuals and/or prediction markets side by side with an automatic **`NO SAFE PICK` guardrail** whenever all candidates are `HIGH` or `CRITICAL` risk.

### 4. Execution Quality & Protocol Hardening
- **Fail-Closed x402 v2 & MCP Security:** `402-before-validation` on unpaid calls; strict `additionalProperties: false` & SSRF validation **before** facilitator `/verify` on paid calls; paid JSON-RPC batches rejected (`400 -32600`, zero settlement); id-less MCP notifications return `202` with zero settlement.
- **Glama A-Grade & Open Discovery:** Imperative tool descriptions, zero parenthetical fragments, read-only MCP `annotations`, OpenAPI `3.1.0` with `x-payment-info`, `/.well-known/x402`, `/llms.txt`, and Official MCP Registry `server.json`.

---

## Reproducible Local Verification

```bash
npm install
npx tsc --noEmit
npm test
npm run dev
```
