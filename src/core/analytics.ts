// Pure deterministic quantitative engine for:
// 1. Solana Perpetuals Funding APR, Mark-Oracle Basis & Squeeze Risk Radar
// 2. Prediction Market Orderbook Depth ($100/$1K/$5K VWAP Slippage), Paper-vs-Real & Resolution Lag
// 3. Cross-Market Perps vs Prediction Implied Probability Divergence + Solana Memo v2 Attestation
// 4. Multi-Market Compare Matrix with NO SAFE PICK guardrail

import { FIXTURE_NOW_MS } from "./fixtures.js";
import { buildMemoAttestation } from "./memo.js";
import { normalizeOrderbookLevels } from "./prediction.js";
import {
  READ_ONLY_DISCLAIMER,
  type CarryRegime,
  type CompareMatrixEntry,
  type CrossMarketDivergenceReport,
  type CrowdingSide,
  type DataSourceMode,
  type DivergenceSignal,
  type MarketCompareMatrixReport,
  type OrderbookLevel,
  type PerpAnalyticsItem,
  type PerpMarketSnapshot,
  type PerpsFundingRadarReport,
  type PredictionDepthReport,
  type PredictionMarketSnapshot,
  type ResolutionLagInfo,
  type RiskLevel,
  type SlippageTierResult,
} from "./types.js";

const SLIPPAGE_TIERS: Array<100 | 1000 | 5000> = [100, 1000, 5000];
export const SAFE_SLIPPAGE_BUDGET_BPS = 150; // 1.50%

const round2 = (n: number): number => Math.round(n * 100) / 100;
const round3 = (n: number): number => Math.round(n * 1000) / 1000;
const round4 = (n: number): number => Math.round(n * 10000) / 10000;
const roundPrice = (n: number): number =>
  n === 0 ? 0 : Math.abs(n) >= 1 ? round4(n) : Number(n.toPrecision(6));

export function scoreToRiskLevel(score: number): RiskLevel {
  if (score >= 75) return "CRITICAL";
  if (score >= 50) return "HIGH";
  if (score >= 25) return "MEDIUM";
  return "LOW";
}

export function analyzePerpMarket(snap: PerpMarketSnapshot): PerpAnalyticsItem {
  const fundingRateHourlyPct = round4(snap.fundingRateHourly * 100);
  const annualizedFundingAprPct = round2(snap.fundingRateHourly * 24 * 365 * 100);
  const absCarryAprPct = round2(Math.abs(annualizedFundingAprPct));

  const markOracleBasisBps =
    snap.oraclePriceUsd > 0
      ? round2(((snap.markPriceUsd - snap.oraclePriceUsd) / snap.oraclePriceUsd) * 10_000)
      : 0;

  const solanaCrossVenueSpreadBps =
    snap.solanaRefPriceUsd && snap.solanaRefPriceUsd > 0
      ? round2(((snap.markPriceUsd - snap.solanaRefPriceUsd) / snap.solanaRefPriceUsd) * 10_000)
      : 0;

  const oiToVolumeRatio =
    snap.volume24hUsd > 0 ? round3(snap.openInterestUsd / snap.volume24hUsd) : 99;

  // Estimate long-side OI skew (30%..70%) from hourly funding APR & Mark-Oracle basis
  const rawSkewShift = annualizedFundingAprPct * 0.16 + markOracleBasisBps * 0.12;
  const estimatedLongRatioPct = round2(Math.max(25, Math.min(75, 50 + rawSkewShift)));

  let crowdingSide: CrowdingSide = "BALANCED";
  if (annualizedFundingAprPct >= 25 || markOracleBasisBps >= 20) {
    crowdingSide = "LONG_CROWDED";
  } else if (annualizedFundingAprPct <= -20 || markOracleBasisBps <= -20) {
    crowdingSide = "SHORT_CROWDED";
  }

  let carryRegime: CarryRegime = "NEUTRAL";
  if (annualizedFundingAprPct >= 15 && markOracleBasisBps >= -10) {
    carryRegime = "CASH_AND_CARRY_SHORT_PERP";
  } else if (annualizedFundingAprPct <= -15 && markOracleBasisBps <= 10) {
    carryRegime = "REVERSE_CARRY_LONG_PERP";
  }

  const riskFlags: string[] = [];
  if (annualizedFundingAprPct >= 50) riskFlags.push("EXTREME_POSITIVE_FUNDING");
  if (annualizedFundingAprPct <= -35) riskFlags.push("EXTREME_NEGATIVE_FUNDING");
  if (Math.abs(markOracleBasisBps) >= 35) riskFlags.push("BASIS_DISLOCATION");
  if (oiToVolumeRatio >= 1.8) riskFlags.push("LEVERAGE_OVERHANG_HIGH_OI_VOL");
  if (snap.openInterestUsd < 250_000 || snap.volume24hUsd < 100_000) riskFlags.push("THIN_PERP_LIQUIDITY");
  if (Math.abs(snap.change24hPct) >= 20) riskFlags.push("VOLATILITY_SHOCK");
  if (Math.abs(solanaCrossVenueSpreadBps) >= 30) riskFlags.push("CROSS_VENUE_DIVERGENCE");

  const fundingRisk = Math.min(35, Math.round(absCarryAprPct / 4));
  const basisRisk = Math.min(25, Math.round(Math.abs(markOracleBasisBps) / 5));
  const overhangRisk =
    oiToVolumeRatio > 2.0
      ? Math.min(20, Math.round((oiToVolumeRatio - 1.0) * 10))
      : oiToVolumeRatio > 1.2
        ? 6
        : 0;
  const thinRisk =
    snap.openInterestUsd < 250_000 || snap.volume24hUsd < 100_000
      ? 25
      : snap.openInterestUsd < 2_000_000
        ? 10
        : 0;
  const volRisk = Math.abs(snap.change24hPct) >= 30 ? 12 : Math.abs(snap.change24hPct) >= 20 ? 6 : 0;

  const squeezeRiskScore = Math.max(0, Math.min(100, fundingRisk + basisRisk + overhangRisk + thinRisk + volRisk));

  return {
    symbol: snap.symbol,
    baseAsset: snap.baseAsset,
    venue: snap.venue,
    solanaMint: snap.solanaMint,
    markPriceUsd: roundPrice(snap.markPriceUsd),
    oraclePriceUsd: roundPrice(snap.oraclePriceUsd),
    solanaRefPriceUsd: snap.solanaRefPriceUsd !== null ? roundPrice(snap.solanaRefPriceUsd) : null,
    fundingRateHourlyPct,
    annualizedFundingAprPct,
    absCarryAprPct,
    markOracleBasisBps,
    solanaCrossVenueSpreadBps,
    openInterestUsd: Math.round(snap.openInterestUsd),
    volume24hUsd: Math.round(snap.volume24hUsd),
    oiToVolumeRatio,
    estimatedLongRatioPct,
    crowdingSide,
    carryRegime,
    change24hPct: round2(snap.change24hPct),
    squeezeRiskScore,
    riskLevel: scoreToRiskLevel(squeezeRiskScore),
    riskFlags,
  };
}

export function buildPerpsFundingRadar(
  markets: PerpMarketSnapshot[],
  dataSource: DataSourceMode,
  opts: {
    symbolFilter?: string;
    minAbsFundingApr?: number;
    limit?: number;
    nowMs?: number;
  } = {},
): PerpsFundingRadarReport {
  const effectiveNow = opts.nowMs ?? (dataSource === "fixture_demo" ? FIXTURE_NOW_MS : Date.now());
  const generatedAt = new Date(effectiveNow).toISOString();

  const analyzedAll = markets.map(analyzePerpMarket);
  const filterUpper = (opts.symbolFilter ?? "").trim().toUpperCase();
  const minApr = opts.minAbsFundingApr ?? 0;
  const limit = Math.max(1, Math.min(50, opts.limit ?? 20));

  const filtered = analyzedAll
    .filter((m) => {
      if (filterUpper && !m.symbol.toUpperCase().includes(filterUpper) && !m.baseAsset.toUpperCase().includes(filterUpper)) {
        return false;
      }
      return m.absCarryAprPct >= minApr;
    })
    .sort((a, b) => b.absCarryAprPct - a.absCarryAprPct || a.symbol.localeCompare(b.symbol))
    .slice(0, limit);

  const topCarryOpportunities = filtered
    .filter((m) => m.carryRegime !== "NEUTRAL" && m.riskLevel !== "CRITICAL")
    .slice(0, 5)
    .map((m) => ({
      symbol: m.symbol,
      venue: m.venue,
      carryRegime: m.carryRegime,
      annualizedFundingAprPct: m.annualizedFundingAprPct,
      markOracleBasisBps: m.markOracleBasisBps,
      squeezeRiskScore: m.squeezeRiskScore,
      riskLevel: m.riskLevel,
    }));

  const topAbsCarryAprPct = filtered.reduce((mx, m) => Math.max(mx, m.absCarryAprPct), 0);
  const maxAbsBasisBps = filtered.reduce((mx, m) => Math.max(mx, Math.abs(m.markOracleBasisBps)), 0);

  const attestation = buildMemoAttestation(
    "perps-radar",
    filtered[0]?.symbol ?? "NONE",
    filtered[0]?.carryRegime ?? "EMPTY",
    {
      matchedCount: filtered.length,
      topSymbol: filtered[0]?.symbol ?? null,
      topAbsCarryAprPct,
      maxAbsBasisBps,
      symbols: filtered.map((i) => ({
        s: i.symbol,
        apr: i.annualizedFundingAprPct,
        basis: i.markOracleBasisBps,
        risk: i.squeezeRiskScore,
      })),
    },
  );

  return {
    schemaVersion: "1.0.0",
    generatedAt,
    dataSource,
    summary: {
      totalMarketsScanned: analyzedAll.length,
      matchedCount: filtered.length,
      longCrowdedCount: filtered.filter((m) => m.crowdingSide === "LONG_CROWDED").length,
      shortCrowdedCount: filtered.filter((m) => m.crowdingSide === "SHORT_CROWDED").length,
      highSqueezeRiskCount: filtered.filter((m) => m.squeezeRiskScore >= 50).length,
      topAbsCarryAprPct,
      maxAbsBasisBps,
    },
    items: filtered,
    topCarryOpportunities,
    decisionDigest: attestation.decisionDigest,
    attestation,
    disclaimer: READ_ONLY_DISCLAIMER,
  };
}

/** Walks sorted orderbook levels for a target USD notional clip and computes VWAP & slippage vs midPrice. */
export function walkOrderbookUsd(
  levels: OrderbookLevel[],
  midPrice: number,
  side: "EXIT_BID" | "ENTRY_ASK",
  clipUsd: 100 | 1000 | 5000,
): SlippageTierResult {
  let remainingUsd: number = clipUsd;
  let filledUsd = 0;
  let filledShares = 0;

  for (const lvl of levels) {
    if (remainingUsd <= 1e-9) break;
    if (lvl.price <= 0 || lvl.sizeShares <= 0) continue;
    const lvlUsd = lvl.price * lvl.sizeShares;
    if (lvlUsd <= remainingUsd + 1e-9) {
      filledUsd += lvlUsd;
      filledShares += lvl.sizeShares;
      remainingUsd -= lvlUsd;
    } else {
      const partialShares = remainingUsd / lvl.price;
      filledUsd += remainingUsd;
      filledShares += partialShares;
      remainingUsd = 0;
    }
  }

  const fillable = remainingUsd <= 0.01;
  if (filledShares <= 0 || midPrice <= 0) {
    return {
      clipUsd,
      filledUsd: 0,
      filledShares: 0,
      vwapPrice: null,
      slippageBps: null,
      slippagePct: null,
      fillable: false,
    };
  }

  const vwapPrice = filledUsd / filledShares;
  const rawDiff = side === "EXIT_BID" ? midPrice - vwapPrice : vwapPrice - midPrice;
  const slippageBps = round2(Math.max(0, (rawDiff / midPrice) * 10_000));
  const slippagePct = round4(slippageBps / 100);

  return {
    clipUsd,
    filledUsd: round2(filledUsd),
    filledShares: round2(filledShares),
    vwapPrice: round4(vwapPrice),
    slippageBps,
    slippagePct,
    fillable,
  };
}

/** Closed-form piecewise-linear solver for max USD notional fillable within `maxSlippageBps` of midPrice. */
export function computeMaxSafeClipUsd(
  levels: OrderbookLevel[],
  midPrice: number,
  side: "EXIT_BID" | "ENTRY_ASK",
  maxSlippageBps = SAFE_SLIPPAGE_BUDGET_BPS,
): number {
  if (midPrice <= 0 || levels.length === 0) return 0;
  const limitVwap =
    side === "EXIT_BID"
      ? midPrice * (1 - maxSlippageBps / 10_000)
      : midPrice * (1 + maxSlippageBps / 10_000);

  let cumUsd = 0;
  let cumShares = 0;

  for (const lvl of levels) {
    if (lvl.price <= 0 || lvl.sizeShares <= 0) continue;
    const lvlUsd = lvl.price * lvl.sizeShares;
    const nextUsd = cumUsd + lvlUsd;
    const nextShares = cumShares + lvl.sizeShares;
    const nextVwap = nextUsd / nextShares;

    const withinBudget = side === "EXIT_BID" ? nextVwap >= limitVwap - 1e-12 : nextVwap <= limitVwap + 1e-12;
    if (withinBudget) {
      cumUsd = nextUsd;
      cumShares = nextShares;
    } else {
      // Solve (cumUsd + u) / (cumShares + u / p) = limitVwap
      // => u * (1 - limitVwap / p) = limitVwap * cumShares - cumUsd
      const denom = 1 - limitVwap / lvl.price;
      const numer = limitVwap * cumShares - cumUsd;
      if (Math.abs(denom) > 1e-12) {
        const partialUsd = numer / denom;
        if (partialUsd > 0) {
          cumUsd += Math.min(lvlUsd, partialUsd);
        }
      }
      break;
    }
  }

  return round2(Math.max(0, cumUsd));
}

function evaluateResolutionLag(
  midPrice: number,
  endDateIso: string,
  nowMs: number,
): ResolutionLagInfo {
  const parsedEnd = endDateIso ? Date.parse(endDateIso) : Number.NaN;
  const hoursToResolution = Number.isFinite(parsedEnd)
    ? round2((parsedEnd - nowMs) / 3_600_000)
    : null;
  const isPastEndDate = hoursToResolution !== null && hoursToResolution < 0;
  const isNearConvergence = midPrice >= 0.95 || midPrice <= 0.05;

  // Estimate annualized 8% risk-free / collateral opportunity cost + dispute tail risk
  const distanceToTerminal = Math.min(midPrice, 1 - midPrice);
  const lockupDays =
    hoursToResolution === null
      ? 7
      : isPastEndDate
        ? Math.max(2, Math.abs(hoursToResolution) / 24)
        : Math.max(1, hoursToResolution / 24);
  const annualizedLockupDragPct = isNearConvergence
    ? round2(Math.min(150, ((0.008 + distanceToTerminal * 0.25) / (lockupDays / 365)) * 100 * 0.05))
    : 0;

  if (isPastEndDate) {
    return {
      isNearConvergence,
      isPastEndDate: true,
      hoursToResolution,
      lagStatus: "PAST_END_DATE_UNRESOLVED",
      annualizedLockupDragPct: Math.max(12.5, annualizedLockupDragPct),
      advisory:
        "Scheduled endDate has passed while contract remains unresolved; elevated UMA/oracle dispute & capital lockup lag risk.",
    };
  }
  if (isNearConvergence && hoursToResolution !== null && hoursToResolution <= 72) {
    return {
      isNearConvergence: true,
      isPastEndDate: false,
      hoursToResolution,
      lagStatus: "CONVERGED_LAGGING_SETTLEMENT",
      annualizedLockupDragPct: Math.max(8.0, annualizedLockupDragPct),
      advisory:
        "Implied probability is >=95% or <=5% near expiration; remaining spread reflects oracle settlement lag and dispute tail risk.",
    };
  }
  if (isNearConvergence) {
    return {
      isNearConvergence: true,
      isPastEndDate: false,
      hoursToResolution,
      lagStatus: "NEAR_CERTAINTY_TAIL_RISK",
      annualizedLockupDragPct: Math.max(4.5, annualizedLockupDragPct),
      advisory:
        "Market trades near 0 or 1 certainty well ahead of resolution; asymmetric black-swan reversal & collateral lockup risk.",
    };
  }
  return {
    isNearConvergence: false,
    isPastEndDate: false,
    hoursToResolution,
    lagStatus: "ACTIVE_DISCOVERY",
    annualizedLockupDragPct: 0,
    advisory: "Active two-sided probability discovery prior to scheduled resolution window.",
  };
}

export function auditPredictionDepth(
  rawMarket: PredictionMarketSnapshot,
  dataSource: DataSourceMode,
  nowMs?: number,
): PredictionDepthReport {
  const effectiveNow = nowMs ?? (dataSource === "fixture_demo" ? FIXTURE_NOW_MS : Date.now());
  const generatedAt = new Date(effectiveNow).toISOString();

  // Always enforce canonical bid-DESC / ask-ASC sort even if caller passed unsorted arrays
  const { bids, asks } = normalizeOrderbookLevels(rawMarket.bids, rawMarket.asks);

  const bestBid = bids[0]?.price ?? null;
  const bestAsk = asks[0]?.price ?? null;
  const midPrice =
    bestBid !== null && bestAsk !== null && bestAsk >= bestBid
      ? round4((bestBid + bestAsk) / 2)
      : round4(Math.max(0.001, Math.min(0.999, rawMarket.yesPrice)));

  const bidAskSpreadBps =
    bestBid !== null && bestAsk !== null && midPrice > 0
      ? round2(Math.max(0, ((bestAsk - bestBid) / midPrice) * 10_000))
      : 10_000;

  const impliedProbDeviationBps = round2(Math.abs(midPrice - rawMarket.yesPrice) * 10_000);

  const executableBidDepthUsd = round2(bids.reduce((sum, b) => sum + b.price * b.sizeShares, 0));
  const executableAskDepthUsd = round2(asks.reduce((sum, a) => sum + a.price * a.sizeShares, 0));
  const totalExecutableDepthUsd = round2(executableBidDepthUsd + executableAskDepthUsd);
  const paperVsRealRatio = round2(rawMarket.reportedLiquidityUsd / Math.max(1, totalExecutableDepthUsd));

  const exitYesBids = SLIPPAGE_TIERS.map((clip) => walkOrderbookUsd(bids, midPrice, "EXIT_BID", clip));
  const entryYesAsks = SLIPPAGE_TIERS.map((clip) => walkOrderbookUsd(asks, midPrice, "ENTRY_ASK", clip));

  const maxSafeExitClipUsd = computeMaxSafeClipUsd(bids, midPrice, "EXIT_BID", SAFE_SLIPPAGE_BUDGET_BPS);
  const maxSafeEntryClipUsd = computeMaxSafeClipUsd(asks, midPrice, "ENTRY_ASK", SAFE_SLIPPAGE_BUDGET_BPS);

  const resolutionLag = evaluateResolutionLag(midPrice, rawMarket.endDateIso, effectiveNow);

  const flags: string[] = [];
  const exit1k = exitYesBids.find((t) => t.clipUsd === 1000)!;
  const exit5k = exitYesBids.find((t) => t.clipUsd === 5000)!;

  if (totalExecutableDepthUsd < 2_500 || !exit1k.fillable) flags.push("THIN_CLOB_DEPTH");
  if (!exit5k.fillable) flags.push("UNFILLABLE_5K_EXIT");
  const absDollarSpread = bestBid !== null && bestAsk !== null ? Math.max(0, bestAsk - bestBid) : 1;
  if (bidAskSpreadBps >= 300 && absDollarSpread >= 0.015) flags.push("WIDE_BID_ASK_SPREAD");
  if (paperVsRealRatio >= 15 && rawMarket.reportedLiquidityUsd >= 5_000) flags.push("PAPER_LIQUIDITY_ILLUSION");
  if (resolutionLag.lagStatus === "PAST_END_DATE_UNRESOLVED") flags.push("PAST_END_DATE_SETTLEMENT_LAG");
  else if (resolutionLag.isNearConvergence) flags.push("CONVERGENCE_LOCKUP_RISK");

  let score = 0;
  if (!exit1k.fillable) score += 42;
  else if ((exit1k.slippageBps ?? 0) > 250) score += 26;
  else if ((exit1k.slippageBps ?? 0) > 100) score += 12;

  if (!exit5k.fillable) score += 15;
  if (bidAskSpreadBps >= 500 && absDollarSpread >= 0.015) score += 22;
  else if (bidAskSpreadBps >= 200 && absDollarSpread >= 0.01) score += 10;

  if (paperVsRealRatio >= 50 && rawMarket.reportedLiquidityUsd >= 5_000) score += 20;
  else if (paperVsRealRatio >= 15 && rawMarket.reportedLiquidityUsd >= 5_000) score += 10;

  if (resolutionLag.lagStatus === "PAST_END_DATE_UNRESOLVED") score += 38;
  else if (resolutionLag.lagStatus === "CONVERGED_LAGGING_SETTLEMENT") score += 22;
  else if (resolutionLag.lagStatus === "NEAR_CERTAINTY_TAIL_RISK") score += 12;

  const finalScore = Math.max(0, Math.min(100, score));
  const level = scoreToRiskLevel(finalScore);

  const attestation = buildMemoAttestation("pred-depth", rawMarket.slug, level, {
    marketId: rawMarket.marketId,
    venue: rawMarket.venue,
    midPrice,
    bidAskSpreadBps,
    totalExecutableDepthUsd,
    exit1kSlippageBps: exit1k.slippageBps,
    lagStatus: resolutionLag.lagStatus,
    riskScore: finalScore,
  });

  return {
    schemaVersion: "1.0.0",
    generatedAt,
    dataSource,
    market: {
      marketId: rawMarket.marketId,
      slug: rawMarket.slug,
      venue: rawMarket.venue,
      question: rawMarket.question,
      category: rawMarket.category,
      relatedAsset: rawMarket.relatedAsset,
      impliedDirection: rawMarket.impliedDirection,
      endDateIso: rawMarket.endDateIso,
      clobTokenId: rawMarket.clobTokenId,
    },
    pricing: {
      headlineYesProb: round4(rawMarket.yesPrice),
      headlineNoProb: round4(rawMarket.noPrice),
      bestBid,
      bestAsk,
      midPrice,
      impliedProbDeviationBps,
      bidAskSpreadBps,
    },
    liquidity: {
      reportedLiquidityUsd: Math.round(rawMarket.reportedLiquidityUsd),
      volume24hUsd: Math.round(rawMarket.volume24hUsd),
      executableBidDepthUsd,
      executableAskDepthUsd,
      totalExecutableDepthUsd,
      paperVsRealRatio,
      maxSafeExitClipUsd,
      maxSafeEntryClipUsd,
    },
    slippage: {
      exitYesBids,
      entryYesAsks,
    },
    resolutionLag,
    risk: {
      score: finalScore,
      level,
      flags,
    },
    decisionDigest: attestation.decisionDigest,
    attestation,
    disclaimer: READ_ONLY_DISCLAIMER,
  };
}

export function computeCrossMarketDivergence(
  perpSnap: PerpMarketSnapshot,
  predSnap: PredictionMarketSnapshot,
  dataSource: DataSourceMode,
  nowMs?: number,
): CrossMarketDivergenceReport {
  const effectiveNow = nowMs ?? (dataSource === "fixture_demo" ? FIXTURE_NOW_MS : Date.now());
  const generatedAt = new Date(effectiveNow).toISOString();

  const perp = analyzePerpMarket(perpSnap);
  const pred = auditPredictionDepth(predSnap, dataSource, effectiveNow);

  const asset = (
    ["SOL", "BTC", "ETH"].includes(perp.baseAsset) ? perp.baseAsset : "SOL"
  ) as "SOL" | "BTC" | "ETH";

  // Map raw YES probability into directional bullish probability for the underlying crypto asset
  const rawYesProb = pred.pricing.midPrice;
  const assetBullishImpliedProb =
    pred.market.impliedDirection === "BEARISH"
      ? round4(1 - rawYesProb)
      : round4(rawYesProb);

  // Perps Sentiment Score (-100..+100): combines annualized funding APR, Mark-Oracle basis, and 24h momentum
  const rawPerpSent =
    perp.annualizedFundingAprPct * 0.85 +
    perp.markOracleBasisBps * 0.45 +
    perp.change24hPct * 0.8;
  const perpsSentimentScore = round2(Math.max(-100, Math.min(100, rawPerpSent)));

  // Prediction Market Bullish Conviction (-100..+100): centered at 50% neutral probability
  const predictionConvictionScore = round2(Math.max(-100, Math.min(100, (assetBullishImpliedProb - 0.5) * 200)));

  const sentimentGap = round2(perpsSentimentScore - predictionConvictionScore);
  const divergenceIndex = Math.min(100, Math.round(Math.abs(sentimentGap) / 1.4));

  const thinBook = pred.liquidity.totalExecutableDepthUsd < 2_500 || pred.risk.level === "CRITICAL";
  let signal: DivergenceSignal;
  if (thinBook) {
    signal = "LOW_CONFIDENCE_THIN_BOOK";
  } else if (sentimentGap >= 45 && perpsSentimentScore >= 20 && predictionConvictionScore <= 10) {
    signal = "PERPS_EUPHORIC_VS_PREDICTION_SKEPTICAL";
  } else if (sentimentGap <= -45 && perpsSentimentScore <= -15 && predictionConvictionScore >= 10) {
    signal = "PERPS_PANIC_SHORT_VS_PREDICTION_RESILIENT";
  } else if (perpsSentimentScore >= 20 && predictionConvictionScore >= 20) {
    signal = "ALIGNED_BULLISH";
  } else if (perpsSentimentScore <= -20 && predictionConvictionScore <= -20) {
    signal = "ALIGNED_BEARISH";
  } else {
    signal = "NEUTRAL_EQUILIBRIUM";
  }

  const confidence: "HIGH" | "MEDIUM" | "LOW" = thinBook
    ? "LOW"
    : pred.liquidity.totalExecutableDepthUsd >= 20_000 && perp.openInterestUsd >= 25_000_000
      ? "HIGH"
      : "MEDIUM";

  const exit1k = pred.slippage.exitYesBids.find((t) => t.clipUsd === 1000) ?? null;

  const scenarioBySignal: Record<
    DivergenceSignal,
    CrossMarketDivergenceReport["divergence"]["observationScenario"]
  > = {
    PERPS_EUPHORIC_VS_PREDICTION_SKEPTICAL: {
      regimeSummary: `${perp.symbol} perpetual traders pay +${perp.annualizedFundingAprPct}% APR (${perp.markOracleBasisBps} bps basis), while ${pred.market.venue} event odds imply only ${(assetBullishImpliedProb * 100).toFixed(1)}% bullish follow-through.`,
      perpObservation: `Monitor delta-neutral cash-and-carry funding capture (${perp.carryRegime}) while guarding against short-term momentum spikes.`,
      predictionObservation: `Event market discounts upside breakout; real CLOB safe exit cap is $${pred.liquidity.maxSafeExitClipUsd.toLocaleString("en-US")}.`,
      invalidationTriggers: [
        `${perp.symbol} hourly funding compresses below +15% annualized APR`,
        `Prediction market bullish implied probability reprices above 50% on >$25k real CLOB depth`,
      ],
    },
    PERPS_PANIC_SHORT_VS_PREDICTION_RESILIENT: {
      regimeSummary: `${perp.symbol} perpetuals trade at ${perp.annualizedFundingAprPct}% negative funding (${perp.markOracleBasisBps} bps discount), whereas ${pred.market.venue} odds hold ${(assetBullishImpliedProb * 100).toFixed(1)}% constructive conviction.`,
      perpObservation: `Elevated short-squeeze asymmetry (${perp.crowdingSide}); shorts pay longs ${Math.abs(perp.annualizedFundingAprPct)}% APR.`,
      predictionObservation: `Prediction market orderbook refuses to confirm perp capitulation; monitor spot-led basis snapback.`,
      invalidationTriggers: [
        `${perp.symbol} funding normalizes above 0% APR`,
        `Prediction market mid-price breaks below 40% bullish implied probability`,
      ],
    },
    ALIGNED_BULLISH: {
      regimeSummary: `Both ${perp.symbol} perpetuals (+${perp.annualizedFundingAprPct}% APR) and ${pred.market.venue} odds (${(assetBullishImpliedProb * 100).toFixed(1)}%) price constructive upside consensus.`,
      perpObservation: `Consensus long positioning; watch oiToVolumeRatio (${perp.oiToVolumeRatio}x) for late-cycle leverage exhaustion.`,
      predictionObservation: `Event odds confirm bullish perp regime with ${pred.pricing.bidAskSpreadBps} bps CLOB spread.`,
      invalidationTriggers: [`Mark-Oracle basis flips negative below -15 bps`],
    },
    ALIGNED_BEARISH: {
      regimeSummary: `Both ${perp.symbol} perpetuals (${perp.annualizedFundingAprPct}% APR) and ${pred.market.venue} odds (${(assetBullishImpliedProb * 100).toFixed(1)}%) reflect defensive/bearish positioning.`,
      perpObservation: `Sustained negative basis/funding; monitor liquidation cascades vs short-crowding exhaustion.`,
      predictionObservation: `Event market corroborates downside skew; check resolution horizon (${pred.resolutionLag.lagStatus}).`,
      invalidationTriggers: [`Perp Mark-Oracle basis reclaims +15 bps with rising spot volume`],
    },
    NEUTRAL_EQUILIBRIUM: {
      regimeSummary: `${perp.symbol} perpetuals (${perp.annualizedFundingAprPct}% APR) and ${pred.market.venue} event odds (${(assetBullishImpliedProb * 100).toFixed(1)}%) sit within cross-market equilibrium.`,
      perpObservation: `No extreme funding or basis dislocation detected.`,
      predictionObservation: `Two-sided orderbook depth ($${pred.liquidity.totalExecutableDepthUsd.toLocaleString("en-US")}) shows balanced pricing.`,
      invalidationTriggers: [`|sentimentGap| expands beyond 45 points`],
    },
    LOW_CONFIDENCE_THIN_BOOK: {
      regimeSummary: `Raw gap is ${sentimentGap} pts, but ${pred.market.venue} executable book depth ($${pred.liquidity.totalExecutableDepthUsd.toLocaleString("en-US")}) is too thin for reliable cross-market signal extraction.`,
      perpObservation: `Rely on ${perp.symbol} native liquidity metrics ($${perp.openInterestUsd.toLocaleString("en-US")} OI) rather than thin event quotes.`,
      predictionObservation: `Paper-vs-real liquidity ratio is ${pred.liquidity.paperVsRealRatio}x; avoid extrapolating headline probability.`,
      invalidationTriggers: [`Prediction market executable depth exceeds $5,000 with spread < 200 bps`],
    },
  };

  const attestation = buildMemoAttestation("cross-div", `${asset}-${pred.market.slug}`, signal, {
    asset,
    perpSymbol: perp.symbol,
    perpAprPct: perp.annualizedFundingAprPct,
    perpBasisBps: perp.markOracleBasisBps,
    predMarketId: pred.market.marketId,
    bullishProb: assetBullishImpliedProb,
    perpsSentimentScore,
    predictionConvictionScore,
    divergenceIndex,
    signal,
  });

  return {
    schemaVersion: "1.0.0",
    generatedAt,
    dataSource,
    asset,
    perpsLeg: perp,
    predictionLeg: {
      marketId: pred.market.marketId,
      slug: pred.market.slug,
      venue: pred.market.venue,
      question: pred.market.question,
      impliedDirection: pred.market.impliedDirection,
      rawYesProb,
      assetBullishImpliedProb,
      bidAskSpreadBps: pred.pricing.bidAskSpreadBps,
      totalExecutableDepthUsd: pred.liquidity.totalExecutableDepthUsd,
      exit1kSlippageBps: exit1k?.slippageBps ?? null,
      maxSafeExitClipUsd: pred.liquidity.maxSafeExitClipUsd,
      resolutionLagStatus: pred.resolutionLag.lagStatus,
      riskScore: pred.risk.score,
      riskLevel: pred.risk.level,
    },
    divergence: {
      perpsSentimentScore,
      predictionConvictionScore,
      sentimentGap,
      divergenceIndex,
      perps_vs_prediction_signal: signal,
      confidence,
      observationScenario: scenarioBySignal[signal],
    },
    decisionDigest: attestation.decisionDigest,
    attestation,
    disclaimer: READ_ONLY_DISCLAIMER,
  };
}

export type ResolvedCompareCandidate =
  | { kind: "PERP"; perp: PerpMarketSnapshot }
  | { kind: "PREDICTION"; prediction: PredictionMarketSnapshot };

export function buildMarketCompareMatrix(
  candidates: ResolvedCompareCandidate[],
  dataSource: DataSourceMode,
  nowMs?: number,
): MarketCompareMatrixReport {
  const effectiveNow = nowMs ?? (dataSource === "fixture_demo" ? FIXTURE_NOW_MS : Date.now());
  const generatedAt = new Date(effectiveNow).toISOString();

  const unsortedEntries: Omit<CompareMatrixEntry, "rank">[] = candidates.map((c) => {
    if (c.kind === "PERP") {
      const a = analyzePerpMarket(c.perp);
      const frictionBps = round2(Math.abs(a.markOracleBasisBps) + Math.abs(a.solanaCrossVenueSpreadBps));
      // Estimate $1k perp impact bps from OI/volume depth proxy
      const depthProxyUsd = Math.max(1, Math.min(a.openInterestUsd, a.volume24hUsd) * 0.02);
      const slippage1kBps = round2(Math.min(5_000, (1_000 / depthProxyUsd) * 10_000));
      const maxSafeClipUsd = round2((depthProxyUsd * SAFE_SLIPPAGE_BUDGET_BPS) / 10_000);
      const liqBonus = Math.min(20, Math.log10(Math.max(10, a.openInterestUsd)) * 2.3);
      const compositeEfficiencyScore = round2(
        Math.max(0, Math.min(100, 80 + liqBonus - a.squeezeRiskScore * 0.85 - Math.min(25, frictionBps * 0.15))),
      );

      return {
        targetId: a.symbol,
        kind: "PERP",
        venue: a.venue,
        label: `${a.symbol} (${a.venue})`,
        headlineMetric: `${a.annualizedFundingAprPct >= 0 ? "+" : ""}${a.annualizedFundingAprPct}% APR · ${a.markOracleBasisBps} bps basis`,
        liquidityUsd: a.openInterestUsd,
        frictionBps,
        slippage1kBps,
        maxSafeClipUsd,
        riskScore: a.squeezeRiskScore,
        riskLevel: a.riskLevel,
        riskFlags: a.riskFlags,
        compositeEfficiencyScore,
      };
    }

    const d = auditPredictionDepth(c.prediction, dataSource, effectiveNow);
    const exit1k = d.slippage.exitYesBids.find((t) => t.clipUsd === 1000);
    const slip1k = exit1k?.fillable ? exit1k.slippageBps : null;
    const frictionBps = round2(d.pricing.bidAskSpreadBps + (slip1k ?? 2_500));
    const liqBonus = Math.min(20, Math.log10(Math.max(10, d.liquidity.totalExecutableDepthUsd)) * 2.5);
    const compositeEfficiencyScore = round2(
      Math.max(0, Math.min(100, 80 + liqBonus - d.risk.score * 0.9 - Math.min(30, frictionBps * 0.05))),
    );

    return {
      targetId: d.market.slug,
      kind: "PREDICTION",
      venue: d.market.venue,
      label: d.market.question.slice(0, 68),
      headlineMetric: `YES ${(d.pricing.midPrice * 100).toFixed(1)}% · Spread ${d.pricing.bidAskSpreadBps} bps`,
      liquidityUsd: d.liquidity.totalExecutableDepthUsd,
      frictionBps,
      slippage1kBps: slip1k,
      maxSafeClipUsd: d.liquidity.maxSafeExitClipUsd,
      riskScore: d.risk.score,
      riskLevel: d.risk.level,
      riskFlags: d.risk.flags,
      compositeEfficiencyScore,
    };
  });

  const ranked: CompareMatrixEntry[] = unsortedEntries
    .sort(
      (a, b) =>
        b.compositeEfficiencyScore - a.compositeEfficiencyScore ||
        a.riskScore - b.riskScore ||
        b.liquidityUsd - a.liquidityUsd,
    )
    .map((item, idx) => ({ rank: idx + 1, ...item }));

  // NO SAFE PICK guard: refuse recommendation when all candidates are HIGH or CRITICAL risk
  const safeCandidates = ranked.filter((r) => r.riskLevel === "LOW" || r.riskLevel === "MEDIUM");
  const noSafePick = safeCandidates.length === 0;
  const best = safeCandidates[0] ?? null;

  const worst = [...ranked].sort((a, b) => b.riskScore - a.riskScore || a.liquidityUsd - b.liquidityUsd)[0];

  const attestation = buildMemoAttestation(
    "compare-matrix",
    ranked.map((r) => r.targetId).join("_").slice(0, 32),
    noSafePick ? "NO_SAFE_PICK" : best!.targetId,
    {
      count: ranked.length,
      noSafePick,
      recommendedPick: best?.targetId ?? null,
      ranking: ranked.map((r) => ({ id: r.targetId, eff: r.compositeEfficiencyScore, risk: r.riskScore })),
    },
  );

  return {
    schemaVersion: "1.0.0",
    generatedAt,
    dataSource,
    count: ranked.length,
    ranked,
    noSafePick,
    recommendedPick: best
      ? {
          targetId: best.targetId,
          kind: best.kind,
          venue: best.venue,
          compositeEfficiencyScore: best.compositeEfficiencyScore,
          rationale: `Highest execution efficiency (${best.compositeEfficiencyScore}/100) with ${best.riskLevel} risk (${best.riskScore}/100) and $${best.liquidityUsd.toLocaleString("en-US")} verified depth.`,
        }
      : null,
    highestRiskWarning: {
      targetId: worst.targetId,
      kind: worst.kind,
      riskScore: worst.riskScore,
      riskLevel: worst.riskLevel,
      summary:
        worst.riskFlags.length > 0
          ? `Flags: ${worst.riskFlags.join(", ")} (friction ${worst.frictionBps} bps).`
          : `Risk score ${worst.riskScore}/100 (${worst.riskLevel}).`,
    },
    comparisonDigest: attestation.decisionDigest,
    attestation,
    disclaimer: READ_ONLY_DISCLAIMER,
  };
}
