// Glama A-grade MCP tool definitions, strict pre-facilitator argument validation,
// and unified execution router for REST (/api/*) and Streamable HTTP MCP (/mcp).

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  auditPredictionDepth,
  buildMarketCompareMatrix,
  buildPerpsFundingRadar,
  buildPerpsPreTradeRiskGuard,
  computeCrossMarketDivergence,
  type ResolvedCompareCandidate,
} from "./core/analytics.js";
import {
  fetchSolanaOnchainHealth,
} from "./core/onchain.js";
import { fetchSolanaPerps, resolvePerpMarket, validateMarketQuery } from "./core/perps.js";
import {
  fetchPredictionCatalog,
  hydratePredictionOrderbook,
  matchPredictionMarket,
} from "./core/prediction.js";
import {
  SOLANA_MAINNET,
  SOLANA_USDC_MINT,
  type DataSourceMode,
  type PerpTradeSide,
} from "./core/types.js";

export const SERVICE_NAME = "solana-perps-pred-sentinel";
export const SERVICE_VERSION = "0.2.0";

export const PRICES = {
  perps_funding_radar: "0.01",
  perps_pretrade_risk_guard: "0.01",
  prediction_depth_audit: "0.01",
  cross_market_divergence: "0.02",
  market_compare_matrix: "0.02",
  solana_onchain_perps_health: "0.01",
} as const;

export type PaidTool = keyof typeof PRICES;

export const PAID_TOOL_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: true,
} as const;

// Glama A-grade TDQS descriptions: imperative opening verb, zero parentheses, explicit return & error semantics.
export const TOOL_DESCRIPTIONS: Record<PaidTool, string> = {
  perps_funding_radar:
    "Scan Solana perpetual markets across Drift Protocol and Jupiter Perps for annualized funding APR, Mark-Oracle basis in bps, open-interest-to-volume crowding, 4-factor pre-trade risk breakdown, and directional SAFE, CAUTION, or BLOCK verdicts. Returns JSON with summary counts, ranked perp items, topCarryOpportunities, SHA-256 decisionDigest, and unsigned Solana Memo v2 attestation. Returns an empty items array when no market matches the filter, or errors on out-of-range parameters.",
  perps_pretrade_risk_guard:
    "Audit pre-trade Solana perpetual leverage risk with annualized funding skew, 0-100 composite risk score, SAFE, CAUTION, or BLOCK verdict, recommended max leverage cap, net liquidation safety margin, Solana Mainnet-Beta L1 JLP and Drift on-chain gate, and prediction-market event-risk cross-checks. Returns JSON with market analytics, guard verdict, liquidationMargin, carryImpact, solanaL1Gate, eventRiskContext, safer peer alternatives, SHA-256 decisionDigest, and unsigned Solana Memo v2 attestation. Errors on invalid symbol, out-of-range leverage or notional_usd, or unmatched perpetual contract.",
  prediction_depth_audit:
    "Audit a Polymarket CLOB or Kalshi prediction market orderbook for real executable liquidity depth, bid-ask spread in bps, 100/1000/5000 USD exit and entry VWAP slippage tiers, paper-vs-real liquidity ratio, and near-convergence resolution lag risk. Returns JSON with pricing, liquidity, slippage tiers, resolutionLag diagnostics, 0-100 risk score, SHA-256 decisionDigest, and unsigned Solana Memo v2 attestation. Errors on missing, malformed, or unmatched market_query.",
  cross_market_divergence:
    "Compute cross-market sentiment divergence between Solana perpetuals funding and basis positioning for SOL, BTC, or ETH and implied event probabilities on Polymarket or Kalshi prediction markets with optional LONG or SHORT pre-trade risk verdicts. Returns JSON with perpsLeg metrics, predictionLeg real orderbook metrics, divergenceIndex, perps_vs_prediction_signal regime, preTradeVerdict, non-directional observationScenario, SHA-256 decisionDigest, and unsigned Solana Memo v2 attestation. Errors on unsupported asset, invalid side, or malformed market_query.",
  market_compare_matrix:
    "Compare 2 to 5 distinct Solana perpetual symbols or prediction market slugs side by side across verified liquidity depth, spread or basis friction, 1000 USD slippage, max safe clip size, and composite risk. Returns JSON with ranked candidates, noSafePick safety guardrail, recommendedPick, highestRiskWarning, SHA-256 comparisonDigest, and unsigned Solana Memo v2 attestation. Errors if fewer than 2 or more than 5 distinct valid targets are provided.",
  solana_onchain_perps_health:
    "Verify live Solana Mainnet-Beta L1 on-chain perpetuals infrastructure health via direct JSON-RPC slot and epoch telemetry, Anchor binary decoding of the Jupiter JLP Pool AUM and 6 Custody accounts with SPL Token vault balances, and executable verification of Jupiter Perps and Drift Protocol V2 programs. Returns JSON with l1Status, fail-closed preTradeGate verdict, rpc failover diagnostics, decoded jlpPool and custodies, program verification records, SHA-256 decisionDigest, and unsigned Solana Memo v2 attestation. Emits explicit failClosed degradation markers if all RPC endpoints are unreachable, or errors on malformed arguments.",
};

export const isPaidTool = (n: unknown): n is PaidTool => typeof n === "string" && n in PRICES;

const ALLOWED_KEYS_BY_TOOL: Record<PaidTool, ReadonlySet<string>> = {
  perps_funding_radar: new Set(["symbol", "min_abs_funding_apr", "limit", "side", "demo", "sample"]),
  perps_pretrade_risk_guard: new Set([
    "symbol",
    "side",
    "leverage",
    "notional_usd",
    "include_onchain",
    "demo",
    "sample",
  ]),
  prediction_depth_audit: new Set(["market_query", "demo", "sample"]),
  cross_market_divergence: new Set(["asset", "market_query", "side", "demo", "sample"]),
  market_compare_matrix: new Set(["targets", "demo", "sample"]),
  solana_onchain_perps_health: new Set(["include_custodies", "demo", "sample"]),
};

/**
 * Strictly validates paid tool arguments BEFORE calling facilitator /verify or upstream APIs.
 * Rejects unknown properties (additionalProperties: false), wrong types, out-of-bounds numbers, and SSRF queries.
 */
export function validatePaidToolArgs(tool: PaidTool, rawArgs: unknown): Record<string, unknown> {
  if (rawArgs === undefined || rawArgs === null) {
    rawArgs = {};
  }
  if (typeof rawArgs !== "object" || Array.isArray(rawArgs)) {
    throw new Error("arguments must be a JSON object");
  }
  const args = rawArgs as Record<string, unknown>;
  const allowed = ALLOWED_KEYS_BY_TOOL[tool];
  for (const k of Object.keys(args)) {
    if (!allowed.has(k)) {
      throw new Error(`unknown parameter "${k}" for ${tool}`);
    }
  }
  if (args.demo !== undefined && typeof args.demo !== "boolean") {
    throw new Error("demo must be a boolean");
  }
  if (args.sample !== undefined && typeof args.sample !== "boolean") {
    throw new Error("sample must be a boolean");
  }

  const isSample = args.sample === true;

  if (tool === "perps_funding_radar") {
    if (args.symbol !== undefined) {
      if (typeof args.symbol !== "string") throw new Error("symbol must be a string");
      const trimmedSym = args.symbol.trim();
      if (!trimmedSym || trimmedSym.length > 32) {
        throw new Error("symbol must be a non-empty string up to 32 characters");
      }
      validateMarketQuery(trimmedSym, "symbol");
    }
    if (args.min_abs_funding_apr !== undefined) {
      if (
        typeof args.min_abs_funding_apr !== "number" ||
        !Number.isFinite(args.min_abs_funding_apr) ||
        args.min_abs_funding_apr < 0 ||
        args.min_abs_funding_apr > 5000
      ) {
        throw new Error("min_abs_funding_apr must be a finite number between 0 and 5000");
      }
    }
    if (args.limit !== undefined) {
      if (
        typeof args.limit !== "number" ||
        !Number.isInteger(args.limit) ||
        args.limit < 1 ||
        args.limit > 50
      ) {
        throw new Error("limit must be an integer between 1 and 50");
      }
    }
    if (args.side !== undefined) {
      if (args.side !== "LONG" && args.side !== "SHORT") {
        throw new Error("side must be either LONG or SHORT");
      }
    }
    return args;
  }

  if (tool === "perps_pretrade_risk_guard") {
    if (args.symbol !== undefined) {
      if (typeof args.symbol !== "string") throw new Error("symbol must be a string");
      const trimmedSym = args.symbol.trim();
      if (!trimmedSym || trimmedSym.length > 32) {
        throw new Error("symbol must be a non-empty string up to 32 characters");
      }
      validateMarketQuery(trimmedSym, "symbol");
    }
    if (args.side !== undefined) {
      if (args.side !== "LONG" && args.side !== "SHORT") {
        throw new Error("side must be either LONG or SHORT");
      }
    }
    if (args.leverage !== undefined) {
      if (
        typeof args.leverage !== "number" ||
        !Number.isFinite(args.leverage) ||
        args.leverage < 1 ||
        args.leverage > 50
      ) {
        throw new Error("leverage must be a finite number between 1 and 50");
      }
    }
    if (args.notional_usd !== undefined) {
      if (
        typeof args.notional_usd !== "number" ||
        !Number.isFinite(args.notional_usd) ||
        args.notional_usd < 10 ||
        args.notional_usd > 10_000_000
      ) {
        throw new Error("notional_usd must be a finite number between 10 and 10000000");
      }
    }
    if (args.include_onchain !== undefined && typeof args.include_onchain !== "boolean") {
      throw new Error("include_onchain must be a boolean");
    }
    return args;
  }

  if (tool === "prediction_depth_audit") {
    if (args.market_query !== undefined && typeof args.market_query !== "string") {
      throw new Error("market_query must be a string");
    }
    const q = typeof args.market_query === "string" ? args.market_query.trim() : "";
    if (!q && !isSample) {
      throw new Error("market_query is required unless sample is true");
    }
    if (q) {
      validateMarketQuery(q, "market_query");
    }
    return args;
  }

  if (tool === "cross_market_divergence") {
    if (args.asset !== undefined) {
      if (args.asset !== "SOL" && args.asset !== "BTC" && args.asset !== "ETH") {
        throw new Error("asset must be one of SOL, BTC, or ETH");
      }
    }
    if (args.market_query !== undefined) {
      if (typeof args.market_query !== "string" || !args.market_query.trim()) {
        throw new Error("market_query must be a non-empty string");
      }
      validateMarketQuery(args.market_query, "market_query");
    }
    if (args.side !== undefined) {
      if (args.side !== "LONG" && args.side !== "SHORT") {
        throw new Error("side must be either LONG or SHORT");
      }
    }
    return args;
  }

  if (tool === "solana_onchain_perps_health") {
    if (args.include_custodies !== undefined && typeof args.include_custodies !== "boolean") {
      throw new Error("include_custodies must be a boolean");
    }
    return args;
  }

  // market_compare_matrix
  if (args.targets === undefined) {
    if (!isSample) {
      throw new Error("targets must be an array of 2 to 5 distinct perp symbols or prediction slugs");
    }
    return args;
  }
  if (!Array.isArray(args.targets) || args.targets.length < 2 || args.targets.length > 5) {
    throw new Error("targets must be an array of 2 to 5 items");
  }
  const normalizedSet = new Set<string>();
  for (const item of args.targets) {
    if (typeof item !== "string" || !item.trim()) {
      throw new Error("every entry in targets must be a non-empty string");
    }
    const clean = validateMarketQuery(item, "targets[]");
    normalizedSet.add(clean.toLowerCase());
  }
  if (normalizedSet.size < 2) {
    throw new Error("targets must contain at least 2 distinct markets");
  }
  return args;
}

function mergeDataSource(demo: boolean, ...sources: Array<DataSourceMode | undefined>): DataSourceMode {
  if (demo) return "fixture_demo";
  const present = sources.filter((s): s is DataSourceMode => s !== undefined);
  if (present.length > 0 && present.every((s) => s === "live")) return "live";
  return "fixture_fallback";
}

export async function runPaidTool(
  tool: PaidTool,
  rawArgs: Record<string, unknown>,
  fetcher: typeof fetch = fetch,
  opts: { customRpcUrl?: string } = {},
): Promise<unknown> {
  const args = validatePaidToolArgs(tool, rawArgs);
  const isSample = args.sample === true;
  const demo = isSample || args.demo === true;
  const parsedSide: PerpTradeSide | null =
    args.side === "LONG" || args.side === "SHORT" ? args.side : null;

  if (tool === "solana_onchain_perps_health") {
    return fetchSolanaOnchainHealth(
      {
        demo,
        includeCustodies: args.include_custodies !== false,
        customRpcUrl: opts.customRpcUrl,
      },
      fetcher,
    );
  }

  if (tool === "perps_funding_radar") {
    const perpsRes = await fetchSolanaPerps({ demo }, fetcher);
    const symbolFilter = typeof args.symbol === "string" ? args.symbol.trim() : "";
    const minAbsFundingApr = typeof args.min_abs_funding_apr === "number" ? args.min_abs_funding_apr : 0;
    const limit = typeof args.limit === "number" ? args.limit : 20;
    return buildPerpsFundingRadar(perpsRes.markets, perpsRes.dataSource, {
      symbolFilter,
      minAbsFundingApr,
      limit,
      side: parsedSide,
    });
  }

  if (tool === "perps_pretrade_risk_guard") {
    const hasExplicitSymbol = typeof args.symbol === "string" && args.symbol.trim().length > 0;
    const rawSymbol = hasExplicitSymbol ? (args.symbol as string).trim() : "SOL-PERP";
    const leverage = typeof args.leverage === "number" ? args.leverage : 3;
    const notionalUsd = typeof args.notional_usd === "number" ? args.notional_usd : 5_000;
    const includeOnchain = args.include_onchain !== false;

    const [perpsRes, predCatalog, onchainHealth] = await Promise.all([
      fetchSolanaPerps({ demo }, fetcher),
      fetchPredictionCatalog({ demo }, fetcher),
      includeOnchain
        ? fetchSolanaOnchainHealth(
            { demo, includeCustodies: false, customRpcUrl: opts.customRpcUrl },
            fetcher,
          )
        : Promise.resolve(null),
    ]);

    let target = resolvePerpMarket(rawSymbol, perpsRes.markets);
    if (!target && !hasExplicitSymbol) {
      target = perpsRes.markets[0] ?? null;
    }
    if (!target) {
      throw new Error(
        `Solana perpetual market "${rawSymbol}" not found in active Drift or Jupiter feed; try SOL-PERP, BTC-PERP, ETH-PERP, or WIF-PERP`,
      );
    }

    const effectiveSource = mergeDataSource(
      demo,
      perpsRes.dataSource,
      predCatalog.dataSource,
      onchainHealth?.dataSource,
    );

    return buildPerpsPreTradeRiskGuard({
      target,
      peers: perpsRes.markets,
      predictions: predCatalog.markets,
      onchainHealth,
      dataSource: effectiveSource,
      side: parsedSide,
      leverage,
      notionalUsd,
    });
  }

  if (tool === "prediction_depth_audit") {
    const hasExplicitQuery = typeof args.market_query === "string" && args.market_query.trim().length > 0;
    const rawQuery = hasExplicitQuery ? (args.market_query as string).trim() : "sol-above-80-dec";
    const catalog = await fetchPredictionCatalog({ demo }, fetcher);
    let matched = matchPredictionMarket(rawQuery, catalog.markets);
    if (!matched && !hasExplicitQuery && isSample) {
      matched = catalog.markets[0] ?? null;
    }
    if (!matched) {
      throw new Error(
        `Prediction market "${rawQuery}" not found in active Polymarket or Kalshi catalog; try sol-above-80-dec, btc-reclaim-55k-q1, or a live market slug`,
      );
    }
    const hydrated = await hydratePredictionOrderbook(matched, { demo }, fetcher);
    return auditPredictionDepth(hydrated.market, catalog.dataSource);
  }

  if (tool === "cross_market_divergence") {
    const asset = (
      args.asset === "SOL" || args.asset === "BTC" || args.asset === "ETH"
        ? args.asset
        : "SOL"
    ) as "SOL" | "BTC" | "ETH";

    const [perpsRes, predCatalog] = await Promise.all([
      fetchSolanaPerps({ demo }, fetcher),
      fetchPredictionCatalog({ demo }, fetcher),
    ]);

    const perp =
      resolvePerpMarket(`${asset}-PERP`, perpsRes.markets) ??
      perpsRes.markets.find((m) => m.baseAsset === asset) ??
      null;

    if (!perp) {
      throw new Error(`Solana perpetual market for ${asset} unavailable`);
    }

    const explicitPredQuery =
      typeof args.market_query === "string" && args.market_query.trim()
        ? args.market_query.trim()
        : "";

    let pred = explicitPredQuery
      ? matchPredictionMarket(explicitPredQuery, predCatalog.markets)
      : (predCatalog.markets.find(
          (m) =>
            m.relatedAsset === asset &&
            m.impliedDirection !== "NEUTRAL" &&
            m.yesPrice >= 0.04 &&
            m.yesPrice <= 0.96,
        ) ??
        predCatalog.markets.find(
          (m) => m.relatedAsset === asset && m.impliedDirection !== "NEUTRAL",
        ) ??
        predCatalog.markets.find((m) => m.relatedAsset === asset) ??
        predCatalog.markets[0] ??
        null);

    if (!pred && !explicitPredQuery && isSample) {
      pred = predCatalog.markets[0] ?? null;
    }
    if (!pred) {
      throw new Error(
        `No matching prediction market found for ${explicitPredQuery || asset}; provide a valid market_query`,
      );
    }

    const hydrated = await hydratePredictionOrderbook(pred, { demo }, fetcher);
    const effectiveSource = mergeDataSource(demo, perpsRes.dataSource, predCatalog.dataSource);
    return computeCrossMarketDivergence(perp, hydrated.market, effectiveSource, undefined, parsedSide);
  }

  // market_compare_matrix
  const hasExplicitTargets = Array.isArray(args.targets);
  const rawTargets = hasExplicitTargets
    ? (args.targets as string[])
    : ["SOL-PERP", "BTC-PERP", "sol-above-80-dec", "thin-meme-pred-trap"];

  const [perpsRes, predCatalog] = await Promise.all([
    fetchSolanaPerps({ demo }, fetcher),
    fetchPredictionCatalog({ demo }, fetcher),
  ]);

  const resolved: ResolvedCompareCandidate[] = [];
  for (const rawT of rawTargets) {
    const clean = validateMarketQuery(rawT, "targets[]");
    const upper = clean.toUpperCase();
    // Explicit -PERP or exact perp symbol match takes priority for PERP leg
    const exactPerp =
      perpsRes.markets.find((m) => m.symbol.toUpperCase() === upper) ??
      (upper.endsWith("-PERP") ? resolvePerpMarket(clean, perpsRes.markets) : null);

    if (exactPerp) {
      resolved.push({ kind: "PERP", perp: exactPerp });
      continue;
    }

    const predMatch = matchPredictionMarket(clean, predCatalog.markets);
    if (predMatch) {
      const hydrated = await hydratePredictionOrderbook(predMatch, { demo }, fetcher);
      resolved.push({ kind: "PREDICTION", prediction: hydrated.market });
      continue;
    }

    const loosePerp = resolvePerpMarket(clean, perpsRes.markets);
    if (loosePerp) {
      resolved.push({ kind: "PERP", perp: loosePerp });
      continue;
    }

    if (!hasExplicitTargets && isSample && perpsRes.markets[0]) {
      resolved.push({ kind: "PERP", perp: perpsRes.markets[0] });
      continue;
    }

    throw new Error(
      `Target "${clean}" did not match any active Solana perpetual or Polymarket/Kalshi prediction market`,
    );
  }

  const effectiveSource = mergeDataSource(demo, perpsRes.dataSource, predCatalog.dataSource);
  return buildMarketCompareMatrix(resolved, effectiveSource);
}

const textResult = (obj: unknown) => ({
  content: [{ type: "text" as const, text: JSON.stringify(obj, null, 2) }],
});

export function buildServer(
  fetcher: typeof fetch = fetch,
  opts: { customRpcUrl?: string } = {},
): McpServer {
  const s = new McpServer({ name: SERVICE_NAME, version: SERVICE_VERSION });

  const sample = z
    .boolean()
    .optional()
    .describe(
      "Set true to return a free deterministic offline sample report with zero payment and zero outbound network calls.",
    );
  const demo = z
    .boolean()
    .optional()
    .describe(
      "Set true to evaluate against the built-in deterministic Solana perps and prediction markets fixture dataset.",
    );
  const side = z
    .enum(["LONG", "SHORT"])
    .optional()
    .describe(
      "Optional directional exposure side LONG or SHORT for read-only pre-trade risk factor decomposition and SAFE, CAUTION, or BLOCK verdict.",
    );

  s.registerTool(
    "perps_funding_radar",
    {
      title: "Solana Perpetuals Funding & Basis Arbitrage Radar",
      description: `${TOOL_DESCRIPTIONS.perps_funding_radar} Priced at $${PRICES.perps_funding_radar} Solana USDC via x402 v2, or free when sample is true.`,
      inputSchema: z.strictObject({
        symbol: z
          .string()
          .min(1)
          .max(32)
          .optional()
          .describe("Optional Solana perpetual ticker or base asset filter such as SOL-PERP, BTC-PERP, ETH-PERP, or WIF."),
        min_abs_funding_apr: z
          .number()
          .min(0)
          .max(5000)
          .optional()
          .describe("Minimum absolute annualized funding APR percentage threshold from 0 to 5000. Defaults to 0."),
        limit: z
          .number()
          .int()
          .min(1)
          .max(50)
          .optional()
          .describe("Maximum number of perpetual markets to return from 1 to 50. Defaults to 20."),
        side,
        demo,
        sample,
      }),
      annotations: PAID_TOOL_ANNOTATIONS,
    },
    async (args) => textResult(await runPaidTool("perps_funding_radar", args, fetcher, opts)),
  );

  s.registerTool(
    "perps_pretrade_risk_guard",
    {
      title: "Solana Perpetuals Pre-Trade Leverage & Liquidation Risk Guard",
      description: `${TOOL_DESCRIPTIONS.perps_pretrade_risk_guard} Priced at $${PRICES.perps_pretrade_risk_guard} Solana USDC via x402 v2, or free when sample is true.`,
      inputSchema: z.strictObject({
        symbol: z
          .string()
          .min(1)
          .max(32)
          .optional()
          .describe("Solana perpetual ticker or base asset such as SOL-PERP, BTC-PERP, ETH-PERP, or WIF-PERP. Defaults to SOL-PERP."),
        side,
        leverage: z
          .number()
          .min(1)
          .max(50)
          .optional()
          .describe("Requested position leverage multiplier from 1 to 50 for liquidation safety margin stress testing. Defaults to 3."),
        notional_usd: z
          .number()
          .min(10)
          .max(10_000_000)
          .optional()
          .describe("Target position notional size in USD from 10 to 10000000 for daily funding drag and OI share diagnostics. Defaults to 5000."),
        include_onchain: z
          .boolean()
          .optional()
          .describe("Set true or omit to enforce live Solana Mainnet-Beta L1 JLP and Drift on-chain pre-trade gating, or false to skip RPC check."),
        demo,
        sample,
      }),
      annotations: PAID_TOOL_ANNOTATIONS,
    },
    async (args) => textResult(await runPaidTool("perps_pretrade_risk_guard", args, fetcher, opts)),
  );

  s.registerTool(
    "prediction_depth_audit",
    {
      title: "Prediction Market Orderbook Depth & Resolution Lag Auditor",
      description: `${TOOL_DESCRIPTIONS.prediction_depth_audit} Priced at $${PRICES.prediction_depth_audit} Solana USDC via x402 v2, or free when sample is true.`,
      inputSchema: z.strictObject({
        market_query: z
          .string()
          .min(1)
          .max(96)
          .optional()
          .describe(
            "Polymarket slug, market ID, Kalshi ticker, or keyword such as sol-above-80-dec or btc-reclaim-55k-q1. Required unless sample is true.",
          ),
        demo,
        sample,
      }),
      annotations: PAID_TOOL_ANNOTATIONS,
    },
    async (args) => textResult(await runPaidTool("prediction_depth_audit", args, fetcher, opts)),
  );

  s.registerTool(
    "cross_market_divergence",
    {
      title: "Solana Perps vs Prediction Market Divergence Sentinel",
      description: `${TOOL_DESCRIPTIONS.cross_market_divergence} Priced at $${PRICES.cross_market_divergence} Solana USDC via x402 v2, or free when sample is true.`,
      inputSchema: z.strictObject({
        asset: z
          .enum(["SOL", "BTC", "ETH"])
          .optional()
          .describe("Target underlying crypto asset symbol among SOL, BTC, or ETH. Defaults to SOL."),
        market_query: z
          .string()
          .min(1)
          .max(96)
          .optional()
          .describe(
            "Optional specific Polymarket or Kalshi slug to pair against the perpetual market; auto-selects top matching asset contract when omitted.",
          ),
        side,
        demo,
        sample,
      }),
      annotations: PAID_TOOL_ANNOTATIONS,
    },
    async (args) => textResult(await runPaidTool("cross_market_divergence", args, fetcher, opts)),
  );

  s.registerTool(
    "market_compare_matrix",
    {
      title: "Cross-Venue Perps & Prediction Markets Compare Matrix",
      description: `${TOOL_DESCRIPTIONS.market_compare_matrix} Priced at $${PRICES.market_compare_matrix} Solana USDC via x402 v2, or free when sample is true.`,
      inputSchema: z.strictObject({
        targets: z
          .array(z.string().min(1).max(96))
          .min(2)
          .max(5)
          .optional()
          .describe(
            "Array of 2 to 5 distinct Solana perp tickers such as SOL-PERP or prediction slugs such as sol-above-80-dec. Required unless sample is true.",
          ),
        demo,
        sample,
      }),
      annotations: PAID_TOOL_ANNOTATIONS,
    },
    async (args) => textResult(await runPaidTool("market_compare_matrix", args, fetcher, opts)),
  );

  s.registerTool(
    "solana_onchain_perps_health",
    {
      title: "Solana Mainnet-Beta L1 JLP Pool & Perps Program Health Verifier",
      description: `${TOOL_DESCRIPTIONS.solana_onchain_perps_health} Priced at $${PRICES.solana_onchain_perps_health} Solana USDC via x402 v2, or free when sample is true.`,
      inputSchema: z.strictObject({
        include_custodies: z
          .boolean()
          .optional()
          .describe(
            "Set true or omit to include all 6 decoded Jupiter JLP Custody accounts and SPL Token vault balances, or set false for pool summary only.",
          ),
        demo,
        sample,
      }),
      annotations: PAID_TOOL_ANNOTATIONS,
    },
    async (args) => textResult(await runPaidTool("solana_onchain_perps_health", args, fetcher, opts)),
  );

  s.registerTool(
    "sample_tools",
    {
      title: "List Paid Tools & Free Sample Previews",
      description:
        "List all Solana Perps and Prediction Sentinel MCP tools with Solana USDC prices, REST endpoints, and free sample request payloads. Free read-only discovery tool that returns service version, pricing table, and x402 v2 Solana payment instructions with zero network calls.",
      inputSchema: z.strictObject({}),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async () =>
      textResult({
        service: SERVICE_NAME,
        version: SERVICE_VERSION,
        network: SOLANA_MAINNET,
        asset: SOLANA_USDC_MINT,
        tools: Object.entries(PRICES).map(([name, usd]) => ({
          name,
          price_usdc: usd,
          free_preview: { name, arguments: { sample: true } },
        })),
        payment:
          "x402 v2 settled in Solana Mainnet USDC; unpaid calls receive HTTP 402 with PAYMENT-REQUIRED header",
      }),
  );

  return s;
}
