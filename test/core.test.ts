import { beforeEach, describe, expect, it } from "vitest";
import {
  analyzePerpMarket,
  auditPredictionDepth,
  buildMarketCompareMatrix,
  buildPerpsFundingRadar,
  buildPerpsPreTradeRiskGuard,
  computeCrossMarketDivergence,
  computeMaxSafeClipUsd,
  computeRecommendedMaxLeverage,
  SAFE_SLIPPAGE_BUDGET_BPS,
  walkOrderbookUsd,
} from "../src/core/analytics";
import {
  createFixtureFetch,
  FIXTURE_NOW_MS,
  FIXTURE_ONCHAIN_SNAPSHOT,
  FIXTURE_PERPS,
  FIXTURE_PREDICTIONS,
} from "../src/core/fixtures";
import { buildMemoAttestation, canonicalJson, sha256Hex } from "../src/core/memo";
import {
  clearOnchainCache,
  DEFAULT_SOLANA_RPC_ENDPOINTS,
  decodeBase58,
  decodeCustodyAccount,
  decodeJlpPoolAccount,
  decodeSplTokenVaultBalance,
  encodeBase58,
  encodeCustodyAccountBase64,
  encodeJlpPoolAccountBase64,
  encodeSplTokenVaultBase64,
  fetchSolanaOnchainHealth,
  MAX_ACCOUNTS_PER_RPC_CALL,
  ONCHAIN_CACHE_TTL_MS,
  redactRpcEndpoint,
  RPC_CALL_TIMEOUT_MS,
  RPC_TOTAL_DEADLINE_MS,
} from "../src/core/onchain";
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
import {
  DRIFT_V2_PROGRAM_ID,
  JUPITER_JLP_POOL_ADDRESS,
  JUPITER_PERPS_PROGRAM_ID,
  MEMO_PROGRAM_ID,
  SOLANA_USDC_MINT,
} from "../src/core/types";
import { isValidSolanaAddress, usdToAtomic } from "../src/x402";

beforeEach(() => {
  clearPerpsCache();
  clearPredictionCache();
  clearOnchainCache();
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

    // (c2) Drift + Bybit + CoinGecko down, Jupiter Perps alive -> Solana-native live tier
    clearPerpsCache();
    const jupOnly = (async (input: string | URL | Request, init?: RequestInit) => {
      const u = String(input);
      if (u.includes("drift.trade") || u.includes("bybit.com") || u.includes("api.coingecko.com")) {
        return new Response("blocked", { status: 403 });
      }
      return baseMock(input, init);
    }) as typeof fetch;
    const jupRes = await fetchSolanaPerps({}, jupOnly);
    expect(jupRes.dataSource).toBe("live");
    expect(jupRes.markets.find((m) => m.symbol === "SOL-PERP")?.venue).toContain("Jupiter Perps");
    expect(jupRes.markets.every((m) => m.fundingRateHourly === 0)).toBe(true);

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

  it("21. decodes Anchor JLP Pool u128 AUM, Custody headers & SPL Token vaults and rejects corrupt bytes", () => {
    for (const pk of [
      "11111111111111111111111111111111",
      JUPITER_JLP_POOL_ADDRESS,
      JUPITER_PERPS_PROGRAM_ID,
      DRIFT_V2_PROGRAM_ID,
      SOLANA_USDC_MINT,
    ]) {
      expect(encodeBase58(decodeBase58(pk, 32))).toBe(pk);
    }

    const custAddrs = FIXTURE_ONCHAIN_SNAPSHOT.jlpPool.custodies.map((c) => c.address);
    const poolB64 = encodeJlpPoolAccountBase64({
      name: "Pool",
      custodyAddresses: custAddrs,
      aumUsdRaw: 580_849_897_380_000n,
    });
    const decodedPool = decodeJlpPoolAccount(poolB64);
    expect(decodedPool.name).toBe("Pool");
    expect(decodedPool.custodyCount).toBe(6);
    expect(decodedPool.custodyAddresses).toEqual(custAddrs);
    expect(decodedPool.aumUsd).toBe(580_849_897.38);

    // Also test full u128 high-word decoding (> 2^64 micro-USD)
    const hugeRaw = (1n << 64n) + 500_000_000n;
    const hugePool = decodeJlpPoolAccount(
      encodeJlpPoolAccountBase64({ name: "Pool", custodyAddresses: [custAddrs[0]], aumUsdRaw: hugeRaw }),
    );
    expect(hugePool.aumUsdRaw).toBe(hugeRaw.toString());
    expect(hugePool.aumUsd).toBeGreaterThan(1e13);

    // Custody header verification + spoofed pool detection
    const solCust = FIXTURE_ONCHAIN_SNAPSHOT.jlpPool.custodies[0];
    const validCust = decodeCustodyAccount(
      solCust.address,
      encodeCustodyAccountBase64({
        poolAddress: JUPITER_JLP_POOL_ADDRESS,
        mint: solCust.mint,
        tokenAccount: solCust.tokenAccount,
        decimals: 9,
        isStable: false,
      }),
      solCust.lamports,
    );
    expect(validCust.symbol).toBe("SOL");
    expect(validCust.poolVerified).toBe(true);
    expect(validCust.decimals).toBe(9);
    expect(validCust.isStable).toBe(false);

    const spoofedCust = decodeCustodyAccount(
      solCust.address,
      encodeCustodyAccountBase64({
        poolAddress: "11111111111111111111111111111111",
        mint: solCust.mint,
        tokenAccount: solCust.tokenAccount,
        decimals: 9,
        isStable: false,
      }),
    );
    expect(spoofedCust.poolVerified).toBe(false);

    // SPL Token Vault balance + mint verification
    const usdcCust = FIXTURE_ONCHAIN_SNAPSHOT.jlpPool.custodies[3];
    const vaultOk = decodeSplTokenVaultBalance(
      encodeSplTokenVaultBase64({ mint: usdcCust.mint, rawAmount: 97_657_376_388_700n }),
      6,
      usdcCust.mint,
    );
    expect(vaultOk.vaultMintVerified).toBe(true);
    expect(vaultOk.uiAmount).toBe(97_657_376.3887);

    const vaultWrongMint = decodeSplTokenVaultBalance(
      encodeSplTokenVaultBase64({ mint: solCust.mint, rawAmount: 1_000_000n }),
      6,
      usdcCust.mint,
    );
    expect(vaultWrongMint.vaultMintVerified).toBe(false);

    // Truncated / malformed binary account buffers & bad 8B Anchor discriminators must fail cleanly
    expect(() => decodeJlpPoolAccount(new Uint8Array(16))).toThrow();
    expect(() => decodeCustodyAccount(solCust.address, new Uint8Array(64))).toThrow();
    expect(() => decodeSplTokenVaultBalance(new Uint8Array(40), 6)).toThrow();

    const badPoolBuf = new Uint8Array(64);
    badPoolBuf.set([0xde, 0xad, 0xbe, 0xef, 0x00, 0x00, 0x00, 0x00], 0);
    expect(() => decodeJlpPoolAccount(badPoolBuf)).toThrow(/discriminator/i);

    const badCustBuf = new Uint8Array(128);
    badCustBuf.set([0xde, 0xad, 0xbe, 0xef, 0x00, 0x00, 0x00, 0x00], 0);
    expect(() => decodeCustodyAccount(solCust.address, badCustBuf)).toThrow(/discriminator/i);
  });

  it("22. fetchSolanaOnchainHealth verifies live RPC, fails over to backup RPC & fails closed on outage or bad program state", async () => {
    const baseRpcMock = createFixtureFetch();

    // (a) Primary RPC healthy
    const healthy = await fetchSolanaOnchainHealth({}, baseRpcMock);
    expect(healthy.dataSource).toBe("live");
    expect(healthy.l1Status).toBe("HEALTHY");
    expect(healthy.preTradeGate).toBe("SAFE");
    expect(healthy.degraded).toBe(false);
    expect(healthy.failClosed).toBe(false);
    expect(healthy.rpc.fallbackUsed).toBe(false);
    expect(healthy.jlpPool.aumUsd).toBe(580_849_897.38);
    expect(healthy.jlpPool.custodies).toHaveLength(6);
    expect(healthy.programs.every((p) => p.executable)).toBe(true);

    // Summary-only mode shares healthy edge cache without re-fetching
    const mustNotRefetch = (async () => {
      throw new Error("should hit 20s healthy on-chain cache");
    }) as unknown as typeof fetch;
    const summaryOnly = await fetchSolanaOnchainHealth({ includeCustodies: false }, mustNotRefetch);
    expect(summaryOnly.jlpPool.custodyCount).toBe(6);
    expect(summaryOnly.jlpPool.custodies).toEqual([]);

    // (b) Primary RPC fails (503) -> automatically fails over to backup RPC
    clearOnchainCache();
    const primaryDown = (async (input: string | URL | Request, init?: RequestInit) => {
      const u = String(input);
      if (u.includes("solana-rpc.publicnode.com")) {
        return new Response("gateway timeout", { status: 503 });
      }
      return baseRpcMock(input, init);
    }) as typeof fetch;
    const failoverRes = await fetchSolanaOnchainHealth({}, primaryDown);
    expect(failoverRes.dataSource).toBe("live");
    expect(failoverRes.l1Status).toBe("HEALTHY");
    expect(failoverRes.preTradeGate).toBe("SAFE");
    expect(failoverRes.rpc.fallbackUsed).toBe(true);
    expect(failoverRes.rpc.activeEndpoint).toContain("api.mainnet-beta.solana.com");
    expect(failoverRes.rpc.errors).toHaveLength(1);

    // (c) On-chain program executable=false -> fail-closed UNHEALTHY_ONCHAIN_STATE + BLOCK
    clearOnchainCache();
    const nonExecRpc = (async (input: string | URL | Request, init?: RequestInit) => {
      const res = await baseRpcMock(input, init);
      const body = (await res.json()) as { result?: { value?: Array<Record<string, unknown>> } };
      if (Array.isArray(body?.result?.value) && body.result.value.length === 4) {
        body.result.value[0] = { ...body.result.value[0], executable: false };
      }
      return Response.json(body);
    }) as typeof fetch;
    const unhealthy = await fetchSolanaOnchainHealth({}, nonExecRpc);
    expect(unhealthy.dataSource).toBe("live");
    expect(unhealthy.l1Status).toBe("UNHEALTHY_ONCHAIN_STATE");
    expect(unhealthy.degraded).toBe(true);
    expect(unhealthy.failClosed).toBe(true);
    expect(unhealthy.preTradeGate).toBe("BLOCK");

    // (d) All RPC endpoints unreachable -> fail-closed DEGRADED_RPC_FALLBACK + BLOCK + redacted RPC secret URL
    clearOnchainCache();
    const allRpcDown = (async () => new Response("rate limited", { status: 429 })) as typeof fetch;
    const secretRpc = "https://mainnet.helius-rpc.com/?api-key=SUPER_SECRET_KEY_123";
    expect(redactRpcEndpoint(secretRpc)).toBe("https://mainnet.helius-rpc.com");
    const degraded = await fetchSolanaOnchainHealth({ customRpcUrl: secretRpc }, allRpcDown);
    expect(degraded.dataSource).toBe("fixture_fallback");
    expect(degraded.l1Status).toBe("DEGRADED_RPC_FALLBACK");
    expect(degraded.degraded).toBe(true);
    expect(degraded.failClosed).toBe(true);
    expect(degraded.preTradeGate).toBe("BLOCK");
    expect(degraded.rpc.activeEndpoint).toBeNull();
    expect(degraded.rpc.primaryEndpoint).toBe("https://mainnet.helius-rpc.com");
    expect(JSON.stringify(degraded)).not.toContain("SUPER_SECRET_KEY_123");
    expect(degraded.attestation.instruction.dataUtf8).toContain("DEGRADED_RPC_FALLBACK_BLOCK");

    // (e) Spoofed SPL Vault owner or Drift State PDA owner -> fail-closed UNHEALTHY_ONCHAIN_STATE + BLOCK
    clearOnchainCache();
    const spoofedVaultRpc = (async (input: string | URL | Request, init?: RequestInit) => {
      const res = await baseRpcMock(input, init);
      const body = (await res.json()) as { result?: { value?: Array<Record<string, unknown>> } };
      if (Array.isArray(body?.result?.value) && body.result.value.length === 4) {
        body.result.value[3] = { ...body.result.value[3], owner: "11111111111111111111111111111111" };
      }
      return Response.json(body);
    }) as typeof fetch;
    const spoofedDrift = await fetchSolanaOnchainHealth({}, spoofedVaultRpc);
    expect(spoofedDrift.l1Status).toBe("UNHEALTHY_ONCHAIN_STATE");
    expect(spoofedDrift.preTradeGate).toBe("BLOCK");
    expect(spoofedDrift.failClosed).toBe(true);
  });

  it("23. evaluates side-aware 4-factor SAFE / CAUTION / BLOCK pre-trade verdicts across Perps & Cross-Market Divergence", () => {
    const solSnap = FIXTURE_PERPS.find((p) => p.symbol === "SOL-PERP")!;
    const btcSnap = FIXTURE_PERPS.find((p) => p.symbol === "BTC-PERP")!;
    const ethSnap = FIXTURE_PERPS.find((p) => p.symbol === "ETH-PERP")!;
    const wifSnap = FIXTURE_PERPS.find((p) => p.symbol === "WIF-PERP")!;
    const trapSnap = FIXTURE_PERPS.find((p) => p.symbol === "TRAP-PERP")!;

    const solNeutral = analyzePerpMarket(solSnap);
    const solLong = analyzePerpMarket(solSnap, "LONG");
    const solShort = analyzePerpMarket(solSnap, "SHORT");

    for (const item of [solNeutral, solLong, solShort]) {
      const fb = item.factorBreakdown;
      expect(fb.fundingCrowding + fb.basisDislocation + fb.liquidityFragility + fb.turnoverOverhang).toBe(
        item.preTradeRiskScore,
      );
      expect(item.directionalAdvisory).toContain("Read-only");
    }

    // SOL-PERP (+59.57% APR, +42.76 bps): Neutral=CAUTION, LONG=BLOCK, SHORT=SAFE
    expect(solNeutral.verdict).toBe("CAUTION");
    expect(solLong.verdict).toBe("BLOCK");
    expect(solShort.verdict).toBe("SAFE");
    expect(solLong.preTradeRiskScore).toBeGreaterThan(solNeutral.preTradeRiskScore);
    expect(solNeutral.preTradeRiskScore).toBeGreaterThan(solShort.preTradeRiskScore);

    // BTC-PERP (-36.79% APR, -19.23 bps): LONG=SAFE (constructive reverse carry), SHORT=CAUTION (adverse carry)
    expect(analyzePerpMarket(btcSnap, "LONG").verdict).toBe("SAFE");
    expect(analyzePerpMarket(btcSnap, "SHORT").verdict).toBe("CAUTION");

    // ETH-PERP (+9.64% APR): SAFE across Neutral, LONG, SHORT
    expect(analyzePerpMarket(ethSnap).verdict).toBe("SAFE");
    expect(analyzePerpMarket(ethSnap, "LONG").verdict).toBe("SAFE");
    expect(analyzePerpMarket(ethSnap, "SHORT").verdict).toBe("SAFE");

    // WIF-PERP (+118% APR, 2.64x OI/Vol): LONG=BLOCK, SHORT=CAUTION (sticky overhang prevents SAFE)
    expect(analyzePerpMarket(wifSnap, "LONG").verdict).toBe("BLOCK");
    expect(analyzePerpMarket(wifSnap, "SHORT").verdict).toBe("CAUTION");

    // TRAP-PERP ($95k thin OI): BLOCK on BOTH sides
    expect(analyzePerpMarket(trapSnap, "LONG").verdict).toBe("BLOCK");
    expect(analyzePerpMarket(trapSnap, "SHORT").verdict).toBe("BLOCK");

    // Radar summary tracks SAFE/CAUTION/BLOCK counts for requested side
    const radarLong = buildPerpsFundingRadar(FIXTURE_PERPS, "fixture_demo", { side: "LONG" });
    expect(radarLong.summary.evaluatedSide).toBe("LONG");
    expect(radarLong.summary.safeCount + radarLong.summary.cautionCount + radarLong.summary.blockCount).toBe(
      radarLong.summary.matchedCount,
    );

    // Cross-Market Divergence amplifies SHORT risk on BTC when prediction odds stay resiliently bullish
    const btcPred = FIXTURE_PREDICTIONS.find((m) => m.slug === "btc-reclaim-55k-q1")!;
    const divShort = computeCrossMarketDivergence(btcSnap, btcPred, "fixture_demo", FIXTURE_NOW_MS, "SHORT");
    expect(divShort.divergence.preTradeVerdict.evaluatedSide).toBe("SHORT");
    expect(divShort.divergence.preTradeVerdict.verdict).toBe("BLOCK");
    expect(divShort.divergence.preTradeVerdict.crossMarketRiskNote).toContain("[BLOCK]");
    expect(divShort.divergence.preTradeVerdict.crossMarketRiskNote).not.toContain("[CAUTION]");
    expect(divShort.divergence.preTradeVerdict.crossMarketRiskNote).toContain("Cross-market divergence amplifies SHORT risk");
  });

  it("24. computeRecommendedMaxLeverage enforces monotonic risk, thin-OI, volatility, L1-gate, and event-risk ceilings", () => {
    const clean = computeRecommendedMaxLeverage({
      preTradeRiskScore: 10,
      openInterestUsd: 200_000_000,
      volume24hUsd: 500_000_000,
      change24hPct: 3,
      onchainGate: "SAFE",
      eventDivergenceLevel: "LOW",
    });
    const safeBorder = computeRecommendedMaxLeverage({
      preTradeRiskScore: 34,
      openInterestUsd: 200_000_000,
      volume24hUsd: 500_000_000,
      change24hPct: 3,
    });
    const cautionLow = computeRecommendedMaxLeverage({
      preTradeRiskScore: 45,
      openInterestUsd: 200_000_000,
      volume24hUsd: 500_000_000,
      change24hPct: 3,
    });
    const cautionHigh = computeRecommendedMaxLeverage({
      preTradeRiskScore: 60,
      openInterestUsd: 200_000_000,
      volume24hUsd: 500_000_000,
      change24hPct: 3,
    });
    const blocked = computeRecommendedMaxLeverage({
      preTradeRiskScore: 70,
      openInterestUsd: 200_000_000,
      volume24hUsd: 500_000_000,
      change24hPct: 3,
    });
    expect(clean).toBe(10);
    expect(safeBorder).toBe(7);
    expect(cautionLow).toBe(4);
    expect(cautionHigh).toBe(2);
    expect(blocked).toBe(1);

    // Thin OI -> 1x regardless of low score
    expect(
      computeRecommendedMaxLeverage({
        preTradeRiskScore: 5,
        openInterestUsd: 95_000,
        volume24hUsd: 28_000,
        change24hPct: 2,
      }),
    ).toBe(1);

    // Volatility shocks (>=15% -> <=3x, >=25% -> <=2x)
    expect(
      computeRecommendedMaxLeverage({
        preTradeRiskScore: 10,
        openInterestUsd: 100_000_000,
        volume24hUsd: 200_000_000,
        change24hPct: -18,
      }),
    ).toBe(3);
    expect(
      computeRecommendedMaxLeverage({
        preTradeRiskScore: 10,
        openInterestUsd: 100_000_000,
        volume24hUsd: 200_000_000,
        change24hPct: 30,
      }),
    ).toBe(2);

    // Solana L1 gate BLOCK -> 1x; CAUTION -> <=3x; HIGH event risk -> <=3x
    expect(
      computeRecommendedMaxLeverage({
        preTradeRiskScore: 10,
        openInterestUsd: 100_000_000,
        volume24hUsd: 200_000_000,
        change24hPct: 2,
        onchainGate: "BLOCK",
      }),
    ).toBe(1);
    expect(
      computeRecommendedMaxLeverage({
        preTradeRiskScore: 10,
        openInterestUsd: 100_000_000,
        volume24hUsd: 200_000_000,
        change24hPct: 2,
        onchainGate: "CAUTION",
      }),
    ).toBe(3);
    expect(
      computeRecommendedMaxLeverage({
        preTradeRiskScore: 10,
        openInterestUsd: 100_000_000,
        volume24hUsd: 200_000_000,
        change24hPct: 2,
        eventDivergenceLevel: "HIGH",
      }),
    ).toBe(3);
  });

  it("25. buildPerpsPreTradeRiskGuard scores leverage caps, liquidation margin, carry drag, L1 gate & peer alternatives", async () => {
    const ethSnap = FIXTURE_PERPS.find((p) => p.symbol === "ETH-PERP")!;
    const solSnap = FIXTURE_PERPS.find((p) => p.symbol === "SOL-PERP")!;
    const trapSnap = FIXTURE_PERPS.find((p) => p.symbol === "TRAP-PERP")!;
    const healthyOnchain = await fetchSolanaOnchainHealth({ demo: true });

    // (a) Clean ETH-PERP at 3x LONG -> SAFE, 10x cap, wide liquidation safety margin
    const ethSafe = buildPerpsPreTradeRiskGuard({
      target: ethSnap,
      peers: FIXTURE_PERPS,
      predictions: FIXTURE_PREDICTIONS,
      onchainHealth: healthyOnchain,
      dataSource: "fixture_demo",
      side: "LONG",
      leverage: 3,
      notionalUsd: 5_000,
      nowMs: FIXTURE_NOW_MS,
    });
    expect(ethSafe.guard.verdict).toBe("SAFE");
    expect(ethSafe.guard.riskLevel).toBe("LOW");
    expect(ethSafe.guard.recommendedMaxLeverage).toBe(10);
    expect(ethSafe.liquidationMargin.leverageUtilizationStatus).toBe("WITHIN_SAFE_ENVELOPE");
    expect(ethSafe.liquidationMargin.maintenanceMarginPct).toBe(5);
    expect(ethSafe.liquidationMargin.effectiveLiquidationSafetyMarginPct).toBeGreaterThan(25);
    expect(ethSafe.liquidationMargin.estimatedLiquidationPriceUsd).toBeLessThan(ethSnap.markPriceUsd);
    expect(ethSafe.solanaL1Gate.preTradeGate).toBe("SAFE");
    expect(ethSafe.alternatives.length).toBeGreaterThanOrEqual(3);
    expect(ethSafe.alternatives[0].preTradeRiskScore).toBeLessThanOrEqual(ethSafe.alternatives[1].preTradeRiskScore);
    expect(ethSafe.attestation.instruction.programId).toBe(MEMO_PROGRAM_ID);
    expect(ethSafe.attestation.instruction.keys).toEqual([]);
    expect(ethSafe.attestation.instruction.dataUtf8).toContain("pretrade-guard:ETH-PERP:LONG_SAFE_10X");

    // (b) Extreme 25x leverage on ETH-PERP breaches 5% MMR -> escalates SAFE to BLOCK (0% net margin)
    const ethOverlev = buildPerpsPreTradeRiskGuard({
      target: ethSnap,
      peers: FIXTURE_PERPS,
      predictions: FIXTURE_PREDICTIONS,
      onchainHealth: healthyOnchain,
      dataSource: "fixture_demo",
      side: "LONG",
      leverage: 25,
      notionalUsd: 5_000,
      nowMs: FIXTURE_NOW_MS,
    });
    expect(ethOverlev.guard.baseVerdict).toBe("SAFE");
    expect(ethOverlev.guard.verdict).toBe("BLOCK");
    expect(ethOverlev.guard.verdictEscalated).toBe(true);
    expect(ethOverlev.guard.flags).toContain("LEVERAGE_LIQUIDATION_BREACH");
    expect(ethOverlev.liquidationMargin.leverageUtilizationStatus).toBe("BREACH_DANGEROUS");
    expect(ethOverlev.liquidationMargin.effectiveLiquidationSafetyMarginPct).toBe(0);

    // (c) SOL-PERP LONG (adverse +59.57% APR) is BLOCK + PAYING carry vs SHORT (constructive) SAFE + RECEIVING carry
    const solLong = buildPerpsPreTradeRiskGuard({
      target: solSnap,
      peers: FIXTURE_PERPS,
      predictions: FIXTURE_PREDICTIONS,
      onchainHealth: healthyOnchain,
      dataSource: "fixture_demo",
      side: "LONG",
      leverage: 3,
      notionalUsd: 10_000,
      nowMs: FIXTURE_NOW_MS,
    });
    expect(solLong.guard.verdict).toBe("BLOCK");
    expect(solLong.guard.recommendedMaxLeverage).toBe(1);
    expect(solLong.carryImpact.carryDirection).toBe("PAYING");
    expect(solLong.carryImpact.estimated7dFundingUsd).toBeGreaterThan(0);

    const solShort = buildPerpsPreTradeRiskGuard({
      target: solSnap,
      peers: FIXTURE_PERPS,
      predictions: FIXTURE_PREDICTIONS,
      onchainHealth: healthyOnchain,
      dataSource: "fixture_demo",
      side: "SHORT",
      leverage: 3,
      notionalUsd: 10_000,
      nowMs: FIXTURE_NOW_MS,
    });
    expect(solShort.guard.verdict).toBe("SAFE");
    expect(solShort.guard.recommendedMaxLeverage).toBeGreaterThanOrEqual(3);
    expect(solShort.carryImpact.carryDirection).toBe("RECEIVING");
    expect(solShort.liquidationMargin.estimatedLiquidationPriceUsd).toBeGreaterThan(solSnap.markPriceUsd);

    // (d) TRAP-PERP thin OI ($95k) -> 10% MMR, BLOCK, THIN_OPEN_INTEREST, OVERSIZED_VS_OPEN_INTEREST at $20k notional
    const trapGuard = buildPerpsPreTradeRiskGuard({
      target: trapSnap,
      peers: FIXTURE_PERPS,
      predictions: FIXTURE_PREDICTIONS,
      onchainHealth: healthyOnchain,
      dataSource: "fixture_demo",
      side: "SHORT",
      leverage: 2,
      notionalUsd: 20_000,
      nowMs: FIXTURE_NOW_MS,
    });
    expect(trapGuard.guard.verdict).toBe("BLOCK");
    expect(trapGuard.guard.recommendedMaxLeverage).toBe(1);
    expect(trapGuard.liquidationMargin.maintenanceMarginPct).toBe(10);
    expect(trapGuard.guard.flags).toContain("THIN_OPEN_INTEREST");
    expect(trapGuard.guard.flags).toContain("OVERSIZED_VS_OPEN_INTEREST");

    // (e) Degraded Solana L1 on-chain gate BLOCK escalates clean ETH-PERP 1x to BLOCK + 1x cap
    const blockedOnchain = { ...healthyOnchain, l1Status: "DEGRADED_RPC_FALLBACK" as const, preTradeGate: "BLOCK" as const };
    const l1Blocked = buildPerpsPreTradeRiskGuard({
      target: ethSnap,
      peers: FIXTURE_PERPS,
      predictions: FIXTURE_PREDICTIONS,
      onchainHealth: blockedOnchain,
      dataSource: "fixture_fallback",
      side: "LONG",
      leverage: 1,
      notionalUsd: 1_000,
      nowMs: FIXTURE_NOW_MS,
    });
    expect(l1Blocked.guard.verdict).toBe("BLOCK");
    expect(l1Blocked.guard.recommendedMaxLeverage).toBe(1);
    expect(l1Blocked.guard.flags).toContain("SOLANA_L1_GATE_BLOCK");
    expect(l1Blocked.guard.effectiveRiskScore).toBeGreaterThanOrEqual(80);
  });

  it("26. cascades across 4 public RPC nodes (timeout + 403 -> debridge/pocket), applies soft cooldown & enforces deadline fail-closed", async () => {
    expect(DEFAULT_SOLANA_RPC_ENDPOINTS.length).toBeGreaterThanOrEqual(4);
    expect(RPC_CALL_TIMEOUT_MS).toBeGreaterThanOrEqual(6_000);
    expect(RPC_TOTAL_DEADLINE_MS).toBeGreaterThanOrEqual(14_000);
    expect(ONCHAIN_CACHE_TTL_MS).toBeGreaterThanOrEqual(45_000);

    const baseRpcMock = createFixtureFetch();

    // (a) Primary times out / aborts & official Solana RPC returns HTTP 403 -> fails over to 3rd node (debridge)
    const cfFailureMode = (async (input: string | URL | Request, init?: RequestInit) => {
      const u = String(input);
      if (u.includes("solana-rpc.publicnode.com")) {
        return new Promise<Response>((_, reject) => {
          init?.signal?.addEventListener("abort", () => reject(new Error("RPC timeout aborted")), { once: true });
        });
      }
      if (u.includes("api.mainnet-beta.solana.com")) {
        return new Response("Forbidden", { status: 403 });
      }
      return baseRpcMock(input, init);
    }) as typeof fetch;

    const thirdNodeRes = await fetchSolanaOnchainHealth(
      { callTimeoutMs: 60, endpointBudgetMs: 90, totalDeadlineMs: 1_500 },
      cfFailureMode,
    );
    expect(thirdNodeRes.dataSource).toBe("live");
    expect(thirdNodeRes.l1Status).toBe("HEALTHY");
    expect(thirdNodeRes.preTradeGate).toBe("SAFE");
    expect(thirdNodeRes.rpc.fallbackUsed).toBe(true);
    expect(thirdNodeRes.rpc.activeEndpoint).toBe("https://solana-rpc.debridge.finance");
    expect(thirdNodeRes.rpc.attemptedCount).toBe(3);
    expect(thirdNodeRes.rpc.errors).toHaveLength(2);

    // (b) Soft cooldown deprioritizes previously failed nodes on next uncached endpoint-list probe
    const attemptedHosts: string[] = [];
    const cooldownSpy = (async (input: string | URL | Request, init?: RequestInit) => {
      const u = String(input);
      attemptedHosts.push(new URL(u).hostname);
      if (u.includes("api.mainnet-beta.solana.com")) return new Response("Forbidden", { status: 403 });
      return baseRpcMock(input, init);
    }) as typeof fetch;

    const cooldownRes = await fetchSolanaOnchainHealth(
      {
        rpcEndpoints: [
          "https://api.mainnet-beta.solana.com",
          "https://solana.api.pocket.network",
        ],
      },
      cooldownSpy,
    );
    expect(cooldownRes.l1Status).toBe("HEALTHY");
    expect(cooldownRes.rpc.activeEndpoint).toBe("https://solana.api.pocket.network");
    expect(cooldownRes.rpc.fallbackUsed).toBe(true);
    expect(cooldownRes.rpc.attemptedCount).toBe(1);
    expect(cooldownRes.rpc.errors).toHaveLength(0);
    expect(attemptedHosts.every((h) => h === "solana.api.pocket.network")).toBe(true);

    // (c) First 3 nodes fail -> succeeds on 4th node (Pocket Network)
    clearOnchainCache();
    const threeDown = (async (input: string | URL | Request, init?: RequestInit) => {
      const u = String(input);
      if (
        u.includes("solana-rpc.publicnode.com") ||
        u.includes("api.mainnet-beta.solana.com") ||
        u.includes("solana-rpc.debridge.finance")
      ) {
        return new Response("upstream degraded", { status: 503 });
      }
      return baseRpcMock(input, init);
    }) as typeof fetch;

    const fourthNodeRes = await fetchSolanaOnchainHealth({}, threeDown);
    expect(fourthNodeRes.dataSource).toBe("live");
    expect(fourthNodeRes.l1Status).toBe("HEALTHY");
    expect(fourthNodeRes.preTradeGate).toBe("SAFE");
    expect(fourthNodeRes.rpc.activeEndpoint).toBe("https://solana.api.pocket.network");
    expect(fourthNodeRes.rpc.attemptedCount).toBe(4);
    expect(fourthNodeRes.rpc.errors).toHaveLength(3);

    // (d) Total deadline exceeded across hanging nodes -> strict Fail-Closed BLOCK
    clearOnchainCache();
    const allHanging = (async (_input: string | URL | Request, init?: RequestInit) => {
      return new Promise<Response>((_, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
      });
    }) as typeof fetch;

    const timedOut = await fetchSolanaOnchainHealth(
      { callTimeoutMs: 50, endpointBudgetMs: 60, totalDeadlineMs: 110 },
      allHanging,
    );
    expect(timedOut.dataSource).toBe("fixture_fallback");
    expect(timedOut.l1Status).toBe("DEGRADED_RPC_FALLBACK");
    expect(timedOut.preTradeGate).toBe("BLOCK");
    expect(timedOut.failClosed).toBe(true);
    expect(timedOut.rpc.activeEndpoint).toBeNull();
  });

  it("27. batches RPC calls in 2 rounds (<=10 accounts/call), supports getSlot fallback & handles rotated SPL vaults", async () => {
    const baseRpcMock = createFixtureFetch();
    const recordedMethods: string[] = [];
    const batchSizes: number[] = [];

    const spyRpc = (async (input: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as { method?: string; params?: unknown[] };
      if (body.method) recordedMethods.push(body.method);
      if (body.method === "getMultipleAccounts" && Array.isArray(body.params?.[0])) {
        batchSizes.push(body.params[0].length);
      }
      return baseRpcMock(input, init);
    }) as typeof fetch;

    const healthy = await fetchSolanaOnchainHealth({}, spyRpc);
    expect(healthy.l1Status).toBe("HEALTHY");
    // 2 rounds = 4 RPC calls total: getEpochInfo + core(4) + custodies(6) + vaults(6), zero redundant getSlot
    expect(recordedMethods).toHaveLength(4);
    expect(recordedMethods).not.toContain("getSlot");
    expect(batchSizes.every((n) => n <= MAX_ACCOUNTS_PER_RPC_CALL)).toBe(true);

    // Legacy mock omitting absoluteSlot from getEpochInfo transparently falls back to getSlot
    clearOnchainCache();
    let sawGetSlot = false;
    const legacyEpochMock = (async (input: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as { method?: string };
      if (body.method === "getSlot") sawGetSlot = true;
      const res = await baseRpcMock(input, init);
      if (body.method === "getEpochInfo") {
        const j = (await res.json()) as { id: number; result: Record<string, unknown> };
        const { absoluteSlot: _drop, ...rest } = j.result;
        return Response.json({ jsonrpc: "2.0", id: j.id, result: rest });
      }
      return res;
    }) as typeof fetch;

    const legacyRes = await fetchSolanaOnchainHealth({}, legacyEpochMock);
    expect(sawGetSlot).toBe(true);
    expect(legacyRes.l1Status).toBe("HEALTHY");
    expect(legacyRes.chain.slot).toBe(FIXTURE_ONCHAIN_SNAPSHOT.slot);

    // Rotated SPL vault address not in initial map triggers targeted Round 3 fetch and verifies mint + balance
    clearOnchainCache();
    const rotatedVaultAddr = "77777777777777777777777777777777777777777777";
    const solCust = FIXTURE_ONCHAIN_SNAPSHOT.jlpPool.custodies[0];
    const rotatedCustodyB64 = encodeCustodyAccountBase64({
      poolAddress: JUPITER_JLP_POOL_ADDRESS,
      mint: solCust.mint,
      tokenAccount: rotatedVaultAddr,
      decimals: solCust.decimals,
      isStable: solCust.isStable,
      totalBytes: solCust.accountBytes,
    });
    const rotatedVaultB64 = encodeSplTokenVaultBase64({
      mint: solCust.mint,
      owner: JUPITER_JLP_POOL_ADDRESS,
      rawAmount: 987_654_000_000_000n,
    });

    let fetchedRotatedVault = false;
    const rotatedVaultMock = (async (input: string | URL | Request, init?: RequestInit) => {
      const reqBody = JSON.parse(String(init?.body ?? "{}")) as { method?: string; params?: unknown[] };
      if (reqBody.method === "getMultipleAccounts" && Array.isArray(reqBody.params?.[0])) {
        const keys = reqBody.params[0] as string[];
        if (keys.includes(rotatedVaultAddr)) {
          fetchedRotatedVault = true;
          return Response.json({
            jsonrpc: "2.0",
            id: 1,
            result: {
              value: keys.map((k) =>
                k === rotatedVaultAddr
                  ? {
                      data: [rotatedVaultB64, "base64"],
                      executable: false,
                      lamports: 2_039_280,
                      owner: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
                    }
                  : null,
              ),
            },
          });
        }
        const res = await baseRpcMock(input, init);
        const j = (await res.json()) as { id: number; result?: { value?: Array<Record<string, unknown> | null> } };
        const solIdx = keys.indexOf(solCust.address);
        if (solIdx >= 0 && j.result?.value?.[solIdx]) {
          j.result.value[solIdx] = {
            ...j.result.value[solIdx],
            data: [rotatedCustodyB64, "base64"],
          };
        }
        return Response.json(j);
      }
      return baseRpcMock(input, init);
    }) as typeof fetch;

    const rotatedRes = await fetchSolanaOnchainHealth({}, rotatedVaultMock);
    expect(fetchedRotatedVault).toBe(true);
    expect(rotatedRes.l1Status).toBe("HEALTHY");
    expect(rotatedRes.preTradeGate).toBe("SAFE");
    expect(rotatedRes.jlpPool.custodies[0].tokenAccount).toBe(rotatedVaultAddr);
    expect(rotatedRes.jlpPool.custodies[0].vaultMintVerified).toBe(true);
    expect(rotatedRes.jlpPool.custodies[0].vaultTokenBalance).toBe(987_654);
  });
});
