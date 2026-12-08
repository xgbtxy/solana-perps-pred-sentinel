// Deterministic offline fixtures for ?demo=1, ?sample=true, unit tests, and 429 fallback.
// Covers healthy blue-chip Solana perps, crowded carry setups, squeeze traps, deep CLOB books,
// paper-vs-real liquidity traps, and past-end-date / >=0.95 resolution lag traps.

import {
  bytesToBase64,
  DEFAULT_SOLANA_RPC_ENDPOINTS,
  encodeCustodyAccountBase64,
  encodeJlpPoolAccountBase64,
  encodeSplTokenVaultBase64,
  FIXTURE_ONCHAIN_SNAPSHOT,
} from "./onchain.js";
import {
  DRIFT_STATE_PDA,
  DRIFT_V2_PROGRAM_ID,
  JUPITER_JLP_POOL_ADDRESS,
  JUPITER_PERPS_PROGRAM_ID,
  type PerpMarketSnapshot,
  type PredictionMarketSnapshot,
} from "./types.js";

export { FIXTURE_ONCHAIN_SNAPSHOT };

export const FIXTURE_TIMESTAMP_ISO = "2026-12-07T00:00:00.000Z";
export const FIXTURE_NOW_MS = Date.parse(FIXTURE_TIMESTAMP_ISO);

export const SOL_MINT = "So11111111111111111111111111111111111111112";
export const WBTC_SOL_MINT = "3NZ9JMVBmGAqocybic2c7LQCJScmgsAZ6vQqTDzcqmJh";
export const WETH_SOL_MINT = "7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs";
export const JUP_MINT = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";
export const WIF_MINT = "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm";

export const FIXTURE_PERPS: PerpMarketSnapshot[] = [
  {
    symbol: "SOL-PERP",
    baseAsset: "SOL",
    venue: "Drift Protocol",
    solanaMint: SOL_MINT,
    markPriceUsd: 63.42,
    oraclePriceUsd: 63.15,
    solanaRefPriceUsd: 63.18, // Jupiter Perps reference
    fundingRateHourly: 0.000068, // +0.0068%/hr => +59.568% APR (Long Crowded)
    fundingIntervalHours: 1,
    openInterestUsd: 284_000_000,
    volume24hUsd: 690_000_000,
    change24hPct: 14.8,
  },
  {
    symbol: "BTC-PERP",
    baseAsset: "BTC",
    venue: "Drift Protocol",
    solanaMint: WBTC_SOL_MINT,
    markPriceUsd: 46_720,
    oraclePriceUsd: 46_810,
    solanaRefPriceUsd: 46_805,
    fundingRateHourly: -0.000042, // -0.0042%/hr => -36.792% APR (Short Crowded)
    fundingIntervalHours: 1,
    openInterestUsd: 510_000_000,
    volume24hUsd: 1_420_000_000,
    change24hPct: -4.2,
  },
  {
    symbol: "ETH-PERP",
    baseAsset: "ETH",
    venue: "Drift Protocol",
    solanaMint: WETH_SOL_MINT,
    markPriceUsd: 1_458.5,
    oraclePriceUsd: 1_457.9,
    solanaRefPriceUsd: 1_458.1,
    fundingRateHourly: 0.000011, // +0.0011%/hr => +9.636% APR (Balanced)
    fundingIntervalHours: 1,
    openInterestUsd: 215_000_000,
    volume24hUsd: 540_000_000,
    change24hPct: 3.1,
  },
  {
    symbol: "JUP-PERP",
    baseAsset: "JUP",
    venue: "Drift Protocol",
    solanaMint: JUP_MINT,
    markPriceUsd: 0.642,
    oraclePriceUsd: 0.639,
    solanaRefPriceUsd: null,
    fundingRateHourly: 0.000032, // +28.032% APR
    fundingIntervalHours: 1,
    openInterestUsd: 24_500_000,
    volume24hUsd: 38_000_000,
    change24hPct: 8.4,
  },
  {
    symbol: "WIF-PERP",
    baseAsset: "WIF",
    venue: "Drift Protocol",
    solanaMint: WIF_MINT,
    markPriceUsd: 1.845,
    oraclePriceUsd: 1.828,
    solanaRefPriceUsd: null,
    fundingRateHourly: 0.000135, // +118.26% APR, high leverage overhang
    fundingIntervalHours: 1,
    openInterestUsd: 62_000_000,
    volume24hUsd: 23_500_000, // OI/Vol = 2.64x
    change24hPct: 26.5,
  },
  {
    symbol: "TRAP-PERP",
    baseAsset: "TRAP",
    venue: "Drift Protocol",
    solanaMint: null,
    markPriceUsd: 0.124,
    oraclePriceUsd: 0.121,
    solanaRefPriceUsd: 0.119,
    fundingRateHourly: 0.00034, // +297.84% APR, severe basis + thin OI trap
    fundingIntervalHours: 1,
    openInterestUsd: 95_000,
    volume24hUsd: 28_000, // OI/Vol = 3.39x + sub-$250k thin perp
    change24hPct: 44.0,
  },
];

export const FIXTURE_PREDICTIONS: PredictionMarketSnapshot[] = [
  {
    marketId: "poly-sol-80-2026",
    slug: "sol-above-80-dec",
    venue: "Polymarket",
    question: "Will Solana (SOL) trade above $80 before Jan 1, 2027?",
    category: "Crypto",
    relatedAsset: "SOL",
    impliedDirection: "BULLISH",
    yesPrice: 0.28,
    noPrice: 0.72,
    endDateIso: "2027-01-01T00:00:00.000Z",
    reportedLiquidityUsd: 142_000,
    volume24hUsd: 318_000,
    clobTokenId: "71321045679252212594626385532706912750332728571942532289631379312455583992563",
    // Sorted best-to-worst: bids descending, asks ascending
    bids: [
      { price: 0.279, sizeShares: 32_000 }, // $8,928
      { price: 0.277, sizeShares: 48_000 }, // $13,296
      { price: 0.274, sizeShares: 95_000 }, // $26,030
    ],
    asks: [
      { price: 0.281, sizeShares: 34_000 }, // $9,554
      { price: 0.283, sizeShares: 52_000 }, // $14,716
      { price: 0.286, sizeShares: 98_000 }, // $28,028
    ],
  },
  {
    marketId: "poly-btc-55k-q1",
    slug: "btc-reclaim-55k-q1",
    venue: "Polymarket",
    question: "Will Bitcoin (BTC) reclaim $55,000 before April 1, 2027?",
    category: "Crypto",
    relatedAsset: "BTC",
    impliedDirection: "BULLISH",
    yesPrice: 0.68,
    noPrice: 0.32,
    endDateIso: "2027-04-01T00:00:00.000Z",
    reportedLiquidityUsd: 265_000,
    volume24hUsd: 890_000,
    clobTokenId: "90811234567890123456789012345678901234567890123456789012345678901234567890123",
    bids: [
      { price: 0.679, sizeShares: 45_000 }, // $30,555
      { price: 0.677, sizeShares: 60_000 }, // $40,620
      { price: 0.674, sizeShares: 70_000 }, // $47,180
    ],
    asks: [
      { price: 0.681, sizeShares: 44_000 }, // $29,964
      { price: 0.683, sizeShares: 62_000 }, // $42,346
      { price: 0.686, sizeShares: 68_000 }, // $46,648
    ],
  },
  {
    marketId: "kalshi-eth-staking-27",
    slug: "eth-etf-staking-2027",
    venue: "Kalshi",
    question: "Will SEC approve spot Ethereum (ETH) ETF staking in Q1 2027?",
    category: "Crypto",
    relatedAsset: "ETH",
    impliedDirection: "BULLISH",
    yesPrice: 0.54,
    noPrice: 0.46,
    endDateIso: "2027-03-31T23:59:00.000Z",
    reportedLiquidityUsd: 78_000,
    volume24hUsd: 164_000,
    clobTokenId: null,
    bids: [
      { price: 0.538, sizeShares: 18_000 }, // $9,684
      { price: 0.534, sizeShares: 24_000 }, // $12,816
      { price: 0.529, sizeShares: 28_000 }, // $14,812
    ],
    asks: [
      { price: 0.542, sizeShares: 19_000 }, // $10,298
      { price: 0.546, sizeShares: 25_000 }, // $13,650
      { price: 0.551, sizeShares: 27_000 }, // $14,877
    ],
  },
  {
    marketId: "poly-sol-uptime-lag",
    slug: "sol-etf-lag-trap",
    venue: "Polymarket",
    question: "Did Solana mainnet maintain 100% block production in November 2026?",
    category: "Solana",
    relatedAsset: "SOL",
    impliedDirection: "NEUTRAL",
    yesPrice: 0.982,
    noPrice: 0.018,
    endDateIso: "2026-12-01T00:00:00.000Z", // Past endDate yet still unresolved!
    reportedLiquidityUsd: 64_000,
    volume24hUsd: 12_400,
    clobTokenId: "44556677889900112233445566778899001122334455667788990011223344556677889900112",
    bids: [
      { price: 0.975, sizeShares: 4_200 }, // $4,095
      { price: 0.962, sizeShares: 3_500 }, // $3,367
    ],
    asks: [
      { price: 0.989, sizeShares: 6_000 }, // $5,934
      { price: 0.994, sizeShares: 8_000 }, // $7,952
    ],
  },
  {
    marketId: "poly-thin-meme-trap",
    slug: "thin-meme-pred-trap",
    venue: "Polymarket",
    question: "Will microcap meme index 10x before December 15, 2026?",
    category: "Crypto",
    relatedAsset: "OTHER",
    impliedDirection: "BULLISH",
    yesPrice: 0.19,
    noPrice: 0.81,
    endDateIso: "2026-12-15T00:00:00.000Z",
    reportedLiquidityUsd: 185_000, // Headline paper liquidity trap!
    volume24hUsd: 920,
    clobTokenId: "11223344556677889900112233445566778899001122334455667788990011223344556677889",
    bids: [
      { price: 0.181, sizeShares: 650 }, // $117.65
      { price: 0.162, sizeShares: 620 }, // $100.44 -> total bid depth only ~$218!
    ],
    asks: [
      { price: 0.199, sizeShares: 700 }, // $139.30
      { price: 0.225, sizeShares: 550 }, // $123.75 -> total ask depth only ~$263!
    ],
  },
];

/** Mock upstream fetch handler for deterministic full-pipeline HTTP tests. */
export function createFixtureFetch(): typeof fetch {
  const poolBase64 = encodeJlpPoolAccountBase64({
    name: FIXTURE_ONCHAIN_SNAPSHOT.jlpPool.name,
    custodyAddresses: FIXTURE_ONCHAIN_SNAPSHOT.jlpPool.custodies.map((c) => c.address),
    aumUsdRaw: BigInt(FIXTURE_ONCHAIN_SNAPSHOT.jlpPool.aumUsdRaw),
    totalBytes: FIXTURE_ONCHAIN_SNAPSHOT.jlpPool.dataBytes,
  });

  const custodyMap = new Map(
    FIXTURE_ONCHAIN_SNAPSHOT.jlpPool.custodies.map((c) => [
      c.address,
      {
        data: [
          encodeCustodyAccountBase64({
            poolAddress: JUPITER_JLP_POOL_ADDRESS,
            mint: c.mint,
            tokenAccount: c.tokenAccount,
            decimals: c.decimals,
            isStable: c.isStable,
            totalBytes: c.accountBytes,
          }),
          "base64",
        ],
        executable: false,
        lamports: c.lamports,
        owner: JUPITER_PERPS_PROGRAM_ID,
      },
    ]),
  );

  const vaultMap = new Map(
    FIXTURE_ONCHAIN_SNAPSHOT.jlpPool.custodies.map((c) => [
      c.tokenAccount,
      {
        data: [
          encodeSplTokenVaultBase64({
            mint: c.mint,
            owner: JUPITER_JLP_POOL_ADDRESS,
            rawAmount: BigInt(c.vaultRawAmount ?? "0"),
          }),
          "base64",
        ],
        executable: false,
        lamports: 2_039_280,
        owner: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
      },
    ]),
  );

  const driftStateBase64 = bytesToBase64(new Uint8Array(992));
  const progStubBase64 = bytesToBase64(new Uint8Array(36));

  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;

    if (DEFAULT_SOLANA_RPC_ENDPOINTS.some((ep) => url.startsWith(ep))) {
      const rawBody =
        typeof init?.body === "string"
          ? init.body
          : input instanceof Request
            ? await input.clone().text()
            : "{}";
      const rpcReq = JSON.parse(rawBody || "{}") as {
        id?: unknown;
        method?: string;
        params?: unknown[];
      };

      if (rpcReq.method === "getSlot") {
        return Response.json({ jsonrpc: "2.0", id: rpcReq.id ?? 1, result: FIXTURE_ONCHAIN_SNAPSHOT.slot });
      }
      if (rpcReq.method === "getEpochInfo") {
        return Response.json({
          jsonrpc: "2.0",
          id: rpcReq.id ?? 1,
          result: {
            absoluteSlot: FIXTURE_ONCHAIN_SNAPSHOT.slot,
            epoch: FIXTURE_ONCHAIN_SNAPSHOT.epoch,
            slotIndex: FIXTURE_ONCHAIN_SNAPSHOT.slotIndex,
            slotsInEpoch: FIXTURE_ONCHAIN_SNAPSHOT.slotsInEpoch,
          },
        });
      }
      if (rpcReq.method === "getMultipleAccounts") {
        const pubkeys = Array.isArray(rpcReq.params?.[0]) ? (rpcReq.params![0] as string[]) : [];
        const value = pubkeys.map((pk) => {
          if (pk === JUPITER_PERPS_PROGRAM_ID) {
            return {
              data: [progStubBase64, "base64"],
              executable: true,
              lamports: 1_141_552,
              owner: "BPFLoaderUpgradeab1e11111111111111111111111",
            };
          }
          if (pk === JUPITER_JLP_POOL_ADDRESS) {
            return {
              data: [poolBase64, "base64"],
              executable: false,
              lamports: 16_965_120,
              owner: JUPITER_PERPS_PROGRAM_ID,
            };
          }
          if (pk === DRIFT_V2_PROGRAM_ID) {
            return {
              data: [progStubBase64, "base64"],
              executable: true,
              lamports: 49_155_476,
              owner: "BPFLoaderUpgradeab1e11111111111111111111111",
            };
          }
          if (pk === DRIFT_STATE_PDA) {
            return {
              data: [driftStateBase64, "base64"],
              executable: false,
              lamports: 7_806_720,
              owner: DRIFT_V2_PROGRAM_ID,
            };
          }
          return custodyMap.get(pk) ?? vaultMap.get(pk) ?? null;
        });
        return Response.json({ jsonrpc: "2.0", id: rpcReq.id ?? 1, result: { value } });
      }
      return Response.json({ jsonrpc: "2.0", id: rpcReq.id ?? 1, error: { code: -32601, message: "Method not found" } });
    }

    if (url.includes("data.api.drift.trade/contracts")) {
      return Response.json({
        contracts: FIXTURE_PERPS.map((p) => ({
          ticker_id: p.symbol,
          base_currency: p.baseAsset,
          quote_currency: "USDC",
          last_price: String(p.markPriceUsd),
          index_price: String(p.oraclePriceUsd),
          funding_rate: String(p.fundingRateHourly * 100), // Drift /contracts reports % hourly or decimal; our parser handles explicit Drift + Bybit schemas
          open_interest: String(p.openInterestUsd / p.markPriceUsd),
          quote_volume: String(p.volume24hUsd),
          price_change_percent_24h: String(p.change24hPct),
        })),
      });
    }

    if (url.includes("perps-api.jup.ag/v1/market-stats")) {
      const u = new URL(url);
      const mint = u.searchParams.get("mint");
      const match = FIXTURE_PERPS.find((p) => p.solanaMint === mint);
      const price = match?.solanaRefPriceUsd ?? match?.markPriceUsd ?? 63.18;
      return Response.json({
        price: String(price),
        priceChange24H: String(match?.change24hPct ?? 5.0),
        priceHigh24H: String(price * 1.04),
        priceLow24H: String(price * 0.95),
        volume: String(match?.volume24hUsd ?? 120_000_000),
      });
    }

    if (url.includes("api.bybit.com/v5/market/tickers")) {
      return Response.json({
        retCode: 0,
        retMsg: "OK",
        result: {
          category: "linear",
          list: FIXTURE_PERPS.map((p) => ({
            symbol: `${p.baseAsset}USDT`,
            markPrice: String(p.markPriceUsd),
            indexPrice: String(p.oraclePriceUsd),
            fundingRate: String(p.fundingRateHourly * 8),
            fundingIntervalHour: "8",
            openInterestValue: String(p.openInterestUsd),
            turnover24h: String(p.volume24hUsd),
            price24hPcnt: String(p.change24hPct / 100),
          })),
        },
      });
    }

    if (url.includes("gamma-api.polymarket.com/markets")) {
      return Response.json(
        FIXTURE_PREDICTIONS.filter((m) => m.venue === "Polymarket").map((m) => ({
          id: m.marketId,
          slug: m.slug,
          question: m.question,
          category: m.category,
          outcomePrices: JSON.stringify([String(m.yesPrice), String(m.noPrice)]),
          clobTokenIds: m.clobTokenId ? JSON.stringify([m.clobTokenId, "999"]) : "[]",
          endDate: m.endDateIso,
          liquidity: String(m.reportedLiquidityUsd),
          volume24hr: String(m.volume24hUsd),
          enableOrderBook: true,
          acceptingOrders: true,
          active: true,
          closed: false,
        })),
      );
    }

    if (url.includes("clob.polymarket.com/book")) {
      const u = new URL(url);
      const tid = u.searchParams.get("token_id");
      const m = FIXTURE_PREDICTIONS.find((x) => x.clobTokenId === tid) ?? FIXTURE_PREDICTIONS[0];
      // Simulate real Polymarket wire order: bids ascending (worst-to-best), asks descending (worst-to-best)!
      const wireBids = [...m.bids]
        .sort((a, b) => a.price - b.price)
        .map((l) => ({ price: String(l.price), size: String(l.sizeShares) }));
      const wireAsks = [...m.asks]
        .sort((a, b) => b.price - a.price)
        .map((l) => ({ price: String(l.price), size: String(l.sizeShares) }));
      return Response.json({ market: m.marketId, asset_id: tid, bids: wireBids, asks: wireAsks });
    }

    if (url.includes("api.elections.kalshi.com/trade-api/v2/markets/") && url.endsWith("/orderbook")) {
      const m = FIXTURE_PREDICTIONS.find((x) => x.venue === "Kalshi")!;
      // Kalshi orderbook_fp provides yes_dollars (YES bids) and no_dollars (NO bids => YES asks at 1 - noPrice)
      return Response.json({
        orderbook_fp: {
          yes_dollars: m.bids.map((b) => [b.price.toFixed(4), b.sizeShares.toFixed(2)]),
          no_dollars: m.asks.map((a) => [(1 - a.price).toFixed(4), a.sizeShares.toFixed(2)]),
        },
      });
    }

    if (url.includes("api.elections.kalshi.com/trade-api/v2/markets")) {
      return Response.json({
        markets: FIXTURE_PREDICTIONS.filter((m) => m.venue === "Kalshi").map((m) => ({
          ticker: m.marketId,
          title: m.question,
          category: m.category,
          yes_bid_dollars: m.bids[0]?.price.toFixed(4) ?? "0.5300",
          yes_ask_dollars: m.asks[0]?.price.toFixed(4) ?? "0.5500",
          last_price_dollars: m.yesPrice.toFixed(4),
          close_time: m.endDateIso,
          liquidity_dollars: String(m.reportedLiquidityUsd),
          volume_24h_fp: String(m.volume24hUsd),
          status: "active",
        })),
      });
    }

    return new Response("not found in fixture fetch", { status: 404 });
  }) as unknown as typeof fetch;
}
