# Submission: Solana Perps & Prediction Sentinel (`v0.2.0`)

**Hackathon:** Solana Foundation — **Perps and Prediction Markets Hackathon** (`https://hackathons.solana.com/hackathons/perps-and-prediction-markets`)  
**Track Targeted:** **Main Track (`$50,000` Solana Foundation Prize Pool — Trading Agents & Risk/Analytics Infrastructure)**  
**Built:** December 2026 (100% original greenfield build created specifically during the Dec 1–8, 2026 hackathon window)  
**Compliance Statement:** 100% read-only perpetuals & prediction market analytics + unsigned Solana Memo v2 SHA-256 attestations. Holds **zero private keys**, executes **zero trades**, provides **no custody**, and is **not financial, investment, or event-wagering advice**.

---

## 10-Second Copy-Paste Submission Form Kit (`hackathons.solana.com/hackathons/perps-and-prediction-markets`)

### Project Name
```text
Solana Perps & Prediction Sentinel
```

### Tagline
```text
Zero-key Solana L1 JLP/Drift verifier, pre-trade leverage & liquidation risk guard, and prediction market divergence MCP server (x402 v2 Solana USDC + Memo v2).
```

### Short Description
```text
Solana Perps & Prediction Sentinel (v0.2.0) is a 100% read-only autonomous risk intelligence terminal, REST API, and Streamable HTTP MCP server for Solana perpetuals (Drift Protocol & Jupiter Perps) and prediction markets (Polymarket CLOB & Kalshi). It binary-decodes live Solana Mainnet-Beta L1 Jupiter JLP Pool AUM and 6 Custody SPL vaults, computes 0-100 pre-trade risk verdicts (SAFE/CAUTION/BLOCK) with recommended max leverage caps and net liquidation safety margins, detects cross-market perps-vs-prediction sentiment divergence, anchors every report with an unsigned Solana Memo v2 SHA-256 attestation (zero private keys), and settles per-call usage in Solana Mainnet USDC via x402 v2.
```

### Full Description
```text
Solana Perps & Prediction Sentinel (v0.2.0) bridges the critical risk blindness facing Solana perpetuals traders and autonomous AI agents operating across perp DEXs and prediction markets.

WHAT IT SOLVES
1. Off-Chain L1 Blindness: Agents routinely read off-chain perp REST feeds without verifying Solana L1 state. Our `solana_onchain_perps_health` engine queries Solana Mainnet-Beta JSON-RPC directly (with 4-RPC public failover, soft cooldown, 2-round batched reads, and 45s healthy edge cache) to byte-decode the Jupiter JLP Pool Anchor account (`u128` AUM ~$580M+), verify all 6 Custody accounts and SPL Token vaults (SOL, ETH, WBTC, USDC, USDT, JupUSD), and confirm Jupiter Perps and Drift Protocol V2 `executable: true` status—automatically tripping a fail-closed `BLOCK` pre-trade gate on L1 degradation.
2. Pre-Trade Leverage & Liquidation Squeeze Risk: Our `perps_pretrade_risk_guard` (`GET/POST /api/pretrade-risk`) and `perps_funding_radar` tools decompose Solana perp risk into 4 transparent factors (0-100): Funding Crowding (0-45), Basis Dislocation (0-30), Liquidity/OI Fragility (0-15), and Turnover Overhang (0-10). They return side-aware (LONG/SHORT) SAFE/CAUTION/BLOCK verdicts, a deterministic recommended max leverage ceiling (1x-10x), net liquidation safety margin (initial margin minus tiered MMR, Mark-Oracle basis drag, and 7-day adverse funding carry), 24h move safety multiples, prediction-market event-risk cross-checks, and safer Solana perp alternatives.
3. Cross-Market Perp vs. Prediction Divergence: `cross_market_divergence` pairs SOL, BTC, or ETH Solana perp funding/basis positioning against real Polymarket CLOB & Kalshi implied probabilities to surface regimes such as `PERPS_EUPHORIC_VS_PREDICTION_SKEPTICAL` and `PERPS_PANIC_SHORT_VS_PREDICTION_RESILIENT`.
4. Prediction "Paper Liquidity" & Resolution Lag Traps: `prediction_depth_audit` walks real CLOB orderbooks across $100 / $1,000 / $5,000 VWAP slippage tiers, calculates closed-form max safe exit clips (<=150 bps), exposes Paper-vs-Real liquidity illusions, and flags post-expiry / >=0.95 convergence resolution lag. `market_compare_matrix` ranks 2-5 venues side by side with an automatic `NO SAFE PICK` guardrail.

ZERO-KEY COMPLIANCE & PROTOCOL HARDENING
- 100% read-only analytics: holds zero private keys, executes zero trades, provides no custody, and is not financial, investment, or wagering advice.
- Unsigned Solana Memo v2 SHA-256 Attestation: Every analytical response generates a canonical SHA-256 `decisionDigest` and an unsigned Solana Memo v2 instruction (`MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr`, `keys: []`) so any user or keeper wallet can anchor pre-trade audit proofs on-chain without trusting server keys.
- Native Solana USDC x402 v2 Settlement & MCP Discovery: All 6 paid tools ($0.01-$0.02 Solana Mainnet USDC via x402 v2) offer free `?sample=true` deterministic previews, strict pre-facilitator schema/SSRF validation, OpenAPI 3.1, `/.well-known/x402`, `/llms.txt`, Official MCP Registry listing, and a zero-CDN Dark Interactive Judge Terminal (`GET /`). Backed by 52/52 automated unit and HTTP/MCP integration tests.
```

### Live URL
```text
https://solana-perps-pred-sentinel.yan8925298.workers.dev
```

### GitHub URL
```text
https://github.com/xgbtxy/solana-perps-pred-sentinel
```

### MCP Registry URL
```text
https://registry.modelcontextprotocol.io/v0.1/servers?search=solana-perps-pred-sentinel
```

### Demo Video URL
```text
https://github.com/xgbtxy/solana-perps-pred-sentinel/releases/download/v0.2.0/solana-perps-pred-sentinel-demo-v0.2.0.mp4
```

### Tech Stack
```text
TypeScript, Cloudflare Workers, Solana Mainnet-Beta JSON-RPC (Direct Anchor/SPL Binary Decoder), Model Context Protocol (MCP Streamable HTTP / @modelcontextprotocol/sdk), x402 v2 (Solana Mainnet USDC), Zod, Vitest, OpenAPI 3.1, Zero-CDN Dark HTML/SVG Terminal
```

### Solana Integration
```text
1. Direct Solana Mainnet-Beta L1 Anchor & SPL Binary Decoding: Calls `getSlot`, `getEpochInfo`, and `getMultipleAccounts` (with 4-RPC public failover, soft cooldown, 2-round parallel batched reads, and 45s healthy edge cache) to byte-decode Jupiter JLP Pool (`5BUwFW4nRbftYTDMbgxykoFWqWHPzahFSNAaaaJtVKsq`) `u128` AUM and all 6 Custody accounts + SPL Token vault `u64` balances, while verifying `executable: true` and PDA ownership for Jupiter Perps (`PERPHjGBqRHArX4DySjwM6UJHiR3sWAatqfdBS2qQJu`) and Drift Protocol V2 (`dRiftyHA39MWEi3m9aunc5MzRF1JYuBsbn6VPcn33UH`, State PDA `5zpq7DvB6UdFFvpmBPspGPNfUGoBRRCE2HHg5u3gxcsN`).
2. Native Solana Mainnet USDC x402 v2 Micropayments: All 6 paid analytical tools settle per call ($0.01-$0.02) in Solana Mainnet USDC (`EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v` on CAIP-2 `solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp`) with HTTP 402 `PAYMENT-REQUIRED` headers and fail-closed verification/settlement.
3. Read-Only Analytics + Unsigned Solana Memo v2 SHA-256 Attestation (Zero Private Keys): Every risk report computes a deterministic canonical JSON SHA-256 `decisionDigest` and outputs an unsigned Solana Memo v2 instruction (`MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr`, `keys: []`, UTF-8 + Base64 data) for optional client-side on-chain audit anchoring with zero server-side key custody.
```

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
   - Accordingly, **we target the `$50,000` Solana Foundation Main Track exclusively**, focusing 100% on deep, production-grade execution across **Solana Mainnet-Beta L1 On-Chain Perps Telemetry + Pre-Trade Leverage/Liquidation Risk Guard + Prediction Markets**.
3. **Eligibility & Smart Contract Compliance**:
   - Open globally to individuals and teams (one submission per team, requiring at least one GitHub, live demo, or video link; no geographic exclusion on the official rules page).
   - Deploying a custom on-chain Rust/Anchor program is **not required** for the Trading Terminals/Agents and Data/Analytics/Risk Infrastructure verticals. Our **direct Solana Mainnet-Beta L1 Anchor binary account decoder + read-only risk guard + native Solana Mainnet USDC (`EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v`) x402 v2 micropayments + unsigned Solana Memo v2 (`MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr`) SHA-256 attestations** is 100% compliant and non-custodial.

---

## Alignment with the 4 Official Judging Criteria

### 1. Real User & Problem: Bridging Off-Chain Blindness & Cross-Market Microstructure Traps
Traders and autonomous AI agents operating across **Solana perpetual futures** and **prediction markets** systematically lose capital to four hidden traps:
1. **Unverified Solana L1 Pool & Program State:** Agents blindly consume off-chain REST tickers without checking whether on-chain **Jupiter JLP Pool** reserves, SPL custody vaults, or **Jupiter Perps / Drift V2** programs are healthy and live at the current Solana slot.
2. **Pre-Trade Leverage, Liquidation Margin & Directional Carry Traps (`LONG` vs `SHORT`):** Entering `LONG` at `5x` on a `+60%` APR perp with `+43 bps` Mark-Oracle premium carries acute long-squeeze and funding drag risk (`BLOCK`, recommended max `1x`), whereas `SHORT` on deep open interest collects carry (`SAFE`) — unless `OI < $250k`, where tiered `10%` MMR and thin liquidity keep *both* sides `BLOCK`.
3. **Unhedged Perp <-> Prediction Event Divergence:** Leveraged perp traders bid `SOL-PERP` into `+60%` APR while Polymarket prices `<30%` upside odds (`PERPS_EUPHORIC_VS_PREDICTION_SKEPTICAL` — or the inverse short-squeeze setup `PERPS_PANIC_SHORT_VS_PREDICTION_RESILIENT`).
4. **Prediction "Paper Liquidity" & Convergence Resolution Lag (`>=0.95` / `<=0.05`):** Headline liquidity figures mask thin CLOBs where `$1,000–$5,000` exits slip severely, while `98¢` contracts near or past `endDate` suffer UMA/oracle dispute lockup drag.

### 2. Why It Belongs on Solana
1. **Direct Solana Mainnet-Beta L1 Binary Decoding:** Queries `getSlot`, `getEpochInfo`, and `getMultipleAccounts` directly on Solana Mainnet-Beta RPC (with 4-RPC public failover, soft cooldown, 2-round batched reads & 45s healthy edge cache) to byte-decode **Jupiter JLP Pool** (`5BUwFW4nRbftYTDMbgxykoFWqWHPzahFSNAaaaJtVKsq`) `u128` `aumUsd` (`~$580M+`), all **6 Custody accounts** (`SOL`, `ETH`, `WBTC`, `USDC`, `USDT`, `JupUSD`) + **SPL Token Vault** `u64` balances, and verify **Jupiter Perps** (`PERPHjGBqRHArX4DySjwM6UJHiR3sWAatqfdBS2qQJu`) & **Drift Protocol V2** (`dRiftyHA39MWEi3m9aunc5MzRF1JYuBsbn6VPcn33UH`) `executable: true` + Drift State PDA ownership.
2. **Sub-Cent Agentic Settlement in Solana USDC (`x402 v2`):** Every analytical call (`$0.01–$0.02`) settles directly in **Solana Mainnet USDC** (`EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v` on `solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp`).
3. **Unsigned Solana Memo v2 On-Chain Audit Trail:** Every report computes a canonical **SHA-256 `decisionDigest`** and returns an unsigned **Solana Memo v2 instruction** (`MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr`, `keys: []`) so any Solana wallet or keeper bot can anchor its pre-trade risk check on-chain with zero server-held keys.

### 3. Working End-to-End Product & 6 Standardized Paid Tools (+ Free Discovery)
Available simultaneously via **Zero-CDN Dark Interactive Judge Terminal (`GET /`)**, **REST (`GET/POST /api/*`)**, and **Streamable HTTP MCP (`POST /mcp`)**:
- **`perps_pretrade_risk_guard` (`GET/POST /api/pretrade-risk`, `$0.01` Solana USDC / `?sample=true` `$0`):** Dedicated Pre-Trade Risk Guard returning 0-100 risk score, `LOW/MEDIUM/HIGH/CRITICAL` level, `SAFE/CAUTION/BLOCK` verdict, recommended max leverage ceiling (`1x-10x`), net liquidation safety margin (initial margin minus tiered MMR, basis drag, and 7-day adverse funding carry), safety multiple vs. 24h move, live Solana L1 on-chain gate check, prediction-market event-risk cross-check, and safer peer Solana perp alternatives.
- **`solana_onchain_perps_health` (`POST /api/solana-onchain-perps-health`, `$0.01` Solana USDC / `?sample=true` `$0`):** Direct Solana Mainnet-Beta L1 RPC slot/epoch check + Anchor binary decode of Jupiter JLP Pool AUM, 6 Custodies & SPL Vaults, Jupiter/Drift `executable: true` check, and fail-closed `SAFE / CAUTION / BLOCK` pre-trade gate.
- **`perps_funding_radar` (`POST /api/perps-funding-radar`, `$0.01` Solana USDC / `?sample=true` `$0`):** Ranks Solana perpetuals across Drift Protocol & Jupiter Perps with optional `side?: "LONG" | "SHORT"`, 4-factor risk decomposition (`Funding Crowding + Basis Dislocation + Liquidity/OI Fragility + Turnover Overhang`), and `SAFE / CAUTION / BLOCK` verdicts.
- **`prediction_depth_audit` (`POST /api/prediction-depth-audit`, `$0.01` Solana USDC / `?sample=true` `$0`):** Walks real Polymarket CLOB & Kalshi orderbooks (normalizing inverted wire sorting), computing exact `$100 / $1,000 / $5,000` VWAP slippage, closed-form `maxSafeExitClipUsd` (`<= 150 bps`), Paper-vs-Real ratio, and Resolution Lag status.
- **`cross_market_divergence` (`POST /api/cross-market-divergence`, `$0.02` Solana USDC / `?sample=true` `$0`):** Flagship synthesis pairing `SOL`, `BTC`, or `ETH` perpetual positioning against Polymarket/Kalshi implied conviction with side-aware `preTradeVerdict`, observation scenarios, and Memo v2 attestation.
- **`market_compare_matrix` (`POST /api/market-compare-matrix`, `$0.02` Solana USDC / `?sample=true` `$0`):** Ranks `2–5` perpetuals and/or prediction markets side by side with an automatic **`NO SAFE PICK` guardrail** whenever all candidates are `HIGH` or `CRITICAL` risk.

### 4. Execution Quality & Protocol Hardening
- **Fail-Closed L1 RPC & x402 v2 Security:** Fail-closed `preTradeGate: "BLOCK"` on L1 RPC outage or non-executable program state; `402-before-validation` on unpaid calls; strict `additionalProperties: false` & SSRF validation **before** facilitator `/verify` on paid calls; paid JSON-RPC batches rejected (`400 -32600`, zero settlement); id-less MCP notifications return `202` with zero settlement.
- **Glama A-Grade & Open Discovery:** Imperative tool descriptions, zero parenthetical fragments, read-only MCP `annotations`, OpenAPI `3.1.0` with `x-payment-info`, `/.well-known/x402`, `/llms.txt`, Official MCP Registry `server.json` (`v0.2.0`), and `52/52` passing automated tests.

---

## Reproducible Local Verification

```bash
npm install
npm run typecheck
npm test
npm run dev
```
