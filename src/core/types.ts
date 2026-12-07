// Core domain types and protocol constants for solana-perps-pred-sentinel.
// 100% read-only analytics; holds zero private keys and executes zero trades.

export const SOLANA_MAINNET = "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp";
export const SOLANA_USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
export const MEMO_PROGRAM_ID = "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr";
export const PLACEHOLDER_SOLANA_PAY_TO = "11111111111111111111111111111111";

export const READ_ONLY_DISCLAIMER =
  "Read-only Solana perpetuals & prediction market analytics. Holds zero private keys, executes zero trades, provides no custody, and is not financial, investment, or event-wagering advice.";

export type DataSourceMode = "live" | "fixture_demo" | "fixture_fallback";
export type RiskLevel = "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";

export interface UnsignedMemoInstruction {
  programId: typeof MEMO_PROGRAM_ID;
  keys: [];
  dataUtf8: string;
  dataBase64: string;
  digestSha256: string;
}

export interface SolanaMemoAttestation {
  schema: "solana-perps-pred-memo-v1";
  decisionPayload: Record<string, unknown>;
  decisionDigest: string;
  instruction: UnsignedMemoInstruction;
}

export interface PerpMarketSnapshot {
  symbol: string;
  baseAsset: string;
  venue: string;
  solanaMint: string | null;
  markPriceUsd: number;
  oraclePriceUsd: number;
  solanaRefPriceUsd: number | null;
  fundingRateHourly: number;
  fundingIntervalHours: number;
  openInterestUsd: number;
  volume24hUsd: number;
  change24hPct: number;
}

export type CrowdingSide = "LONG_CROWDED" | "SHORT_CROWDED" | "BALANCED";
export type CarryRegime = "CASH_AND_CARRY_SHORT_PERP" | "REVERSE_CARRY_LONG_PERP" | "NEUTRAL";

export interface PerpAnalyticsItem {
  symbol: string;
  baseAsset: string;
  venue: string;
  solanaMint: string | null;
  markPriceUsd: number;
  oraclePriceUsd: number;
  solanaRefPriceUsd: number | null;
  fundingRateHourlyPct: number;
  annualizedFundingAprPct: number;
  absCarryAprPct: number;
  markOracleBasisBps: number;
  solanaCrossVenueSpreadBps: number;
  openInterestUsd: number;
  volume24hUsd: number;
  oiToVolumeRatio: number;
  estimatedLongRatioPct: number;
  crowdingSide: CrowdingSide;
  carryRegime: CarryRegime;
  change24hPct: number;
  squeezeRiskScore: number;
  riskLevel: RiskLevel;
  riskFlags: string[];
}

export interface PerpsFundingRadarReport {
  schemaVersion: "1.0.0";
  generatedAt: string;
  dataSource: DataSourceMode;
  summary: {
    totalMarketsScanned: number;
    matchedCount: number;
    longCrowdedCount: number;
    shortCrowdedCount: number;
    highSqueezeRiskCount: number;
    topAbsCarryAprPct: number;
    maxAbsBasisBps: number;
  };
  items: PerpAnalyticsItem[];
  topCarryOpportunities: Array<{
    symbol: string;
    venue: string;
    carryRegime: CarryRegime;
    annualizedFundingAprPct: number;
    markOracleBasisBps: number;
    squeezeRiskScore: number;
    riskLevel: RiskLevel;
  }>;
  decisionDigest: string;
  attestation: SolanaMemoAttestation;
  disclaimer: string;
}

export interface OrderbookLevel {
  price: number; // 0..1 probability dollars
  sizeShares: number; // outcome shares
}

export type RelatedAsset = "SOL" | "BTC" | "ETH" | "MACRO" | "OTHER";
export type ImpliedDirection = "BULLISH" | "BEARISH" | "NEUTRAL";

export interface PredictionMarketSnapshot {
  marketId: string;
  slug: string;
  venue: "Polymarket" | "Kalshi";
  question: string;
  category: string;
  relatedAsset: RelatedAsset;
  impliedDirection: ImpliedDirection;
  yesPrice: number;
  noPrice: number;
  endDateIso: string;
  reportedLiquidityUsd: number;
  volume24hUsd: number;
  clobTokenId: string | null;
  bids: OrderbookLevel[]; // sorted best-to-worst (descending price)
  asks: OrderbookLevel[]; // sorted best-to-worst (ascending price)
}

export interface SlippageTierResult {
  clipUsd: 100 | 1000 | 5000;
  filledUsd: number;
  filledShares: number;
  vwapPrice: number | null;
  slippageBps: number | null;
  slippagePct: number | null;
  fillable: boolean;
}

export type ResolutionLagStatus =
  | "PAST_END_DATE_UNRESOLVED"
  | "CONVERGED_LAGGING_SETTLEMENT"
  | "NEAR_CERTAINTY_TAIL_RISK"
  | "ACTIVE_DISCOVERY";

export interface ResolutionLagInfo {
  isNearConvergence: boolean;
  isPastEndDate: boolean;
  hoursToResolution: number | null;
  lagStatus: ResolutionLagStatus;
  annualizedLockupDragPct: number;
  advisory: string;
}

export interface PredictionDepthReport {
  schemaVersion: "1.0.0";
  generatedAt: string;
  dataSource: DataSourceMode;
  market: {
    marketId: string;
    slug: string;
    venue: "Polymarket" | "Kalshi";
    question: string;
    category: string;
    relatedAsset: RelatedAsset;
    impliedDirection: ImpliedDirection;
    endDateIso: string;
    clobTokenId: string | null;
  };
  pricing: {
    headlineYesProb: number;
    headlineNoProb: number;
    bestBid: number | null;
    bestAsk: number | null;
    midPrice: number;
    impliedProbDeviationBps: number;
    bidAskSpreadBps: number;
  };
  liquidity: {
    reportedLiquidityUsd: number;
    volume24hUsd: number;
    executableBidDepthUsd: number;
    executableAskDepthUsd: number;
    totalExecutableDepthUsd: number;
    paperVsRealRatio: number;
    maxSafeExitClipUsd: number;
    maxSafeEntryClipUsd: number;
  };
  slippage: {
    exitYesBids: SlippageTierResult[];
    entryYesAsks: SlippageTierResult[];
  };
  resolutionLag: ResolutionLagInfo;
  risk: {
    score: number;
    level: RiskLevel;
    flags: string[];
  };
  decisionDigest: string;
  attestation: SolanaMemoAttestation;
  disclaimer: string;
}

export type DivergenceSignal =
  | "PERPS_EUPHORIC_VS_PREDICTION_SKEPTICAL"
  | "PERPS_PANIC_SHORT_VS_PREDICTION_RESILIENT"
  | "ALIGNED_BULLISH"
  | "ALIGNED_BEARISH"
  | "NEUTRAL_EQUILIBRIUM"
  | "LOW_CONFIDENCE_THIN_BOOK";

export interface CrossMarketDivergenceReport {
  schemaVersion: "1.0.0";
  generatedAt: string;
  dataSource: DataSourceMode;
  asset: "SOL" | "BTC" | "ETH";
  perpsLeg: PerpAnalyticsItem;
  predictionLeg: {
    marketId: string;
    slug: string;
    venue: "Polymarket" | "Kalshi";
    question: string;
    impliedDirection: ImpliedDirection;
    rawYesProb: number;
    assetBullishImpliedProb: number;
    bidAskSpreadBps: number;
    totalExecutableDepthUsd: number;
    exit1kSlippageBps: number | null;
    maxSafeExitClipUsd: number;
    resolutionLagStatus: ResolutionLagStatus;
    riskScore: number;
    riskLevel: RiskLevel;
  };
  divergence: {
    perpsSentimentScore: number; // -100..+100
    predictionConvictionScore: number; // -100..+100
    sentimentGap: number; // perpsSentimentScore - predictionConvictionScore (-200..+200)
    divergenceIndex: number; // 0..100 normalized intensity
    perps_vs_prediction_signal: DivergenceSignal;
    confidence: "HIGH" | "MEDIUM" | "LOW";
    observationScenario: {
      regimeSummary: string;
      perpObservation: string;
      predictionObservation: string;
      invalidationTriggers: string[];
    };
  };
  decisionDigest: string;
  attestation: SolanaMemoAttestation;
  disclaimer: string;
}

export interface CompareMatrixEntry {
  rank: number;
  targetId: string;
  kind: "PERP" | "PREDICTION";
  venue: string;
  label: string;
  headlineMetric: string;
  liquidityUsd: number;
  frictionBps: number; // abs basis + cross-venue spread for Perp; bidAskSpread + $1k slippage for Prediction
  slippage1kBps: number | null;
  maxSafeClipUsd: number;
  riskScore: number;
  riskLevel: RiskLevel;
  riskFlags: string[];
  compositeEfficiencyScore: number; // 0..100 higher is cleaner/safer
}

export interface MarketCompareMatrixReport {
  schemaVersion: "1.0.0";
  generatedAt: string;
  dataSource: DataSourceMode;
  count: number;
  ranked: CompareMatrixEntry[];
  noSafePick: boolean;
  recommendedPick: {
    targetId: string;
    kind: "PERP" | "PREDICTION";
    venue: string;
    compositeEfficiencyScore: number;
    rationale: string;
  } | null;
  highestRiskWarning: {
    targetId: string;
    kind: "PERP" | "PREDICTION";
    riskScore: number;
    riskLevel: RiskLevel;
    summary: string;
  };
  comparisonDigest: string;
  attestation: SolanaMemoAttestation;
  disclaimer: string;
}
