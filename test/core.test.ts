import { beforeEach, describe, expect, it } from "vitest";
import {
  analyzePerpMarket,
  auditPredictionDepth,
  buildMarketCompareMatrix,
  buildPerpsFundingRadar,
  computeCrossMarketDivergence,
  computeMaxSafeClipUsd,
  SAFE_SLIPPAGE_BUDGET_BPS,
  walkOrderbookUsd,
} from "../src/core/analytics";
import {
  createFixtureFetch,
  FIXTURE_NOW_MS,
  FIXTURE_PERPS,
  FIXTURE_PREDICTIONS,
} from "../src/core/fixtures";
import { buildMemoAttestation, canonicalJson, sha256Hex } from "../src/core/memo";
import {
  clearPerpsCache,
  fetchSolanaPerps,
  resolvePerpMarket,
  validateMarketQuery,
} from "../src/core/perps";
import {
  classifyQuestionAssetAndDirection,
  clearPredictionCache,
  fetchPredictionCatalog,
  hydratePredictionOrderbook,
  normalizeOrderbookLevels,
} from "../src/core/prediction";
import { MEMO_PROGRAM_ID, SOLANA_USDC_MINT } from "../src/core/types";
import { isValidSolanaAddress, usdToAtomic } from "../src/x402";

beforeEach(() => {
  clearPerpsCache();
  clearPredictionCache();
});

describe("Core Quantitative Math, Microstructure, Fallbacks & Solana Memo v2", () => {
  it("1. canonicalJson & sha256Hex produce key-order-invariant deterministic digests", () => {
    const a = { b: 2, a: [1, { y: "ok", x: true, z: undefined }] };
    const b = { a: [1, { x: true, y: "ok" }], b: 2 };
    expect(canonicalJson(a)).toBe(canonicalJson(b));
    expect(sha256Hex(a)).toBe(sha256Hex(b));
    expect(sha256Hex(a)).toMatch(/^[0-9a-f]{64}$/);
  });

  it("2. buildMemoAttestation emits unsigned Solana Memo v2 instruction with keys: [] and matching base64", () => {
    const att = buildMemoAttestation("cross-div", "SOL-PERP", "PERPS_EUPHORIC", { apr: 59.57, prob: 0.28 });
    expect(att.schema).toBe("solana-perps-pred-memo-v1");
    expect(att.instruction.programId).toBe(MEMO_PROGRAM_ID);
    expect(att.instruction.keys).toEqual([]);
    expect(att.instruction.digestSha256).toBe(att.decisionDigest);
    expect(att.instruction.dataUtf8).toContain(`sol-perps-pred:v1:cross-div:SOL-PERP:PERPS_EUPHORIC:${att.decisionDigest}`);
    expect(atob(att.instruction.dataBase64)).toBe(att.instruction.dataUtf8);
  });

  it("3. isValidSolanaAddress validates Base58 pubkeys and rejects EVM or invalid Base58 chars", () => {
    expect(isValidSolanaAddress("BZzBzvG71psSKW9GHovEQvdhoF6hRNVJe6yWEyjYP1k3")).toBe(true);
    expect(isValidSolanaAddress(SOLANA_USDC_MINT)).toBe(true);
    expect(isValidSolanaAddress(MEMO_PROGRAM_ID)).toBe(true);
    expect(isValidSolanaAddress("0xdd816c84e34e1a4d28480ddd751224abc19be6c9")).toBe(false);
    expect(isValidSolanaAddress("0OIlInvalidBase58Characters111111111111111")).toBe(false);
    expect(isValidSolanaAddress("short")).toBe(false);
    expect(isValidSolanaAddress(undefined)).toBe(false);
  });

  it("4. usdToAtomic converts decimal USD prices to exact 6-decimal USDC atomic strings", () => {
    expect(usdToAtomic("0.01")).toBe("10000");
    expect(usdToAtomic("$0.02")).toBe("20000");
    expect(usdToAtomic("1.234567")).toBe("1234567");
    expect(usdToAtomic("0.005")).toBe("5000");
  });

  it("5. validateMarketQuery blocks SSRF URLs, private IPs, path traversal, and oversize strings", () => {
    expect(validateMarketQuery("  SOL-PERP  ")).toBe("SOL-PERP");
    expect(validateMarketQuery("sol-above-80-dec")).toBe("sol-above-80-dec");
    for (const malicious of [
      "",
      "   ",
      "https://169.254.169.254/latest/meta-data",
      "http://127.0.0.1:8080/admin",
      "localhost:3000",
      "../etc/passwd",
      "sol-perp?admin=1",
      "sol#frag",
      "user@internal",
      "A".repeat(97),
    ]) {
      expect(() => validateMarketQuery(malicious), malicious).toThrow();
    }
  });

  it("6. analyzePerpMarket computes funding APR, Mark-Oracle basis, crowding & monotonic squeeze scores", () => {
    const bySym = Object.fromEntries(FIXTURE_PERPS.map((p) => [p.symbol, analyzePerpMarket(p)]));
    expect(bySym["SOL-PERP"].annualizedFundingAprPct).toBeCloseTo(59.57, 2);
    expect(bySym["SOL-PERP"].markOracleBasisBps).toBeCloseTo(42.76, 1);
    expect(bySym["SOL-PERP"].crowdingSide).toBe("LONG_CROWDED");
    expect(bySym["SOL-PERP"].carryRegime).toBe("CASH_AND_CARRY_SHORT_PERP");

    expect(bySym["BTC-PERP"].annualizedFundingAprPct).toBeCloseTo(-36.79, 2);
    expect(bySym["BTC-PERP"].crowdingSide).toBe("SHORT_CROWDED");
    expect(bySym["BTC-PERP"].carryRegime).toBe("REVERSE_CARRY_LONG_PERP");

    expect(bySym["ETH-PERP"].crowdingSide).toBe("BALANCED");
    expect(bySym["TRAP-PERP"].riskLevel).toBe("CRITICAL");
    expect(bySym["TRAP-PERP"].riskFlags).toEqual(
      expect.arrayContaining(["EXTREME_POSITIVE_FUNDING", "BASIS_DISLOCATION", "THIN_PERP_LIQUIDITY"]),
    );

    expect(bySym["ETH-PERP"].squeezeRiskScore).toBeLessThan(bySym["SOL-PERP"].squeezeRiskScore);
    expect(bySym["SOL-PERP"].squeezeRiskScore).toBeLessThan(bySym["WIF-PERP"].squeezeRiskScore);
    expect(bySym["WIF-PERP"].squeezeRiskScore).toBeLessThan(bySym["TRAP-PERP"].squeezeRiskScore);
  });

  it("7. buildPerpsFundingRadar filters by symbol and minAbsFundingApr, excluding CRITICAL traps from topCarry", () => {
    const full = buildPerpsFundingRadar(FIXTURE_PERPS, "fixture_demo", { minAbsFundingApr: 25 });
    expect(full.items.every((i) => i.absCarryAprPct >= 25)).toBe(true);
    expect(full.topCarryOpportunities.some((o) => o.symbol === "TRAP-PERP")).toBe(false);
    expect(full.topCarryOpportunities.some((o) => o.symbol === "SOL-PERP")).toBe(true);

    const empty = buildPerpsFundingRadar(FIXTURE_PERPS, "fixture_demo", { symbolFilter: "NONEXISTENT" });
    expect(empty.items).toEqual([]);
    expect(empty.summary.matchedCount).toBe(0);
  });

  it("8. fetchSolanaPerps cascades cleanly: Drift -> Bybit+Jupiter -> CoinGecko -> 429 fixture_fallback", async () => {
    // (a) Primary Drift + Jupiter
    const liveDrift = await fetchSolanaPerps({}, createFixtureFetch());
    expect(liveDrift.dataSource).toBe("live");
    expect(liveDrift.markets[0].venue).toBe("Drift Protocol");
    expect(resolvePerpMarket("sol", liveDrift.markets)?.symbol).toBe("SOL-PERP");

    // (b) Drift 503 -> falls over to Bybit + Jupiter Perps live
    clearPerpsCache();
    const baseMock = createFixtureFetch();
    const driftDown = (async (input: string | URL | Request, init?: RequestInit) => {
      const u = String(input);
      if (u.includes("data.api.drift.trade")) return new Response("unavailable", { status: 503 });
      return baseMock(input, init);
    }) as typeof fetch;
    const bybitRes = await fetchSolanaPerps({}, driftDown);
    expect(bybitRes.dataSource).toBe("live");
    expect(bybitRes.markets.find((m) => m.symbol === "SOL-PERP")?.venue).toContain("Jupiter Perps");

    // (c) Drift + Bybit 429 -> falls over to CoinGecko Derivatives
    clearPerpsCache();
    const cgFallback = (async (input: string | URL | Request, init?: RequestInit) => {
      const u = String(input);
      if (u.includes("drift.trade") || u.includes("bybit.com")) return new Response("rate limit", { status: 429 });
      if (u.includes("api.coingecko.com/api/v3/derivatives")) {
        return Response.json([
          {
            market: "Binance (Futures)",
            index_id: "SOL",
            contract_type: "perpetual",
            price: "63.20",
            index: 63.1,
            funding_rate: 0.012,
            open_interest: 400_000_000,
            volume_24h: 900_000_000,
            price_percentage_change_24h: 11.2,
          },
        ]);
      }
      return baseMock(input, init);
    }) as typeof fetch;
    const cgRes = await fetchSolanaPerps({}, cgFallback);
    expect(cgRes.dataSource).toBe("live");
    expect(cgRes.markets[0].symbol).toBe("SOL-PERP");

    // (d) Total outage / 429 across all upstreams -> graceful fixture_fallback
    clearPerpsCache();
    const all429 = (async () => new Response("too many requests", { status: 429 })) as typeof fetch;
    const fallback = await fetchSolanaPerps({}, all429);
    expect(fallback.dataSource).toBe("fixture_fallback");
    expect(fallback.markets.length).toBeGreaterThanOrEqual(5);
  });

  it("9. normalizeOrderbookLevels fixes inverted Polymarket wire sorting (ascending bids / descending asks)", () => {
    const { bids, asks } = normalizeOrderbookLevels(
      [
        { price: 0.01, sizeShares: 5000 },
        { price: 0.48, sizeShares: 1200 },
        { price: 0.45, sizeShares: 800 },
      ],
      [
        { price: 0.99, sizeShares: 9000 },
        { price: 0.52, sizeShares: 1000 },
        { price: 0.55, sizeShares: 700 },
      ],
    );
    expect(bids.map((b) => b.price)).toEqual([0.48, 0.45, 0.01]);
    expect(asks.map((a) => a.price)).toEqual([0.52, 0.55, 0.99]);
  });

  it("10. walkOrderbookUsd computes exact multi-level VWAP & bps slippage and flags unfillable clips", () => {
    const bids = [
      { price: 0.5, sizeShares: 1000 }, // $500
      { price: 0.48, sizeShares: 2000 }, // $960 (total $1,460)
    ];
    const mid = 0.505;
    const t100 = walkOrderbookUsd(bids, mid, "EXIT_BID", 100);
    expect(t100.fillable).toBe(true);
    expect(t100.vwapPrice).toBe(0.5);
    expect(t100.slippageBps).toBeCloseTo(((0.505 - 0.5) / 0.505) * 10_000, 1);

    const t1000 = walkOrderbookUsd(bids, mid, "EXIT_BID", 1000);
    expect(t1000.fillable).toBe(true);
    // $500 @ 0.50 (1000 sh) + $500 @ 0.48 (1041.6667 sh) => 2041.6667 sh => VWAP = 1000 / 2041.6667 = 0.4898
    expect(t1000.vwapPrice).toBeCloseTo(0.4898, 4);
    expect(t1000.slippageBps!).toBeGreaterThan(t100.slippageBps!);

    const t5000 = walkOrderbookUsd(bids, mid, "EXIT_BID", 5000);
    expect(t5000.fillable).toBe(false);
    expect(t5000.filledUsd).toBe(1460);
  });

  it("11. computeMaxSafeClipUsd solves exact piecewise-linear safe notional within 150 bps budget", () => {
    const bids = [
      { price: 0.5, sizeShares: 2000 }, // $1,000 @ 99 bps below 0.505 mid (within 150 bps)
      { price: 0.48, sizeShares: 5000 }, // $2,400 @ 495 bps below mid (crosses 150 bps boundary)
    ];
    const mid = 0.505;
    const safeUsd = computeMaxSafeClipUsd(bids, mid, "EXIT_BID", SAFE_SLIPPAGE_BUDGET_BPS);
    expect(safeUsd).toBeGreaterThan(1000);
    expect(safeUsd).toBeLessThan(3400);

    // Verify VWAP at solved boundary matches target limitVwap = 0.505 * (1 - 0.015) = 0.497425
    const extraUsd = safeUsd - 1000;
    const totalShares = 2000 + extraUsd / 0.48;
    const achievedVwap = safeUsd / totalShares;
    expect(achievedVwap).toBeCloseTo(mid * (1 - SAFE_SLIPPAGE_BUDGET_BPS / 10_000), 4);
  });

  it("12. auditPredictionDepth catches Paper-vs-Real Liquidity Illusion on thin-meme-pred-trap", () => {
    const trap = FIXTURE_PREDICTIONS.find((m) => m.slug === "thin-meme-pred-trap")!;
    const report = auditPredictionDepth(trap, "fixture_demo", FIXTURE_NOW_MS);
    expect(report.liquidity.totalExecutableDepthUsd).toBeLessThan(500);
    expect(report.liquidity.paperVsRealRatio).toBeGreaterThan(350);
    expect(report.risk.level).toBe("CRITICAL");
    expect(report.risk.flags).toEqual(
      expect.arrayContaining(["THIN_CLOB_DEPTH", "UNFILLABLE_5K_EXIT", "PAPER_LIQUIDITY_ILLUSION"]),
    );
  });

  it("13. auditPredictionDepth flags PAST_END_DATE_UNRESOLVED and CONVERGED_LAGGING_SETTLEMENT", () => {
    const pastLag = FIXTURE_PREDICTIONS.find((m) => m.slug === "sol-etf-lag-trap")!;
    const r1 = auditPredictionDepth(pastLag, "fixture_demo", FIXTURE_NOW_MS);
    expect(r1.resolutionLag.isPastEndDate).toBe(true);
    expect(r1.resolutionLag.lagStatus).toBe("PAST_END_DATE_UNRESOLVED");
    expect(r1.risk.flags).toContain("PAST_END_DATE_SETTLEMENT_LAG");

    // Near-expiry (>=0.95 within 24h) before endDate => CONVERGED_LAGGING_SETTLEMENT
    const preExpiryMs = Date.parse("2026-11-30T12:00:00.000Z");
    const r2 = auditPredictionDepth(pastLag, "fixture_demo", preExpiryMs);
    expect(r2.resolutionLag.lagStatus).toBe("CONVERGED_LAGGING_SETTLEMENT");
    expect(r2.risk.flags).toContain("CONVERGENCE_LOCKUP_RISK");
  });

  it("14. fetchPredictionCatalog & hydratePredictionOrderbook parse live Polymarket & Kalshi books", async () => {
    const f = createFixtureFetch();
    const cat = await fetchPredictionCatalog({}, f);
    expect(cat.dataSource).toBe("live");

    const polyMkt = cat.markets.find((m) => m.venue === "Polymarket")!;
    const hydratedPoly = await hydratePredictionOrderbook(polyMkt, {}, f);
    expect(hydratedPoly.bookLive).toBe(true);
    // Ensures wire-inverted Polymarket levels were sorted best-first
    expect(hydratedPoly.market.bids[0].price).toBeGreaterThan(hydratedPoly.market.bids[1].price);
    expect(hydratedPoly.market.asks[0].price).toBeLessThan(hydratedPoly.market.asks[1].price);

    const kalshiMkt = cat.markets.find((m) => m.venue === "Kalshi")!;
    const hydratedKalshi = await hydratePredictionOrderbook(kalshiMkt, {}, f);
    expect(hydratedKalshi.bookLive).toBe(true);
    expect(hydratedKalshi.market.asks[0].price).toBeCloseTo(0.542, 3);
  });

  it("15. classifyQuestionAssetAndDirection identifies SOL/BTC/ETH/MACRO and bullish/bearish polarity", () => {
    expect(classifyQuestionAssetAndDirection("Will Solana reach $120 in 2027?")).toEqual({
      relatedAsset: "SOL",
      impliedDirection: "BULLISH",
    });
    expect(classifyQuestionAssetAndDirection("Will Bitcoin dip below $35,000 before June?")).toEqual({
      relatedAsset: "BTC",
      impliedDirection: "BEARISH",
    });
    expect(classifyQuestionAssetAndDirection("Will Fed cut rates at FOMC?")).toMatchObject({
      relatedAsset: "MACRO",
    });
  });

  it("16. computeCrossMarketDivergence detects PERPS_EUPHORIC_VS_PREDICTION_SKEPTICAL on SOL", () => {
    const solPerp = FIXTURE_PERPS.find((p) => p.symbol === "SOL-PERP")!;
    const solPred = FIXTURE_PREDICTIONS.find((m) => m.slug === "sol-above-80-dec")!;
    const d = computeCrossMarketDivergence(solPerp, solPred, "fixture_demo", FIXTURE_NOW_MS);
    expect(d.divergence.perps_vs_prediction_signal).toBe("PERPS_EUPHORIC_VS_PREDICTION_SKEPTICAL");
    expect(d.divergence.perpsSentimentScore).toBeGreaterThan(50);
    expect(d.divergence.predictionConvictionScore).toBeLessThan(0);
    expect(d.divergence.confidence).toBe("HIGH");
    expect(d.attestation.instruction.programId).toBe(MEMO_PROGRAM_ID);
  });

  it("17. computeCrossMarketDivergence detects PERPS_PANIC_SHORT_VS_PREDICTION_RESILIENT on BTC & flips BEARISH polarity", () => {
    const btcPerp = FIXTURE_PERPS.find((p) => p.symbol === "BTC-PERP")!;
    const btcPred = FIXTURE_PREDICTIONS.find((m) => m.slug === "btc-reclaim-55k-q1")!;
    const d = computeCrossMarketDivergence(btcPerp, btcPred, "fixture_demo", FIXTURE_NOW_MS);
    expect(d.divergence.perps_vs_prediction_signal).toBe("PERPS_PANIC_SHORT_VS_PREDICTION_RESILIENT");
    expect(d.divergence.sentimentGap).toBeLessThan(-45);

    // Bearish contract with 0.30 YES ("BTC dip below $35k?") => 0.70 bullish implied prob!
    const bearishContract = { ...btcPred, impliedDirection: "BEARISH" as const, bids: [{ price: 0.29, sizeShares: 40_000 }], asks: [{ price: 0.31, sizeShares: 40_000 }] };
    const flipped = computeCrossMarketDivergence(btcPerp, bearishContract, "fixture_demo", FIXTURE_NOW_MS);
    expect(flipped.predictionLeg.assetBullishImpliedProb).toBeCloseTo(0.7, 3);
  });

  it("18. computeCrossMarketDivergence downgrades signal to LOW_CONFIDENCE_THIN_BOOK on thin books", () => {
    const solPerp = FIXTURE_PERPS.find((p) => p.symbol === "SOL-PERP")!;
    const thinPred = FIXTURE_PREDICTIONS.find((m) => m.slug === "thin-meme-pred-trap")!;
    const d = computeCrossMarketDivergence(solPerp, thinPred, "fixture_demo", FIXTURE_NOW_MS);
    expect(d.divergence.perps_vs_prediction_signal).toBe("LOW_CONFIDENCE_THIN_BOOK");
    expect(d.divergence.confidence).toBe("LOW");
  });

  it("19. buildMarketCompareMatrix ranks mixed Perps & Prediction candidates cleanly", () => {
    const matrix = buildMarketCompareMatrix(
      [
        { kind: "PERP", perp: FIXTURE_PERPS[0] }, // SOL-PERP
        { kind: "PERP", perp: FIXTURE_PERPS[2] }, // ETH-PERP
        { kind: "PREDICTION", prediction: FIXTURE_PREDICTIONS[0] }, // sol-above-80-dec
        { kind: "PREDICTION", prediction: FIXTURE_PREDICTIONS[4] }, // thin-meme-pred-trap
      ],
      "fixture_demo",
      FIXTURE_NOW_MS,
    );
    expect(matrix.count).toBe(4);
    expect(matrix.noSafePick).toBe(false);
    expect(matrix.recommendedPick?.targetId).toBe("ETH-PERP");
    expect(matrix.highestRiskWarning.targetId).toBe("thin-meme-pred-trap");
  });

  it("20. buildMarketCompareMatrix triggers NO SAFE PICK when all candidates are HIGH or CRITICAL risk", () => {
    const unsafe = buildMarketCompareMatrix(
      [
        { kind: "PERP", perp: FIXTURE_PERPS.find((p) => p.symbol === "WIF-PERP")! }, // HIGH
        { kind: "PERP", perp: FIXTURE_PERPS.find((p) => p.symbol === "TRAP-PERP")! }, // CRITICAL
        { kind: "PREDICTION", prediction: FIXTURE_PREDICTIONS.find((m) => m.slug === "thin-meme-pred-trap")! }, // CRITICAL
      ],
      "fixture_demo",
      FIXTURE_NOW_MS,
    );
    expect(unsafe.noSafePick).toBe(true);
    expect(unsafe.recommendedPick).toBeNull();
    expect(unsafe.attestation.instruction.dataUtf8).toContain("NO_SAFE_PICK");
  });
});
