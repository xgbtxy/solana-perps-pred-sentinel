// Zero-CDN dark-theme Interactive Judge Terminal for solana-perps-pred-sentinel.
// Features 1-click view switching across Perps Funding Radar, Prediction Depth Audit,
// and Cross-Market Divergence + inline SVG charts + 1-click Copy Solana Memo v2 + zero XSS.

import {
  MEMO_PROGRAM_ID,
  READ_ONLY_DISCLAIMER,
  SOLANA_MAINNET,
  SOLANA_USDC_MINT,
} from "./core/types.js";
import {
  PRICES,
  SERVICE_NAME,
  SERVICE_VERSION,
  TOOL_DESCRIPTIONS,
  type PaidTool,
} from "./tools.js";
import { isFreeDryRun, resolvePayTo, type X402Env } from "./x402.js";

const TOOL_API_PATHS: Record<PaidTool, string> = {
  perps_funding_radar: "/api/perps-funding-radar",
  prediction_depth_audit: "/api/prediction-depth-audit",
  cross_market_divergence: "/api/cross-market-divergence",
  market_compare_matrix: "/api/market-compare-matrix",
};

/**
 * RFC-compliant Accept header negotiation for GET /:
 * Returns true ONLY when client explicitly requests text/html (q > 0)
 * and does not prioritize application/json above text/html.
 */
export function prefersHtml(request: Request): boolean {
  if (request.method !== "GET") return false;
  const accept = request.headers.get("accept");
  if (!accept || !/text\/html/i.test(accept)) return false;

  let htmlQ = -1;
  let htmlIdx = Number.POSITIVE_INFINITY;
  let jsonQ = -1;
  let jsonIdx = Number.POSITIVE_INFINITY;

  const parts = accept.split(",");
  for (let i = 0; i < parts.length; i++) {
    const raw = parts[i].trim();
    if (!raw) continue;
    const [rawType, ...params] = raw.split(";");
    const mime = rawType.trim().toLowerCase();
    let q = 1;
    for (const p of params) {
      const m = p.trim().match(/^q\s*=\s*([0-9.]+)$/i);
      if (m) {
        const parsed = Number.parseFloat(m[1]);
        if (Number.isFinite(parsed)) q = Math.max(0, Math.min(1, parsed));
      }
    }
    if (mime === "text/html") {
      if (q > htmlQ) {
        htmlQ = q;
        htmlIdx = i;
      }
    } else if (mime === "application/json") {
      if (q > jsonQ) {
        jsonQ = q;
        jsonIdx = i;
      }
    }
  }

  if (htmlQ <= 0) return false;
  if (jsonQ > htmlQ) return false;
  if (jsonQ === htmlQ && jsonIdx < htmlIdx) return false;
  return true;
}

export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function renderTerminalHtml(origin: string, env: X402Env): string {
  const safeOrigin = origin.replace(/\/$/, "");
  const network = env.NETWORK || SOLANA_MAINNET;
  const payTo = resolvePayTo(env);
  const dryRun = isFreeDryRun(env);

  const claudeConfig = JSON.stringify(
    {
      mcpServers: {
        [SERVICE_NAME]: {
          type: "http",
          url: `${safeOrigin}/mcp`,
        },
      },
    },
    null,
    2,
  );

  const cursorConfig = JSON.stringify(
    {
      mcpServers: {
        [SERVICE_NAME]: {
          url: `${safeOrigin}/mcp`,
        },
      },
    },
    null,
    2,
  );

  const toolCards = (Object.keys(PRICES) as PaidTool[])
    .map(
      (name) => `
      <div class="tool-card">
        <div class="tool-top">
          <strong>${escapeHtml(name)}</strong>
          <span class="badge-price">$${escapeHtml(PRICES[name])} USDC</span>
        </div>
        <div class="tool-route">POST ${escapeHtml(TOOL_API_PATHS[name])}</div>
        <p class="tool-desc">${escapeHtml(TOOL_DESCRIPTIONS[name])}</p>
      </div>`,
    )
    .join("");

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Solana Perps &amp; Prediction Sentinel Terminal · v${escapeHtml(SERVICE_VERSION)}</title>
<style>
  :root {
    --bg: #060911;
    --panel: #0d1422;
    --panel-2: #121c30;
    --border: #1e2e4a;
    --text: #e6eef8;
    --muted: #8ea4c2;
    --sol-green: #14f195;
    --sol-purple: #9945ff;
    --accent: #22d3ee;
    --ok: #22c55e;
    --warn: #f59e0b;
    --bad: #ef4444;
    --mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    --sans: system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
  }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--bg); color: var(--text); font-family: var(--sans); line-height: 1.45; }
  a { color: #5eead4; text-decoration: none; }
  a:hover { text-decoration: underline; }
  .wrap { max-width: 1220px; margin: 0 auto; padding: 20px 16px 48px; }
  .hero { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: flex-start; gap: 16px; border-bottom: 1px solid var(--border); padding-bottom: 16px; margin-bottom: 16px; }
  .brand { display: flex; align-items: center; gap: 12px; }
  .logo { width: 44px; height: 44px; border-radius: 11px; background: linear-gradient(135deg, var(--sol-purple), var(--sol-green)); display: grid; place-items: center; font-family: var(--mono); font-weight: 900; color: #050811; font-size: 14px; }
  h1 { margin: 0; font-size: 21px; letter-spacing: -0.02em; }
  .sub { margin: 3px 0 0; color: var(--muted); font-size: 13px; }
  .meta-pills { display: flex; flex-wrap: wrap; gap: 8px; }
  .pill { font-family: var(--mono); font-size: 11px; padding: 4px 9px; border-radius: 999px; background: var(--panel); border: 1px solid var(--border); color: #a7f3d0; }
  .disclaimer { background: rgba(153, 69, 255, 0.1); border: 1px solid rgba(20, 241, 149, 0.32); border-radius: 10px; padding: 10px 14px; font-size: 12px; color: #d8e6ff; margin-bottom: 16px; }
  .tabs { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 14px; }
  .tab-btn { cursor: pointer; border-radius: 9px; border: 1px solid var(--border); background: var(--panel); color: var(--text); padding: 9px 14px; font-size: 12.5px; font-weight: 700; letter-spacing: 0.01em; }
  .tab-btn.active { background: linear-gradient(135deg, rgba(153,69,255,0.34), rgba(20,241,149,0.22)); border-color: var(--sol-green); color: #fff; }
  .toolbar { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; background: var(--panel); border: 1px solid var(--border); border-radius: 12px; padding: 11px 12px; margin-bottom: 16px; }
  input[type="text"] { background: #070d18; border: 1px solid var(--border); color: var(--text); border-radius: 8px; padding: 8px 11px; font-family: var(--mono); font-size: 12.5px; width: 230px; }
  button { cursor: pointer; border-radius: 8px; border: 1px solid var(--border); background: var(--panel-2); color: var(--text); padding: 7px 11px; font-size: 12px; font-weight: 600; transition: border-color 0.15s, background 0.15s; }
  button:hover { border-color: var(--sol-green); background: #182742; }
  button.primary { background: linear-gradient(135deg, #7c3aed, #059669); border-color: var(--sol-green); color: #fff; }
  button.chip { font-family: var(--mono); padding: 6px 10px; font-size: 11.5px; }
  button.chip.active { border-color: var(--sol-green); background: rgba(20, 241, 149, 0.16); color: #fff; }
  button.chip.trap { border-color: rgba(239, 68, 68, 0.55); color: #fca5a5; }
  .grid { display: grid; grid-template-columns: 1.42fr 1fr; gap: 16px; }
  @media (max-width: 940px) { .grid { grid-template-columns: 1fr; } }
  .panel { background: var(--panel); border: 1px solid var(--border); border-radius: 12px; padding: 14px; margin-bottom: 16px; }
  .panel h2 { margin: 0 0 10px; font-size: 13.5px; text-transform: uppercase; letter-spacing: 0.06em; color: #99f6e4; display: flex; justify-content: space-between; align-items: center; gap: 8px; }
  .kpis { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; margin-bottom: 12px; }
  @media (max-width: 620px) { .kpis { grid-template-columns: repeat(2, 1fr); } }
  .kpi { background: #080f1c; border: 1px solid var(--border); border-radius: 8px; padding: 9px 10px; }
  .kpi .lbl { font-size: 11px; color: var(--muted); }
  .kpi .val { font-family: var(--mono); font-size: 14px; font-weight: 700; margin-top: 2px; }
  .risk-LOW { color: var(--ok); }
  .risk-MEDIUM { color: var(--warn); }
  .risk-HIGH { color: #fb923c; }
  .risk-CRITICAL { color: var(--bad); }
  .tags { display: flex; flex-wrap: wrap; gap: 6px; margin: 8px 0; }
  .tag { font-family: var(--mono); font-size: 11px; padding: 2px 8px; border-radius: 6px; background: rgba(245, 158, 11, 0.14); border: 1px solid rgba(245, 158, 11, 0.4); color: #fcd34d; }
  .tag.ok { background: rgba(34, 197, 94, 0.14); border-color: rgba(34, 197, 94, 0.4); color: #86efac; }
  .tag.sig { background: rgba(153, 69, 255, 0.2); border-color: rgba(20, 241, 149, 0.5); color: #e9d5ff; }
  table { width: 100%; border-collapse: collapse; font-size: 11.5px; }
  th, td { text-align: left; padding: 7px 6px; border-bottom: 1px solid var(--border); font-family: var(--mono); }
  th { color: var(--muted); font-weight: 600; font-size: 11px; }
  pre { background: #060a13; border: 1px solid var(--border); border-radius: 8px; padding: 10px; overflow-x: auto; font-family: var(--mono); font-size: 11.5px; color: #c7e0ff; margin: 8px 0 0; max-height: 280px; }
  .tools-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin-bottom: 16px; }
  @media (max-width: 980px) { .tools-grid { grid-template-columns: repeat(2, 1fr); } }
  @media (max-width: 560px) { .tools-grid { grid-template-columns: 1fr; } }
  .tool-card { background: var(--panel); border: 1px solid var(--border); border-radius: 10px; padding: 12px; }
  .tool-top { display: flex; justify-content: space-between; align-items: center; font-family: var(--mono); font-size: 12.5px; gap: 6px; }
  .badge-price { background: rgba(20, 241, 149, 0.14); border: 1px solid rgba(20, 241, 149, 0.45); color: #6ee7b7; padding: 2px 7px; border-radius: 999px; font-size: 11px; white-space: nowrap; }
  .tool-route { font-family: var(--mono); font-size: 11px; color: #c4b5fd; margin-top: 4px; }
  .tool-desc { font-size: 11.5px; color: var(--muted); margin: 6px 0 0; }
  .status { font-family: var(--mono); font-size: 11.5px; color: var(--muted); }
  .svg-box { background: #080f1c; border: 1px solid var(--border); border-radius: 8px; padding: 10px; margin: 10px 0; }
  .view-pane { display: none; }
  .view-pane.active { display: block; }
  .footer-links { display: flex; flex-wrap: wrap; gap: 14px; font-family: var(--mono); font-size: 12px; color: var(--muted); margin-top: 10px; }
</style>
</head>
<body>
<div class="wrap">
  <header class="hero">
    <div class="brand">
      <div class="logo">SPP</div>
      <div>
        <h1>Solana Perps &amp; Prediction Sentinel Terminal</h1>
        <p class="sub">Autonomous Solana perpetuals funding/basis arbitrage radar &amp; prediction market orderbook depth/divergence sentinel (x402 v2 Solana USDC + MCP)</p>
      </div>
    </div>
    <div class="meta-pills">
      <span class="pill">v${escapeHtml(SERVICE_VERSION)}</span>
      <span class="pill">${escapeHtml(network)}</span>
      <span class="pill">USDC ${escapeHtml(SOLANA_USDC_MINT.slice(0, 6))}...</span>
      <span class="pill">${dryRun ? "DRY_RUN: FREE" : "x402 PAYWALL: ACTIVE"}</span>
    </div>
  </header>

  <div class="disclaimer">
    <strong>Zero-Key Read-Only Notice:</strong> ${escapeHtml(READ_ONLY_DISCLAIMER)}
    &nbsp;|&nbsp; Solana USDC Recipient: <code>${escapeHtml(payTo)}</code>
    &nbsp;|&nbsp; Memo v2: <code>${escapeHtml(MEMO_PROGRAM_ID.slice(0, 10))}...</code>
  </div>

  <section class="tools-grid">${toolCards}</section>

  <nav class="tabs" role="tablist" aria-label="Sentinel analytical views">
    <button class="tab-btn active" data-tab="divergence" id="tabBtnDivergence">1. Cross-Market Divergence (Flagship)</button>
    <button class="tab-btn" data-tab="perps" id="tabBtnPerps">2. Perps Funding &amp; Basis Radar</button>
    <button class="tab-btn" data-tab="prediction" id="tabBtnPrediction">3. Prediction Orderbook Depth Audit</button>
  </nav>

  <div class="grid">
    <div>
      <!-- VIEW 1: CROSS-MARKET DIVERGENCE -->
      <section class="panel view-pane active" id="pane-divergence">
        <h2>
          <span>Perps vs Prediction Sentiment Divergence</span>
          <span id="divStatus" class="status">Ready</span>
        </h2>
        <div class="toolbar">
          <span class="status">Asset:</span>
          <button class="chip div-asset active" data-asset="SOL">SOL (Euphoric Perp vs Skeptical Odds)</button>
          <button class="chip div-asset" data-asset="BTC">BTC (Short Crowded vs Bullish Odds)</button>
          <button class="chip div-asset" data-asset="ETH">ETH (Equilibrium)</button>
          <button class="primary" id="btnCopyMemoMain">Copy Memo v2</button>
        </div>
        <div id="divKpiGrid" class="kpis"></div>
        <div id="divSignalBanner" class="tags"></div>
        <div id="divSvgBox" class="svg-box"></div>
        <div id="divScenarioWrap"></div>
        <p id="divDigestLine" class="status" style="margin-top:8px;"></p>
      </section>

      <!-- VIEW 2: PERPS FUNDING RADAR -->
      <section class="panel view-pane" id="pane-perps">
        <h2>
          <span>Solana Perpetuals Funding APR &amp; Basis Radar</span>
          <span id="perpsStatus" class="status">Ready</span>
        </h2>
        <div class="toolbar">
          <button class="chip perp-filter active" data-sym="">All Perps</button>
          <button class="chip perp-filter" data-sym="SOL">SOL-PERP</button>
          <button class="chip perp-filter" data-sym="BTC">BTC-PERP</button>
          <button class="chip perp-filter" data-sym="WIF">WIF-PERP</button>
          <button class="chip trap perp-filter" data-sym="TRAP">TRAP-PERP (squeeze)</button>
          <button id="btnLiveCatalog">Live Catalog Fetch</button>
        </div>
        <div id="perpsKpiGrid" class="kpis"></div>
        <div id="perpsSvgBox" class="svg-box"></div>
        <div id="perpsTableWrap"></div>
      </section>

      <!-- VIEW 3: PREDICTION DEPTH AUDIT -->
      <section class="panel view-pane" id="pane-prediction">
        <h2>
          <span>Prediction CLOB Depth, 3-Tier Slippage &amp; Resolution Lag</span>
          <span id="predStatus" class="status">Ready</span>
        </h2>
        <div class="toolbar">
          <input id="predInput" type="text" value="sol-above-80-dec" aria-label="Prediction market query" />
          <button class="primary" id="btnPredAudit">Audit Sample ($0)</button>
          <button class="chip pred-chip active" data-slug="sol-above-80-dec">SOL &gt;$80</button>
          <button class="chip pred-chip" data-slug="btc-reclaim-55k-q1">BTC $55k</button>
          <button class="chip pred-chip" data-slug="eth-etf-staking-2027">ETH Kalshi</button>
          <button class="chip trap pred-chip" data-slug="sol-etf-lag-trap">Lag Trap (&gt;=0.98)</button>
          <button class="chip trap pred-chip" data-slug="thin-meme-pred-trap">Paper Depth Trap</button>
        </div>
        <div id="predKpiGrid" class="kpis"></div>
        <div id="predFlags" class="tags"></div>
        <div id="predSvgBox" class="svg-box"></div>
        <div id="predLagWrap"></div>
      </section>

      <!-- COMPARE MATRIX PANEL -->
      <section class="panel">
        <h2>
          <span>Cross-Venue Compare Matrix &amp; NO SAFE PICK Guardrail</span>
          <span id="compareStatus" class="status">Ready</span>
        </h2>
        <div style="display:flex;flex-wrap:wrap;gap:8px;margin-bottom:10px;">
          <button class="primary" id="btnCompareMixed">Compare Mixed Basket ($0)</button>
          <button class="chip trap" id="btnCompareUnsafe">Test NO SAFE PICK Guard</button>
        </div>
        <div id="compareWrap"></div>
      </section>
    </div>

    <div>
      <section class="panel">
        <h2>
          <span>Unsigned Solana Memo v2 Decision Attestation</span>
          <span class="status">Zero Private Keys · keys: []</span>
        </h2>
        <div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:8px;">
          <button class="primary" id="btnCopyMemoSide">Copy Memo v2 JSON</button>
          <button id="btnCopyDigest">Copy SHA-256 Digest</button>
        </div>
        <pre id="memoOutput">Loading initial cross-market Solana Memo v2 attestation...</pre>
      </section>

      <section class="panel">
        <h2>
          <span>x402 v2 Solana-USDC Challenge &amp; MCP Config</span>
          <span class="status">Streamable HTTP /mcp</span>
        </h2>
        <div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:8px;">
          <button id="btnCopyClaude">Copy Claude MCP</button>
          <button id="btnCopyCursor">Copy Cursor MCP</button>
          <button id="btnInspect402">Inspect Live 402</button>
          <button id="btnCopyCurl">Copy 402 curl</button>
        </div>
        <pre id="configOutput">${escapeHtml(claudeConfig)}</pre>
      </section>
    </div>
  </div>

  <footer class="footer-links">
    <a href="/api/catalog">/api/catalog</a>
    <a href="/.well-known/x402">/.well-known/x402</a>
    <a href="/openapi.json">/openapi.json</a>
    <a href="/llms.txt">/llms.txt</a>
    <a href="/health">/health</a>
    <a href="https://glama.ai/mcp/connectors/io.github.xgbtxy/solana-perps-pred-sentinel" target="_blank" rel="noopener">Glama MCP Connector</a>
    <span>MCP: <code>POST ${escapeHtml(safeOrigin)}/mcp</code></span>
  </footer>
</div>

<script>
(function () {
  const ORIGIN = ${JSON.stringify(safeOrigin)};
  const CLAUDE_CFG = ${JSON.stringify(claudeConfig)};
  const CURSOR_CFG = ${JSON.stringify(cursorConfig)};
  const CURL_402 = "curl -i -sS -X POST \\"" + ORIGIN + "/api/cross-market-divergence\\" -H \\"Content-Type: application/json\\" -d '{\\"asset\\":\\"SOL\\"}'";

  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  const fmtUsd = (n) => "$" + Number(n || 0).toLocaleString("en-US", { maximumFractionDigits: 2 });

  let latestAttestation = null;

  function setMemoPanel(att) {
    if (!att) return;
    latestAttestation = att;
    $("memoOutput").textContent = JSON.stringify(att, null, 2);
  }

  function copyText(txt, targetPreId) {
    if (targetPreId && $(targetPreId)) $(targetPreId).textContent = txt;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(txt).catch(() => {});
    }
  }

  function switchTab(tabName) {
    document.querySelectorAll(".tab-btn").forEach((b) => {
      b.classList.toggle("active", b.getAttribute("data-tab") === tabName);
    });
    document.querySelectorAll(".view-pane").forEach((p) => {
      p.classList.toggle("active", p.id === "pane-" + tabName);
    });
  }

  function renderDivergenceSvg(div) {
    const pScore = Number(div.perpsSentimentScore || 0);
    const mScore = Number(div.predictionConvictionScore || 0);
    const center = 260;
    const scale = 1.65; // 100 pts => 165px

    const barRow = (label, score, y, posColor, negColor) => {
      const w = Math.max(3, Math.round(Math.abs(score) * scale));
      const x = score >= 0 ? center : center - w;
      const fill = score >= 0 ? posColor : negColor;
      const txt = (score >= 0 ? "+" : "") + score.toFixed(1);
      return (
        "<text x='8' y='" + (y + 15) + "' fill='#cbd5e1' font-size='11.5' font-family='monospace'>" + esc(label) + "</text>" +
        "<rect x='" + (center - 165) + "' y='" + y + "' width='330' height='22' rx='4' fill='#111c30'/>" +
        "<rect x='" + x + "' y='" + y + "' width='" + w + "' height='22' rx='4' fill='" + fill + "'/>" +
        "<text x='436' y='" + (y + 15) + "' fill='#e2e8f0' font-size='11.5' font-family='monospace'>" + txt + " / 100</text>"
      );
    };

    return (
      "<div class='status' style='margin-bottom:6px;'>Dual-Axis Sentiment Gauge (-100 Bearish .. 0 Neutral .. +100 Bullish) · Gap: <strong>" + (div.sentimentGap >= 0 ? "+" : "") + div.sentimentGap + " pts</strong></div>" +
      "<svg viewBox='0 0 540 104' width='100%' height='104' role='img' aria-label='Cross-market sentiment divergence bar chart'>" +
      barRow("Perps Leg", pScore, 16, "#14f195", "#f43f5e") +
      barRow("Pred Odds", mScore, 54, "#38bdf8", "#f59e0b") +
      "<line x1='" + center + "' y1='10' x2='" + center + "' y2='86' stroke='#94a3b8' stroke-dasharray='3 3' stroke-width='1.5'/>" +
      "</svg>"
    );
  }

  async function loadDivergence(asset) {
    document.querySelectorAll("button.div-asset").forEach((b) => {
      b.classList.toggle("active", b.getAttribute("data-asset") === asset);
    });
    $("divStatus").textContent = "Computing " + asset + " cross-market divergence...";
    try {
      const r = await fetch("/api/cross-market-divergence?sample=true", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ asset })
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || "HTTP " + r.status);
      $("divStatus").textContent = d.perpsLeg.symbol + " vs " + d.predictionLeg.venue + " · " + d.dataSource;
      $("divKpiGrid").innerHTML = [
        ["Perps Funding APR", (d.perpsLeg.annualizedFundingAprPct >= 0 ? "+" : "") + d.perpsLeg.annualizedFundingAprPct + "% (" + d.perpsLeg.markOracleBasisBps + " bps)"],
        ["Pred Bullish Prob", (d.predictionLeg.assetBullishImpliedProb * 100).toFixed(1) + "% (depth " + fmtUsd(d.predictionLeg.totalExecutableDepthUsd) + ")"],
        ["Divergence Index", d.divergence.divergenceIndex + "/100 (" + esc(d.divergence.confidence) + ")"]
      ].map((p) => "<div class='kpi'><div class='lbl'>" + p[0] + "</div><div class='val'>" + p[1] + "</div></div>").join("");

      $("divSignalBanner").innerHTML =
        "<span class='tag sig'>" + esc(d.divergence.perps_vs_prediction_signal) + "</span>" +
        "<span class='tag'>" + esc(d.perpsLeg.carryRegime) + "</span>" +
        "<span class='tag'>Max Safe Pred Exit: " + fmtUsd(d.predictionLeg.maxSafeExitClipUsd) + "</span>";

      $("divSvgBox").innerHTML = renderDivergenceSvg(d.divergence);
      const sc = d.divergence.observationScenario;
      $("divScenarioWrap").innerHTML =
        "<div style='font-size:12.5px;color:#dbeafe;background:#08101f;border:1px solid #1e2e4a;border-radius:8px;padding:10px;'>" +
        "<div><strong>Regime:</strong> " + esc(sc.regimeSummary) + "</div>" +
        "<div style='margin-top:5px;'><strong>Perps Note:</strong> " + esc(sc.perpObservation) + "</div>" +
        "<div style='margin-top:5px;'><strong>Prediction Note:</strong> " + esc(sc.predictionObservation) + "</div>" +
        "</div>";
      $("divDigestLine").textContent = "SHA-256 decisionDigest: " + d.decisionDigest;
      setMemoPanel(d.attestation);
    } catch (e) {
      $("divStatus").textContent = "Error: " + e.message;
    }
  }

  function renderPerpsSvg(items) {
    if (!items || !items.length) return "<div class='status'>No perpetual markets matched.</div>";
    const top = items.slice(0, 6);
    const maxApr = Math.max(40, ...top.map((x) => Math.abs(Number(x.annualizedFundingAprPct || 0))));
    const center = 245;
    const halfW = 145;
    const rows = top.map((it, idx) => {
      const apr = Number(it.annualizedFundingAprPct || 0);
      const w = Math.max(3, Math.min(halfW, Math.round((Math.abs(apr) / maxApr) * halfW)));
      const x = apr >= 0 ? center : center - w;
      const y = 14 + idx * 28;
      const color = it.squeezeRiskScore >= 75 ? "#ef4444" : apr >= 0 ? "#14f195" : "#a855f7";
      return (
        "<text x='6' y='" + (y + 14) + "' fill='#cbd5e1' font-size='11' font-family='monospace'>" + esc(it.symbol) + "</text>" +
        "<rect x='" + (center - halfW) + "' y='" + y + "' width='" + (halfW * 2) + "' height='18' rx='3' fill='#111c30'/>" +
        "<rect x='" + x + "' y='" + y + "' width='" + w + "' height='18' rx='3' fill='" + color + "'/>" +
        "<text x='400' y='" + (y + 14) + "' fill='#e2e8f0' font-size='11' font-family='monospace'>" + (apr >= 0 ? "+" : "") + apr.toFixed(1) + "% · " + it.markOracleBasisBps + " bps</text>"
      );
    }).join("");
    const h = 22 + top.length * 28;
    return (
      "<div class='status' style='margin-bottom:6px;'>Annualized Funding APR &amp; Mark-Oracle Basis (Green = +Longs Pay Shorts, Purple = -Shorts Pay Longs)</div>" +
      "<svg viewBox='0 0 540 " + h + "' width='100%' height='" + h + "' role='img' aria-label='Solana perpetuals funding APR bar chart'>" +
      rows +
      "<line x1='" + center + "' y1='8' x2='" + center + "' y2='" + (h - 6) + "' stroke='#94a3b8' stroke-dasharray='3 3' stroke-width='1.2'/>" +
      "</svg>"
    );
  }

  async function loadPerpsRadar(symbolFilter) {
    document.querySelectorAll("button.perp-filter").forEach((b) => {
      b.classList.toggle("active", b.getAttribute("data-sym") === symbolFilter);
    });
    $("perpsStatus").textContent = "Scanning Solana perps...";
    try {
      const body = symbolFilter ? { symbol: symbolFilter } : {};
      const r = await fetch("/api/perps-funding-radar?sample=true", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body)
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || "HTTP " + r.status);
      $("perpsStatus").textContent = d.summary.matchedCount + " markets · " + d.dataSource;
      $("perpsKpiGrid").innerHTML = [
        ["Top |Carry APR|", d.summary.topAbsCarryAprPct + "%"],
        ["Max |Basis|", d.summary.maxAbsBasisBps + " bps"],
        ["Crowding (L / S)", d.summary.longCrowdedCount + " Long / " + d.summary.shortCrowdedCount + " Short"]
      ].map((p) => "<div class='kpi'><div class='lbl'>" + p[0] + "</div><div class='val'>" + p[1] + "</div></div>").join("");

      $("perpsSvgBox").innerHTML = renderPerpsSvg(d.items);
      const rows = (d.items || []).map((m) => (
        "<tr><td>" + esc(m.symbol) + "</td><td>$" + Number(m.markPriceUsd).toLocaleString("en-US", { maximumFractionDigits: 4 }) + "</td><td>" + (m.annualizedFundingAprPct >= 0 ? "+" : "") + m.annualizedFundingAprPct + "%</td><td>" + m.markOracleBasisBps + " bps</td><td>" + fmtUsd(m.openInterestUsd) + "</td><td class='risk-" + esc(m.riskLevel) + "'>" + m.squeezeRiskScore + " (" + esc(m.riskLevel) + ")</td></tr>"
      )).join("");
      $("perpsTableWrap").innerHTML =
        "<table><thead><tr><th>Perp</th><th>Mark</th><th>Funding APR</th><th>Basis</th><th>Open Interest</th><th>Squeeze Risk</th></tr></thead><tbody>" + (rows || "<tr><td colspan='6'>No matches</td></tr>") + "</tbody></table>";
      setMemoPanel(d.attestation);
    } catch (e) {
      $("perpsStatus").textContent = "Error: " + e.message;
    }
  }

  function renderPredSlippageSvg(d) {
    const tiers = (d.slippage && d.slippage.exitYesBids) || [];
    if (!tiers.length) return "<div class='status'>No orderbook depth available.</div>";
    const maxBps = Math.max(300, ...tiers.map((t) => Number(t.slippageBps || 300)));
    const barW = 290;
    const rows = tiers.map((t, i) => {
      const bps = t.fillable && t.slippageBps != null ? Number(t.slippageBps) : maxBps;
      const w = Math.max(4, Math.min(barW, Math.round((bps / maxBps) * barW)));
      const y = 18 + i * 34;
      const color = !t.fillable ? "#ef4444" : bps <= 150 ? "#14f195" : bps <= 350 ? "#f59e0b" : "#ef4444";
      const labelTxt = t.fillable && t.slippageBps != null ? bps.toFixed(1) + " bps (VWAP " + t.vwapPrice + ")" : "UNFILLABLE (filled " + fmtUsd(t.filledUsd) + ")";
      return (
        "<text x='6' y='" + (y + 14) + "' fill='#cbd5e1' font-size='11.5' font-family='monospace'>$" + t.clipUsd.toLocaleString() + "</text>" +
        "<rect x='76' y='" + y + "' width='" + barW + "' height='19' rx='4' fill='#111c30'/>" +
        "<rect x='76' y='" + y + "' width='" + w + "' height='19' rx='4' fill='" + color + "'/>" +
        "<text x='" + (84 + barW) + "' y='" + (y + 14) + "' fill='#e2e8f0' font-size='11' font-family='monospace'>" + esc(labelTxt) + "</text>"
      );
    }).join("");
    const safeX = 76 + Math.min(barW, Math.round((150 / maxBps) * barW));
    return (
      "<div class='status' style='margin-bottom:6px;'>3-Tier Exit Slippage on Real CLOB Bids ($100 / $1,000 / $5,000 · Safe Cap &lt;= 150 bps: <strong>" + fmtUsd(d.liquidity.maxSafeExitClipUsd) + "</strong>)</div>" +
      "<svg viewBox='0 0 560 124' width='100%' height='124' role='img' aria-label='Prediction market 3-tier slippage bar chart'>" +
      rows +
      "<line x1='" + safeX + "' y1='10' x2='" + safeX + "' y2='114' stroke='#38bdf8' stroke-dasharray='4 3' stroke-width='1.5'/>" +
      "<text x='" + (safeX + 4) + "' y='12' fill='#38bdf8' font-size='10' font-family='monospace'>150 bps</text>" +
      "</svg>"
    );
  }

  async function loadPredictionAudit(slug) {
    $("predInput").value = slug;
    document.querySelectorAll("button.pred-chip").forEach((b) => {
      b.classList.toggle("active", b.getAttribute("data-slug") === slug);
    });
    $("predStatus").textContent = "Auditing " + slug + "...";
    try {
      const r = await fetch("/api/prediction-depth-audit?sample=true", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ market_query: slug })
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || "HTTP " + r.status);
      $("predStatus").textContent = d.market.venue + " · " + d.market.slug;
      const riskCls = "risk-" + d.risk.level;
      $("predKpiGrid").innerHTML = [
        ["Mid Prob / Spread", (d.pricing.midPrice * 100).toFixed(1) + "% / " + d.pricing.bidAskSpreadBps + " bps"],
        ["Real vs Paper Liq", fmtUsd(d.liquidity.totalExecutableDepthUsd) + " (" + d.liquidity.paperVsRealRatio + "x paper)"],
        ["Risk & Lag", "<span class='" + riskCls + "'>" + d.risk.score + "/100 (" + esc(d.risk.level) + ")</span>"]
      ].map((p) => "<div class='kpi'><div class='lbl'>" + p[0] + "</div><div class='val'>" + p[1] + "</div></div>").join("");

      const fl = d.risk.flags && d.risk.flags.length
        ? d.risk.flags.map((f) => "<span class='tag'>" + esc(f) + "</span>").join("")
        : "<span class='tag ok'>DEEP_ACTIVE_CLOB</span>";
      $("predFlags").innerHTML = fl + "<span class='tag sig'>" + esc(d.resolutionLag.lagStatus) + "</span>";
      $("predSvgBox").innerHTML = renderPredSlippageSvg(d);
      $("predLagWrap").innerHTML =
        "<div class='status'><strong>Question:</strong> " + esc(d.market.question) + "<br/><strong>Resolution Radar:</strong> " + esc(d.resolutionLag.advisory) + "</div>";
      setMemoPanel(d.attestation);
    } catch (e) {
      $("predStatus").textContent = "Error: " + e.message;
    }
  }

  async function runCompare(targets) {
    $("compareStatus").textContent = "Comparing " + targets.join(", ") + "...";
    try {
      const r = await fetch("/api/market-compare-matrix?sample=true", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ targets })
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || "HTTP " + r.status);
      $("compareStatus").textContent = d.noSafePick ? "NO SAFE PICK (Guard Triggered)" : "Recommended: " + d.recommendedPick.targetId;
      const rows = (d.ranked || []).map((e) => (
        "<tr><td>#" + e.rank + "</td><td>" + esc(e.targetId) + "</td><td>" + esc(e.kind) + "</td><td>" + fmtUsd(e.liquidityUsd) + "</td><td>" + (e.slippage1kBps == null ? "N/A (No Liquidity)" : e.slippage1kBps + " bps") + "</td><td class='risk-" + esc(e.riskLevel) + "'>" + e.riskScore + " (" + esc(e.riskLevel) + ")</td></tr>"
      )).join("");
      $("compareWrap").innerHTML =
        "<table><thead><tr><th>Rank</th><th>Target</th><th>Type</th><th>Verified Liq</th><th>$1k Slip</th><th>Risk</th></tr></thead><tbody>" + rows + "</tbody></table>" +
        "<p class='status' style='margin-top:8px;'>Highest Risk Warning: <strong>" + esc(d.highestRiskWarning.targetId) + "</strong> — " + esc(d.highestRiskWarning.summary) + "</p>";
      setMemoPanel(d.attestation);
    } catch (e) {
      $("compareStatus").textContent = "Error: " + e.message;
    }
  }

  async function loadLiveCatalog() {
    $("perpsStatus").textContent = "Fetching live Solana perps & prediction catalog...";
    try {
      const r = await fetch("/api/catalog");
      const j = await r.json();
      $("perpsStatus").textContent = "Live catalog: " + j.perpsCount + " perps (" + j.perpsSource + ") + " + j.predictionsCount + " pred (" + j.predictionsSource + ")";
      $("configOutput").textContent = JSON.stringify(j, null, 2);
    } catch (e) {
      $("perpsStatus").textContent = "Error: " + e.message;
    }
  }

  async function inspect402() {
    $("configOutput").textContent = "Requesting live HTTP 402 Solana-USDC challenge...";
    try {
      const r = await fetch("/api/cross-market-divergence", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ asset: "SOL" })
      });
      const hdr = r.headers.get("PAYMENT-REQUIRED");
      const body = await r.json();
      $("configOutput").textContent = JSON.stringify({ httpStatus: r.status, hasPaymentRequiredHeader: !!hdr, challenge: body }, null, 2);
    } catch (e) {
      $("configOutput").textContent = "Error: " + e.message;
    }
  }

  document.querySelectorAll(".tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.getAttribute("data-tab")));
  });
  document.querySelectorAll("button.div-asset").forEach((btn) => {
    btn.addEventListener("click", () => loadDivergence(btn.getAttribute("data-asset")));
  });
  document.querySelectorAll("button.perp-filter").forEach((btn) => {
    btn.addEventListener("click", () => loadPerpsRadar(btn.getAttribute("data-sym")));
  });
  document.querySelectorAll("button.pred-chip").forEach((btn) => {
    btn.addEventListener("click", () => loadPredictionAudit(btn.getAttribute("data-slug")));
  });

  $("btnPredAudit").addEventListener("click", () => loadPredictionAudit($("predInput").value.trim() || "sol-above-80-dec"));
  $("btnLiveCatalog").addEventListener("click", () => loadLiveCatalog());
  $("btnCompareMixed").addEventListener("click", () => runCompare(["SOL-PERP", "BTC-PERP", "sol-above-80-dec", "thin-meme-pred-trap"]));
  $("btnCompareUnsafe").addEventListener("click", () => runCompare(["TRAP-PERP", "thin-meme-pred-trap", "sol-etf-lag-trap"]));
  $("btnCopyMemoMain").addEventListener("click", () => {
    if (latestAttestation) copyText(JSON.stringify(latestAttestation.instruction, null, 2), "memoOutput");
  });
  $("btnCopyMemoSide").addEventListener("click", () => {
    if (latestAttestation) copyText(JSON.stringify(latestAttestation, null, 2), "memoOutput");
  });
  $("btnCopyDigest").addEventListener("click", () => {
    if (latestAttestation) copyText(latestAttestation.decisionDigest, "memoOutput");
  });
  $("btnCopyClaude").addEventListener("click", () => copyText(CLAUDE_CFG, "configOutput"));
  $("btnCopyCursor").addEventListener("click", () => copyText(CURSOR_CFG, "configOutput"));
  $("btnInspect402").addEventListener("click", () => inspect402());
  $("btnCopyCurl").addEventListener("click", () => copyText(CURL_402, "configOutput"));

  loadDivergence("SOL");
  loadPerpsRadar("");
  loadPredictionAudit("sol-above-80-dec");
  runCompare(["SOL-PERP", "BTC-PERP", "sol-above-80-dec", "thin-meme-pred-trap"]);
})();
</script>
</body>
</html>`;
}
