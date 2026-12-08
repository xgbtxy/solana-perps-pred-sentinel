// Live Solana Perpetuals market fetcher (Drift Protocol + Jupiter Perps + Global Linear Benchmark)
// with strict SSRF-safe input validation, 20s edge cache, ?demo=1 fixture mode, and 429 fallback.

import {
  FIXTURE_PERPS,
  JUP_MINT,
  SOL_MINT,
  WBTC_SOL_MINT,
  WETH_SOL_MINT,
  WIF_MINT,
} from "./fixtures.js";
import type { DataSourceMode, PerpMarketSnapshot } from "./types.js";

const DRIFT_CONTRACTS_URL = "https://data.api.drift.trade/contracts";
const JUP_PERPS_STATS_URL = "https://perps-api.jup.ag/v1/market-stats";
const BYBIT_LINEAR_URL = "https://api.bybit.com/v5/market/tickers?category=linear";
const COINGECKO_DERIVS_URL = "https://api.coingecko.com/api/v3/derivatives";

const SOLANA_PERP_UNIVERSE: Array<{
  base: string;
  symbol: string;
  mint: string | null;
  jupSupported: boolean;
}> = [
  { base: "SOL", symbol: "SOL-PERP", mint: SOL_MINT, jupSupported: true },
  { base: "BTC", symbol: "BTC-PERP", mint: WBTC_SOL_MINT, jupSupported: true },
  { base: "ETH", symbol: "ETH-PERP", mint: WETH_SOL_MINT, jupSupported: true },
  { base: "JUP", symbol: "JUP-PERP", mint: JUP_MINT, jupSupported: false },
  { base: "WIF", symbol: "WIF-PERP", mint: WIF_MINT, jupSupported: false },
  { base: "BONK", symbol: "BONK-PERP", mint: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263", jupSupported: false },
  { base: "DRIFT", symbol: "DRIFT-PERP", mint: "DriFtupJYLTosbwoN8koMbEYSx54aFAVLddWsbksjwg7", jupSupported: false },
  { base: "PYTH", symbol: "PYTH-PERP", mint: "HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3", jupSupported: false },
];

const MINT_BY_BASE: Record<string, string | null> = Object.fromEntries(
  SOLANA_PERP_UNIVERSE.map((u) => [u.base, u.mint]),
);

const ALLOWED_QUERY_RE = /^[A-Za-z0-9._ -]{1,96}$/;
const BLOCKED_SSRF_RE =
  /(?:https?:|ftp:|file:|javascript:|data:|\.\.|\/\/|\\|@|\?|#|localhost|127\.0\.0\.1|169\.254\.|0\.0\.0\.0|\[::1\])/i;

/** Validates any market symbol, slug, or search filter and blocks SSRF/traversal payloads. */
export function validateMarketQuery(raw: string, fieldName = "query"): string {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error(`${fieldName} must be a non-empty string`);
  }
  if (trimmed.length > 96) {
    throw new Error(`${fieldName} exceeds maximum length of 96 characters`);
  }
  if (BLOCKED_SSRF_RE.test(trimmed) || !ALLOWED_QUERY_RE.test(trimmed)) {
    throw new Error(
      `${fieldName} contains disallowed URL, path, or control characters; provide a clean ticker or market slug`,
    );
  }
  return trimmed;
}

interface PerpsCacheEntry {
  expiresAt: number;
  markets: PerpMarketSnapshot[];
  dataSource: DataSourceMode;
}

let perpsCache: PerpsCacheEntry | null = null;
const CACHE_TTL_MS = 20_000;

export function clearPerpsCache(): void {
  perpsCache = null;
}

async function fetchJsonWithTimeout<T>(
  url: string,
  fetcher: typeof fetch,
  timeoutMs = 3500,
): Promise<T | null> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetcher(url, {
      headers: {
        accept: "application/json",
        "user-agent": "solana-perps-pred-sentinel/0.2.0",
      },
      signal: ctrl.signal,
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchJupiterRefPrices(fetcher: typeof fetch): Promise<Record<string, { price: number; volume: number; change24h: number }>> {
  const out: Record<string, { price: number; volume: number; change24h: number }> = {};
  const targets = SOLANA_PERP_UNIVERSE.filter((u) => u.jupSupported && u.mint);
  await Promise.all(
    targets.map(async (t) => {
      const data = await fetchJsonWithTimeout<{
        price?: string | number;
        volume?: string | number;
        priceChange24H?: string | number;
      }>(`${JUP_PERPS_STATS_URL}?mint=${encodeURIComponent(t.mint!)}`, fetcher, 3000);
      const price = Number(data?.price);
      if (Number.isFinite(price) && price > 0) {
        out[t.base] = {
          price,
          volume: Number(data?.volume) || 0,
          change24h: Number(data?.priceChange24H) || 0,
        };
      }
    }),
  );
  return out;
}

function clampHourlyFunding(rate: number): number {
  if (!Number.isFinite(rate)) return 0;
  return Math.max(-0.05, Math.min(0.05, rate));
}

function parseDriftContracts(
  raw: unknown,
  jupRefs: Record<string, { price: number; volume: number; change24h: number }>,
): PerpMarketSnapshot[] {
  if (!raw || typeof raw !== "object") return [];
  const contracts = (raw as { contracts?: unknown[] }).contracts;
  if (!Array.isArray(contracts)) return [];

  const out: PerpMarketSnapshot[] = [];
  for (const item of contracts) {
    if (!item || typeof item !== "object") continue;
    const c = item as Record<string, unknown>;
    const tickerId = String(c.ticker_id || c.market_name || "").toUpperCase();
    if (!tickerId.endsWith("-PERP")) continue;
    const base = tickerId.replace(/-PERP$/, "").replace(/^1M/, "");
    const mark = Number(c.last_price ?? c.mark_price);
    const oracle = Number(c.index_price ?? c.oracle_price ?? mark);
    if (!Number.isFinite(mark) || mark <= 0 || !Number.isFinite(oracle) || oracle <= 0) continue;

    // Drift /contracts expresses hourly funding_rate in percentage points (e.g. "0.0068" => 0.0068%/hr = 0.000068)
    const rawFunding = Number(c.funding_rate ?? 0);
    const hourlyDecimal = clampHourlyFunding(rawFunding / 100);
    const oiBase = Number(c.open_interest ?? 0);
    const oiUsd = Number(c.open_interest_usd) || (Number.isFinite(oiBase) && oiBase > 0 ? oiBase * mark : 0);
    const volUsd = Number(c.quote_volume ?? c.volume_24h ?? 0);
    const chg24h = Number(c.price_change_percent_24h ?? 0);

    out.push({
      symbol: `${base}-PERP`,
      baseAsset: base,
      venue: "Drift Protocol",
      solanaMint: MINT_BY_BASE[base] ?? null,
      markPriceUsd: mark,
      oraclePriceUsd: oracle,
      solanaRefPriceUsd: jupRefs[base]?.price ?? null,
      fundingRateHourly: hourlyDecimal,
      fundingIntervalHours: 1,
      openInterestUsd: Math.max(0, oiUsd),
      volume24hUsd: Math.max(0, volUsd),
      change24hPct: Number.isFinite(chg24h) ? chg24h : 0,
    });
  }
  return out;
}

function parseBybitAndJupiter(
  raw: unknown,
  jupRefs: Record<string, { price: number; volume: number; change24h: number }>,
): PerpMarketSnapshot[] {
  if (!raw || typeof raw !== "object") return [];
  const list = (raw as { result?: { list?: unknown[] } }).result?.list;
  if (!Array.isArray(list)) return [];

  const bySymbol = new Map<string, Record<string, unknown>>();
  for (const row of list) {
    if (row && typeof row === "object" && typeof (row as { symbol?: unknown }).symbol === "string") {
      bySymbol.set((row as { symbol: string }).symbol.toUpperCase(), row as Record<string, unknown>);
    }
  }

  const out: PerpMarketSnapshot[] = [];
  for (const target of SOLANA_PERP_UNIVERSE) {
    const row = bySymbol.get(`${target.base}USDT`) ?? bySymbol.get(`1000${target.base}USDT`) ?? bySymbol.get(`1000000${target.base}USDT`);
    if (!row) continue;

    const scale = String(row.symbol).startsWith("1000000")
      ? 1_000_000
      : String(row.symbol).startsWith("1000")
        ? 1_000
        : 1;
    const mark = Number(row.markPrice ?? row.lastPrice) / scale;
    const oracle = Number(row.indexPrice ?? mark) / scale;
    if (!Number.isFinite(mark) || mark <= 0 || !Number.isFinite(oracle) || oracle <= 0) continue;

    const intervalHours = Math.max(1, Number(row.fundingIntervalHour) || 8);
    const fundingHourly = clampHourlyFunding((Number(row.fundingRate) || 0) / intervalHours);
    const oiUsd = Number(row.openInterestValue) || 0;
    const volUsd = Number(row.turnover24h) || 0;
    const chgPct = (Number(row.price24hPcnt) || 0) * 100;
    const jup = jupRefs[target.base];

    out.push({
      symbol: target.symbol,
      baseAsset: target.base,
      venue: jup ? "Jupiter Perps + Linear Perp Feed" : "Solana Ecosystem Perp Feed",
      solanaMint: target.mint,
      markPriceUsd: mark,
      oraclePriceUsd: oracle,
      solanaRefPriceUsd: jup?.price ?? null,
      fundingRateHourly: fundingHourly,
      fundingIntervalHours: intervalHours,
      openInterestUsd: Math.max(0, oiUsd),
      volume24hUsd: Math.max(0, volUsd + (jup?.volume ?? 0)),
      change24hPct: Number.isFinite(chgPct) ? chgPct : (jup?.change24h ?? 0),
    });
  }
  return out;
}

function parseCoinGeckoDerivatives(
  raw: unknown,
  jupRefs: Record<string, { price: number; volume: number; change24h: number }>,
): PerpMarketSnapshot[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: PerpMarketSnapshot[] = [];

  for (const row of raw) {
    if (!row || typeof row !== "object") continue;
    const r = row as Record<string, unknown>;
    if (r.contract_type !== "perpetual") continue;
    const base = String(r.index_id || "").toUpperCase();
    if (!base || seen.has(base) || !(base in MINT_BY_BASE)) continue;
    const mark = Number(r.price);
    const oracle = Number(r.index ?? mark);
    if (!Number.isFinite(mark) || mark <= 0 || !Number.isFinite(oracle) || oracle <= 0) continue;

    seen.add(base);
    const jup = jupRefs[base];
    // CoinGecko funding_rate is percentage per 8h interval (e.g. -0.003689 => -0.003689% per 8h)
    const fundingHourly = clampHourlyFunding((Number(r.funding_rate) || 0) / 100 / 8);

    out.push({
      symbol: `${base}-PERP`,
      baseAsset: base,
      venue: jup ? `Jupiter Perps + ${String(r.market || "Derivatives")}` : String(r.market || "CoinGecko Derivatives"),
      solanaMint: MINT_BY_BASE[base] ?? null,
      markPriceUsd: mark,
      oraclePriceUsd: oracle,
      solanaRefPriceUsd: jup?.price ?? null,
      fundingRateHourly: fundingHourly,
      fundingIntervalHours: 8,
      openInterestUsd: Math.max(0, Number(r.open_interest) || 0),
      volume24hUsd: Math.max(0, (Number(r.volume_24h) || 0) + (jup?.volume ?? 0)),
      change24hPct: Number(r.price_percentage_change_24h) || (jup?.change24h ?? 0),
    });
  }
  return out;
}

/** Last-resort live tier: Solana-native Jupiter Perps stats (borrow-fee model, so funding is reported as 0). */
function buildJupiterNativeMarkets(
  jupRefs: Record<string, { price: number; volume: number; change24h: number }>,
): PerpMarketSnapshot[] {
  const out: PerpMarketSnapshot[] = [];
  for (const target of SOLANA_PERP_UNIVERSE) {
    const jup = jupRefs[target.base];
    if (!jup) continue;
    out.push({
      symbol: target.symbol,
      baseAsset: target.base,
      venue: "Jupiter Perps (borrow-fee model)",
      solanaMint: target.mint,
      markPriceUsd: jup.price,
      oraclePriceUsd: jup.price,
      solanaRefPriceUsd: jup.price,
      fundingRateHourly: 0,
      fundingIntervalHours: 1,
      openInterestUsd: 0,
      volume24hUsd: Math.max(0, jup.volume),
      change24hPct: Number.isFinite(jup.change24h) ? jup.change24h : 0,
    });
  }
  return out;
}

export async function fetchSolanaPerps(
  opts: { demo?: boolean } = {},
  fetcher: typeof fetch = fetch,
): Promise<{ markets: PerpMarketSnapshot[]; dataSource: DataSourceMode }> {
  if (opts.demo) {
    return { markets: FIXTURE_PERPS, dataSource: "fixture_demo" };
  }

  const now = Date.now();
  if (perpsCache && perpsCache.expiresAt > now) {
    return { markets: perpsCache.markets, dataSource: perpsCache.dataSource };
  }

  const [driftRaw, jupRefs] = await Promise.all([
    fetchJsonWithTimeout<unknown>(DRIFT_CONTRACTS_URL, fetcher, 3200),
    fetchJupiterRefPrices(fetcher),
  ]);

  let liveMarkets = parseDriftContracts(driftRaw, jupRefs);

  if (liveMarkets.length === 0) {
    const bybitRaw = await fetchJsonWithTimeout<unknown>(BYBIT_LINEAR_URL, fetcher, 3500);
    liveMarkets = parseBybitAndJupiter(bybitRaw, jupRefs);
  }

  if (liveMarkets.length === 0) {
    const cgRaw = await fetchJsonWithTimeout<unknown>(COINGECKO_DERIVS_URL, fetcher, 3500);
    liveMarkets = parseCoinGeckoDerivatives(cgRaw, jupRefs);
  }

  if (liveMarkets.length === 0) {
    liveMarkets = buildJupiterNativeMarkets(jupRefs);
  }

  if (liveMarkets.length > 0) {
    perpsCache = { expiresAt: now + CACHE_TTL_MS, markets: liveMarkets, dataSource: "live" };
    return { markets: liveMarkets, dataSource: "live" };
  }

  return { markets: FIXTURE_PERPS, dataSource: "fixture_fallback" };
}

export function resolvePerpMarket(query: string, markets: PerpMarketSnapshot[]): PerpMarketSnapshot | null {
  const clean = validateMarketQuery(query, "perp_query").toUpperCase();
  const normalizedBase = clean.replace(/-PERP$/, "").replace(/USDT$/, "").replace(/USD$/, "");

  return (
    markets.find((m) => m.symbol.toUpperCase() === clean) ??
    markets.find((m) => m.baseAsset.toUpperCase() === normalizedBase) ??
    markets.find((m) => m.solanaMint?.toUpperCase() === clean) ??
    markets.find((m) => m.symbol.toUpperCase().includes(normalizedBase)) ??
    null
  );
}
