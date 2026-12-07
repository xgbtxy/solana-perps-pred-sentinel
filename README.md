# Solana Perps & Prediction Sentinel (`v0.1.0`)

[![MCP Registry](https://img.shields.io/badge/MCP-Streamable_HTTP-14f195)](https://glama.ai/mcp/connectors/io.github.xgbtxy/solana-perps-pred-sentinel)
[![x402 v2](https://img.shields.io/badge/x402_v2-Solana_USDC-9945ff)](https://x402.org)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)

Autonomous, **100% read-only Solana perpetuals funding/basis arbitrage radar & prediction market orderbook depth/divergence sentinel** built on **Cloudflare Workers**, settled per call in **Solana Mainnet USDC (`EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v`)** via **x402 v2**, and exposed over **Streamable HTTP MCP (`/mcp`)**, **REST (`/api/*`)**, and a **Zero-CDN Dark Interactive Judge Terminal (`GET /`)**.

> **Zero-Key Non-Custodial Architecture:** Holds **zero private keys**, executes **zero trades**, and provides **no custody**. Every analytical output includes a deterministic **SHA-256 `decisionDigest`** and an **unsigned Solana Memo v2 (`MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr`, `keys: []`)** instruction ready for any trader or keeper wallet to anchor on-chain. Not financial, investment, or event-wagering advice.

## Live Terminal Screenshots & Demo Video
- **Interactive Demo Video (35s MP4):** [solana-perps-pred-sentinel-demo.mp4](https://github.com/xgbtxy/solana-perps-pred-sentinel/releases/download/v0.1.0/solana-perps-pred-sentinel-demo.mp4)

![Solana Perps & Prediction Divergence Terminal](./docs/screenshots/divergence-gauge.png)
![Live Solana Perps Funding & Basis Radar](./docs/screenshots/perps-radar-live.png)

---

## Why Fusion of Perpetuals + Prediction Markets Matters

| Failure Mode | Naive Agent Behavior | `solana-perps-pred-sentinel` Protection |
| :--- | :--- | :--- |
| **Perps vs. Event Odds Blindness** | Chases `+60%` `SOL-PERP` funding momentum while Polymarket prices `<30%` upside odds | `cross_market_divergence` computes `perps_vs_prediction_signal` (`PERPS_EUPHORIC_VS_PREDICTION_SKEPTICAL` / `PERPS_PANIC_SHORT_VS_PREDICTION_RESILIENT`) |
| **Paper Liquidity Illusion** | Trusts `$185k` headline prediction liquidity on a `$220` real CLOB | `prediction_depth_audit` walks real CLOB bids/asks across `$100 / $1,000 / $5,000` clips and flags `PAPER_LIQUIDITY_ILLUSION` |
| **Wire-Order Book Inversion** | Reads raw Polymarket `/book` element `[0]` (`0.001` bid / `0.999` ask) as top-of-book | Canonical normalizer sorts bids descending and asks ascending before computing mid-price, spread, and closed-form `maxSafeExitClipUsd` |
| **Settlement Lockup Drag** | Buys `0.982` outcome shares past `endDate` without checking oracle dispute status | Resolution Lag Radar flags `PAST_END_DATE_UNRESOLVED` and `CONVERGED_LAGGING_SETTLEMENT` (`>=0.95` or `<=0.05`) |

---

## Tools & Pricing (x402 v2 Solana Mainnet USDC)

Network: `solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp` · Asset: `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v` (USDC, 6 decimals)

| MCP Tool | REST Endpoint | Price (USDC) | Free Sample | Capability |
| :--- | :--- | :---: | :---: | :--- |
| `perps_funding_radar` | `POST /api/perps-funding-radar` | `$0.01` | `?sample=true` | Scans Solana perps (Drift Protocol, Jupiter Perps & linear benchmarks) for annualized funding APR, Mark-Oracle basis (bps), `OI/Vol` overhang & `0–100` squeeze risk |
| `prediction_depth_audit` | `POST /api/prediction-depth-audit` | `$0.01` | `?sample=true` | Audits Polymarket CLOB & Kalshi orderbooks for `$100/$1K/$5K` exit/entry VWAP slippage, `maxSafeExitClipUsd`, Paper-vs-Real ratio & Resolution Lag |
| `cross_market_divergence` | `POST /api/cross-market-divergence` | `$0.02` | `?sample=true` | **Flagship:** Pairs `SOL` / `BTC` / `ETH` perp funding & basis against matched prediction market implied probability + unsigned Solana Memo v2 attestation |
| `market_compare_matrix` | `POST /api/market-compare-matrix` | `$0.02` | `?sample=true` | Compares `2–5` perps or prediction markets side by side with `NO SAFE PICK` safety guardrail |
| `sample_tools` | `GET /api/catalog` | `$0.00` | Always free | Free MCP tool listing & live/fixture market overview (`?demo=1` supported) |

Discovery endpoints (all free):
- `GET /` — Content-negotiated **Dark Interactive Terminal** (`Accept: text/html`) or JSON service status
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
# Flagship Cross-Market Divergence (SOL Perps vs Polymarket Odds + Memo v2)
curl -sS -X POST "https://solana-perps-pred-sentinel.yan8925298.workers.dev/api/cross-market-divergence?sample=true" \
  -H "Content-Type: application/json" \
  -d '{"asset":"SOL"}' | jq .

# Prediction Orderbook Depth & Resolution Lag Audit
curl -sS -X POST "https://solana-perps-pred-sentinel.yan8925298.workers.dev/api/prediction-depth-audit?sample=true" \
  -H "Content-Type: application/json" \
  -d '{"market_query":"sol-etf-lag-trap"}' | jq .

# Inspect Live x402 v2 Solana-USDC HTTP 402 Challenge
curl -i -sS -X POST "https://solana-perps-pred-sentinel.yan8925298.workers.dev/api/perps-funding-radar" \
  -H "Content-Type: application/json" \
  -d '{}'
```

### 3. Local Development & Verification

```bash
npm install
npx tsc --noEmit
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
    "dataUtf8": "sol-perps-pred:v1:cross-div:SOL-sol-above-80-dec:PERPS_EUPHORIC_VS_PREDICTION_SKEPTICAL:<sha256>",
    "dataBase64": "...",
    "digestSha256": "<sha256>"
  }
}
```

---

## Connectors & Ecosystem Links

- **Glama MCP Connector:** [io.github.xgbtxy/solana-perps-pred-sentinel](https://glama.ai/mcp/connectors/io.github.xgbtxy/solana-perps-pred-sentinel)
- **Hackathon Submission Details:** [SUBMISSION.md](./SUBMISSION.md)
- **2.5-Minute Demo Walkthrough Script:** [DEMO_SCRIPT.md](./DEMO_SCRIPT.md)
- **License:** [MIT](./LICENSE)
