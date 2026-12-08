# Solana Perps & Prediction Sentinel (`v0.2.0`)

[![Glama MCP Score](https://glama.ai/mcp/servers/xgbtxy/solana-perps-pred-sentinel/badges/score.svg)](https://glama.ai/mcp/servers/xgbtxy/solana-perps-pred-sentinel)
[![MCP Registry](https://img.shields.io/badge/MCP_Registry-v0.2.0-14f195)](https://registry.modelcontextprotocol.io/v0.1/servers?search=solana-perps-pred-sentinel)
[![x402 v2](https://img.shields.io/badge/x402_v2-Solana_USDC-9945ff)](https://x402.org)
[![Solana Mainnet L1](https://img.shields.io/badge/Solana_L1-Anchor_JLP_%26_Drift-22d3ee)](https://solana.com)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)

Autonomous, **100% read-only Solana Mainnet-Beta L1 JLP/Drift on-chain verifier, pre-trade leverage & liquidation `SAFE / CAUTION / BLOCK` risk guard, perpetuals funding radar & prediction market orderbook depth/divergence sentinel** built on **Cloudflare Workers**, settled per call in **Solana Mainnet USDC (`EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v`)** via **x402 v2**, and exposed over **Streamable HTTP MCP (`/mcp`)**, **REST (`GET/POST /api/*`)**, and a **Zero-CDN Dark Interactive Judge Terminal (`GET /`)**.

> **Zero-Key Non-Custodial Architecture:** Holds **zero private keys**, executes **zero trades**, and provides **no custody**. Every analytical output includes a deterministic **SHA-256 `decisionDigest`** and an **unsigned Solana Memo v2 (`MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr`, `keys: []`)** instruction ready for any trader or keeper wallet to anchor on-chain. Not financial, investment, or event-wagering advice.

## Live Terminal Screenshots & Demo Video
- **Live Terminal:** [https://solana-perps-pred-sentinel.yan8925298.workers.dev](https://solana-perps-pred-sentinel.yan8925298.workers.dev)
- **Interactive Demo Video (40s 1440×900 MP4 · `v0.2.0`):** [solana-perps-pred-sentinel-demo-v0.2.0.mp4](https://github.com/xgbtxy/solana-perps-pred-sentinel/releases/download/v0.2.0/solana-perps-pred-sentinel-demo-v0.2.0.mp4)

![v0.2.0 Pre-Trade Risk Guard & Live Solana L1 JLP Anchor Banner](./docs/screenshots/pretrade-risk-guard-v02.png)
![v0.2.0 Live Solana Perps Funding & Basis Radar](./docs/screenshots/perps-radar-live.png)
![v0.2.0 Solana Perps & Prediction Divergence Terminal](./docs/screenshots/divergence-gauge.png)

---

## What's New in `v0.2.0`

1. **Dedicated Pre-Trade Leverage & Liquidation Risk Guard (`perps_pretrade_risk_guard` · `GET/POST /api/pretrade-risk`)**:
   - Synthesizes deterministic **0-100 4-factor risk scoring** (`Funding Crowding 0..45`, `Basis Dislocation 0..30`, `Liquidity Fragility 0..15`, `Turnover Overhang 0..10`) with **`LOW / MEDIUM / HIGH / CRITICAL`** risk levels and fail-closed **`SAFE / CAUTION / BLOCK`** verdicts.
   - Computes **recommended max leverage ceiling (`1x–10x`)**, **net liquidation safety margin** (initial margin minus tiered `5%/10%` MMR, Mark-Oracle basis drag, and 7-day adverse funding carry), estimated liquidation price, **safety multiple vs. 24h move**, daily/7-day USD carry drag, live **Solana L1 on-chain gate** check, **prediction-market event-risk cross-check**, and **safer peer Solana perp alternatives**.
2. **Direct Solana Mainnet-Beta L1 RPC & Anchor Binary Account Decoding (`solana_onchain_perps_health`)**:
   - Queries live Solana Mainnet-Beta `getSlot`, `getEpochInfo`, and `getMultipleAccounts` with **4-RPC public failover with soft cooldown, 2-round parallel batched reads (`<=10` accounts/call)**, and **45s healthy edge caching**.
   - Performs raw **Anchor binary byte decoding** of the **Jupiter JLP Pool** (`5BUwFW4nRbftYTDMbgxykoFWqWHPzahFSNAaaaJtVKsq`) `u128` `aumUsd` (`~$580M+`) and all **6 Custody accounts** (`SOL`, `ETH`, `WBTC`, `USDC`, `USDT`, `JupUSD`) alongside **SPL Token Vault** `u64` reserves and mint/pool cross-verification.
   - Verifies on-chain program liveness (`executable: true`) and state ownership for **Jupiter Perps** (`PERPHjGBqRHArX4DySjwM6UJHiR3sWAatqfdBS2qQJu`) and **Drift Protocol V2** (`dRiftyHA39MWEi3m9aunc5MzRF1JYuBsbn6VPcn33UH` + `5zpq7DvB6UdFFvpmBPspGPNfUGoBRRCE2HHg5u3gxcsN`), enforcing **Fail-Closed structured degradation (`preTradeGate: "BLOCK"`)** if all RPC endpoints fail or on-chain invariants trip.
3. **Side-Aware 4-Factor Pre-Trade Radar (`perps_funding_radar` & `cross_market_divergence`)**:
   - Accepts optional `side?: "LONG" | "SHORT"` across both radar and cross-market divergence while remaining **100% backward compatible** with `v0.1.0` callers.

---

## Why Fusion of Solana L1 On-Chain State + Perps + Prediction Markets Matters

| Failure Mode | Naive Agent Behavior | `solana-perps-pred-sentinel` Protection |
| :--- | :--- | :--- |
| **Over-Leveraged Squeeze & Liq Breach** | Opens `10x–20x` `LONG` into crowded `+60%` APR perps or thin `<$250k` OI contracts | `perps_pretrade_risk_guard` enforces max leverage caps (`1x–10x`), net liquidation margin, 24h move multiples & fail-closed `BLOCK` escalation |
| **Blind Off-Chain Trust** | Assumes off-chain perp REST feeds reflect healthy L1 liquidity without verifying Solana program or vault state | `solana_onchain_perps_health` binary-decodes Jupiter JLP Pool `u128` AUM, 6 Custodies + SPL Vaults & Drift/Jupiter `executable: true` on Solana Mainnet-Beta L1 |
| **Perps vs. Event Odds Blindness** | Chases `+60%` `SOL-PERP` funding momentum while Polymarket prices `<30%` upside odds | `cross_market_divergence` computes `perps_vs_prediction_signal` (`PERPS_EUPHORIC_VS_PREDICTION_SKEPTICAL` / `PERPS_PANIC_SHORT_VS_PREDICTION_RESILIENT`) |
| **Paper Liquidity Illusion** | Trusts `$185k` headline prediction liquidity on a `$220` real CLOB | `prediction_depth_audit` walks real CLOB bids/asks across `$100 / $1,000 / $5,000` clips and flags `PAPER_LIQUIDITY_ILLUSION` |
| **Settlement Lockup Drag** | Buys `0.982` outcome shares past `endDate` without checking oracle dispute status | Resolution Lag Radar flags `PAST_END_DATE_UNRESOLVED` and `CONVERGED_LAGGING_SETTLEMENT` (`>=0.95` or `<=0.05`) |

---

## 6 Standardized Paid Tools (+ Free Discovery) · x402 v2 Solana Mainnet USDC

Network: `solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp` · Asset: `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v` (USDC, 6 decimals)

| MCP Tool | REST Endpoint | Price (USDC) | Free Sample | Capability |
| :--- | :--- | :---: | :---: | :--- |
| `perps_pretrade_risk_guard` | `GET / POST /api/pretrade-risk` | `$0.01` | `?sample=true` | **Pre-Trade Risk Guard:** 0-100 4-factor risk score, `SAFE/CAUTION/BLOCK` verdict, recommended max leverage (`1x–10x`), net liquidation safety margin, carry drag, L1 gate, event-risk & safer alternatives |
| `solana_onchain_perps_health` | `POST /api/solana-onchain-perps-health` | `$0.01` | `?sample=true` | **L1 On-Chain Verifier:** Direct Solana Mainnet-Beta RPC `getSlot`/`getEpochInfo` + Anchor binary decode of Jupiter JLP Pool AUM, 6 Custodies + SPL Vaults, Jupiter/Drift `executable: true` & fail-closed gate |
| `perps_funding_radar` | `POST /api/perps-funding-radar` | `$0.01` | `?sample=true` | Scans Solana perps (Drift Protocol, Jupiter Perps & linear benchmarks) with optional `side` (`LONG`/`SHORT`), 4-factor risk breakdown & `SAFE / CAUTION / BLOCK` verdicts |
| `prediction_depth_audit` | `POST /api/prediction-depth-audit` | `$0.01` | `?sample=true` | Audits Polymarket CLOB & Kalshi orderbooks for `$100/$1K/$5K` exit/entry VWAP slippage, `maxSafeExitClipUsd`, Paper-vs-Real ratio & Resolution Lag |
| `cross_market_divergence` | `POST /api/cross-market-divergence` | `$0.02` | `?sample=true` | **Flagship:** Pairs `SOL` / `BTC` / `ETH` perp funding & basis against matched prediction market implied probability + side-aware `preTradeVerdict` + Memo v2 |
| `market_compare_matrix` | `POST /api/market-compare-matrix` | `$0.02` | `?sample=true` | Compares `2–5` perps or prediction markets side by side with `NO SAFE PICK` safety guardrail |
| `sample_tools` | `GET /api/catalog` | `$0.00` | Always free | Free MCP tool listing & live/fixture Solana L1 + Perps + Prediction catalog (`?demo=1` supported) |

Discovery endpoints (all free):
- `GET /` — Content-negotiated **Dark Interactive Terminal** (`Accept: text/html`) with live Solana L1 JLP AUM banner & 5 analytical tabs, or JSON service status
- `GET /.well-known/x402` — Dynamic x402 v2 discovery manifest (`resources`, `endpoints`, `tools`)
- `GET /openapi.json` — Strict OpenAPI 3.1 specification with `x-payment-info`
- `GET /llms.txt` — Plain-text discovery guide for autonomous LLM agents
- `GET /health` — Health, read-only status & Solana USDC pricing JSON

---

## Quickstart

### 1. Connect via MCP (Claude Code / Claude Desktop / Cursor)

```json
{
  "mcpServers": {
    "solana-perps-pred-sentinel": {
      "type": "http",
      "url": "https://solana-perps-pred-sentinel.yan8925298.workers.dev/mcp"
    }
  }
}
```

### 2. Free Deterministic Sample Calls (`$0`, Zero API Keys)

```bash
# Pre-Trade Risk Guard (GET or POST): Leverage Cap & Liquidation Safety Margin
curl -sS "https://solana-perps-pred-sentinel.yan8925298.workers.dev/api/pretrade-risk?symbol=SOL-PERP&side=LONG&leverage=5&sample=true" | jq .

# Solana Mainnet-Beta L1 JLP Pool & Custody Anchor Binary Decode + Program Health
curl -sS -X POST "https://solana-perps-pred-sentinel.yan8925298.workers.dev/api/solana-onchain-perps-health?sample=true" \
  -H "Content-Type: application/json" \
  -d '{"include_custodies":true}' | jq .

# Flagship Cross-Market Divergence (SOL Perps vs Polymarket Odds + Memo v2)
curl -sS -X POST "https://solana-perps-pred-sentinel.yan8925298.workers.dev/api/cross-market-divergence?sample=true" \
  -H "Content-Type: application/json" \
  -d '{"asset":"SOL","side":"LONG"}' | jq .

# Inspect Live x402 v2 Solana-USDC HTTP 402 Challenge
curl -i -sS "https://solana-perps-pred-sentinel.yan8925298.workers.dev/api/pretrade-risk?symbol=SOL-PERP&side=LONG&leverage=5"
```

### 3. Local Development & Verification (`52/52` Tests)

```bash
npm install
npm run typecheck
npm test
npm run dev
```

---

## Unsigned Solana Memo v2 Attestation Format

Every analytical tool returns a deterministic `attestation` object with `keys: []` (no server private keys):

```json
{
  "schema": "solana-perps-pred-memo-v1",
  "decisionDigest": "64-char-sha256-hex",
  "instruction": {
    "programId": "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr",
    "keys": [],
    "dataUtf8": "sol-perps-pred:v1:pretrade-guard:SOL-PERP:LONG_BLOCK_1X:<sha256>",
    "dataBase64": "...",
    "digestSha256": "<sha256>"
  }
}
```

---

## Connectors & Ecosystem Links

- **Official MCP Registry:** [io.github.xgbtxy/solana-perps-pred-sentinel](https://registry.modelcontextprotocol.io/v0.1/servers?search=solana-perps-pred-sentinel)
- **Glama MCP Server:** [xgbtxy/solana-perps-pred-sentinel](https://glama.ai/mcp/servers/xgbtxy/solana-perps-pred-sentinel)
- **Glama MCP Connector:** [io.github.xgbtxy/solana-perps-pred-sentinel](https://glama.ai/mcp/connectors/io.github.xgbtxy/solana-perps-pred-sentinel)
- **Hackathon Submission Details:** [SUBMISSION.md](./SUBMISSION.md)
- **2.5-Minute Demo Walkthrough Script:** [DEMO_SCRIPT.md](./DEMO_SCRIPT.md)
- **License:** [MIT](./LICENSE)
