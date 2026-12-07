// Live Prediction Markets fetcher (Polymarket Gamma + CLOB Orderbook + Kalshi Public API)
// Normalizes wire-level orderbooks (sorting Polymarket bids DESC & asks ASC), tags related
// crypto assets & directional polarity, supports ?demo=1 zero-network fixtures, and handles 429s.

import { FIXTURE_PREDICTIONS } from "./fixtures.js";
import { validateMarketQuery } from "./perps.js";
import type {
  DataSourceMode,
  ImpliedDirection,
  OrderbookLevel,
  PredictionMarketSnapshot,
  RelatedAsset,
} from "./types.js";

const POLY_CRYPTO_EVENTS_URL =
  "https://gamma-api.polymarket.com/events?active=true&closed=false&tag_slug=crypto&order=volume24hr&ascending=false&limit=25";
const POLY_GAMMA_URL = "https://gamma-api.polymarket.com/markets?active=true&closed=false&limit=40";
const POLY_CLOB_BOOK_URL = "https://clob.polymarket.com/book";
const KALSHI_MARKETS_URL = "https://api.elections.kalshi.com/trade-api/v2/markets?limit=40&status=open";
const KALSHI_MARKET_DETAIL_PREFIX = "https://api.elections.kalshi.com/trade-api/v2/markets";

interface PredCacheEntry {
  expiresAt: number;
  markets: PredictionMarketSnapshot[];
  dataSource: DataSourceMode;
}

let predCatalogCache: PredCacheEntry | null = null;
const CACHE_TTL_MS = 25_000;

export function clearPredictionCache(): void {
  predCatalogCache = null;
}

export function classifyQuestionAssetAndDirection(text: string): {
  relatedAsset: RelatedAsset;
  impliedDirection: ImpliedDirection;
} {
  const lower = text.toLowerCase();
  let relatedAsset: RelatedAsset = "OTHER";
  if (/\b(?:solana|sol)\b/.test(lower)) relatedAsset = "SOL";
  else if (/\b(?:bitcoin|btc)\b/.test(lower)) relatedAsset = "BTC";
  else if (/\b(?:ethereum|ether|eth)\b/.test(lower)) relatedAsset = "ETH";
  else if (/\b(?:fed|fomc|rate cut|recession|cpi|inflation|tariff|treasury)\b/.test(lower)) relatedAsset = "MACRO";

  let impliedDirection: ImpliedDirection = "NEUTRAL";
  if (/\b(?:dip|drop|fall|below|under|crash|lower|recession|out before|ban)\b/.test(lower)) {
    impliedDirection = "BEARISH";
  } else if (/\b(?:above|reach|reclaim|hit|exceed|ath|high|approve|staking|launch|over|up)\b/.test(lower)) {
    impliedDirection = "BULLISH";
  }

  return { relatedAsset, impliedDirection };
}

async function fetchJsonRetry<T>(
  url: string,
  fetcher: typeof fetch,
  timeoutMs = 3500,
  retries = 2,
): Promise<T | null> {
  for (let attempt = 0; attempt < retries; attempt++) {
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
      if (attempt === retries - 1) return null;
    } finally {
      clearTimeout(timer);
    }
  }
  return null;
}

function safeJsonArray(val: unknown): string[] {
  if (Array.isArray(val)) return val.map(String);
  if (typeof val === "string") {
    try {
      const parsed = JSON.parse(val);
      return Array.isArray(parsed) ? parsed.map(String) : [];
    } catch {
      return [];
    }
  }
  return [];
}

/** Sorts bids descending (best highest bid first) and asks ascending (best lowest ask first). */
export function normalizeOrderbookLevels(
  rawBids: Array<{ price: number; sizeShares: number }>,
  rawAsks: Array<{ price: number; sizeShares: number }>,
): { bids: OrderbookLevel[]; asks: OrderbookLevel[] } {
  const bids = rawBids
    .filter((b) => Number.isFinite(b.price) && b.price > 0 && b.price < 1 && Number.isFinite(b.sizeShares) && b.sizeShares > 0)
    .sort((a, b) => b.price - a.price);

  const asks = rawAsks
    .filter((a) => Number.isFinite(a.price) && a.price > 0 && a.price < 1 && Number.isFinite(a.sizeShares) && a.sizeShares > 0)
    .sort((a, b) => a.price - b.price);

  return { bids, asks };
}

function parsePolymarketMarkets(raw: unknown): PredictionMarketSnapshot[] {
  if (!Array.isArray(raw)) return [];
  const out: PredictionMarketSnapshot[] = [];

  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const m = item as Record<string, unknown>;
    if (m.closed === true) continue;
    const question = String(m.question || "").trim();
    const slug = String(m.slug || m.id || "").trim();
    if (!question || !slug) continue;

    const prices = safeJsonArray(m.outcomePrices).map(Number);
    const yesPrice = Number.isFinite(prices[0]) && prices[0] > 0 && prices[0] < 1 ? prices[0] : Number(m.lastTradePrice) || 0.5;
    const noPrice = Number.isFinite(prices[1]) && prices[1] >= 0 && prices[1] <= 1 ? prices[1] : Math.max(0, 1 - yesPrice);
    const tokenIds = safeJsonArray(m.clobTokenIds);
    const clobTokenId = tokenIds[0] || null;

    const bestBid = Number(m.bestBid);
    const bestAsk = Number(m.bestAsk);
    const liq = Math.max(0, Number(m.liquidityNum ?? m.liquidity) || 0);
    const vol24h = Math.max(0, Number(m.volume24hr) || 0);
    const { relatedAsset, impliedDirection } = classifyQuestionAssetAndDirection(`${question} ${slug}`);

    // Seed top-of-book estimate until full CLOB /book is hydrated on audit
    const topShareEst = Math.max(50, Math.min(25_000, liq > 0 ? (liq * 0.08) / Math.max(0.05, yesPrice) : 200));
    const seeded = normalizeOrderbookLevels(
      Number.isFinite(bestBid) && bestBid > 0 && bestBid < 1 ? [{ price: bestBid, sizeShares: topShareEst }] : [],
      Number.isFinite(bestAsk) && bestAsk > 0 && bestAsk < 1 ? [{ price: bestAsk, sizeShares: topShareEst }] : [],
    );

    out.push({
      marketId: String(m.id || slug),
      slug,
      venue: "Polymarket",
      question,
      category: String(m.category || (relatedAsset !== "OTHER" ? "Crypto" : "General")),
      relatedAsset,
      impliedDirection,
      yesPrice: Math.max(0.001, Math.min(0.999, yesPrice)),
      noPrice: Math.max(0.001, Math.min(0.999, noPrice)),
      endDateIso: String(m.endDate || m.endDateIso || ""),
      reportedLiquidityUsd: liq,
      volume24hUsd: vol24h,
      clobTokenId,
      bids: seeded.bids,
      asks: seeded.asks,
    });
  }
  return out;
}

function parseKalshiMarkets(raw: unknown): PredictionMarketSnapshot[] {
  if (!raw || typeof raw !== "object") return [];
  const list = (raw as { markets?: unknown[] }).markets;
  if (!Array.isArray(list)) return [];

  const out: PredictionMarketSnapshot[] = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const m = item as Record<string, unknown>;
    const ticker = String(m.ticker || "").trim();
    // Skip synthetic multi-leg cross-category parlays with zero single-contract depth
    if (!ticker || ticker.startsWith("KXMVECROSSCATEGORY")) continue;
    const question = String(m.title || m.subtitle || ticker).trim();

    const yesBid = Number(m.yes_bid_dollars ?? (typeof m.yes_bid === "number" ? m.yes_bid / 100 : NaN));
    const yesAsk = Number(m.yes_ask_dollars ?? (typeof m.yes_ask === "number" ? m.yes_ask / 100 : NaN));
    const last = Number(m.last_price_dollars ?? (typeof m.last_price === "number" ? m.last_price / 100 : NaN));
    const yesPrice =
      Number.isFinite(last) && last > 0 && last < 1
        ? last
        : Number.isFinite(yesBid) && Number.isFinite(yesAsk) && yesBid > 0 && yesAsk < 1
          ? (yesBid + yesAsk) / 2
          : 0.5;

    const liq = Math.max(0, Number(m.liquidity_dollars ?? m.open_interest_fp ?? m.open_interest) || 0);
    const vol = Math.max(0, Number(m.volume_24h_fp ?? m.volume_fp ?? m.volume) || 0);
    const { relatedAsset, impliedDirection } = classifyQuestionAssetAndDirection(`${question} ${ticker}`);

    const seeded = normalizeOrderbookLevels(
      Number.isFinite(yesBid) && yesBid > 0 && yesBid < 1 ? [{ price: yesBid, sizeShares: 500 }] : [],
      Number.isFinite(yesAsk) && yesAsk > 0 && yesAsk < 1 ? [{ price: yesAsk, sizeShares: 500 }] : [],
    );

    out.push({
      marketId: ticker,
      slug: ticker.toLowerCase(),
      venue: "Kalshi",
      question,
      category: String(m.category || "Events"),
      relatedAsset,
      impliedDirection,
      yesPrice: Math.max(0.001, Math.min(0.999, yesPrice)),
      noPrice: Math.max(0.001, Math.min(0.999, 1 - yesPrice)),
      endDateIso: String(m.close_time || m.expiration_time || ""),
      reportedLiquidityUsd: liq,
      volume24hUsd: vol,
      clobTokenId: null,
      bids: seeded.bids,
      asks: seeded.asks,
    });
  }
  return out;
}

function parsePolymarketEvents(raw: unknown): PredictionMarketSnapshot[] {
  if (!Array.isArray(raw)) return [];
  const childMarkets: unknown[] = [];
  for (const ev of raw) {
    if (!ev || typeof ev !== "object") continue;
    const mkts = (ev as { markets?: unknown[] }).markets;
    if (Array.isArray(mkts)) {
      for (const m of mkts) {
        if (m && typeof m === "object" && (m as { closed?: boolean }).closed !== true && (m as { enableOrderBook?: boolean }).enableOrderBook !== false) {
          childMarkets.push(m);
        }
      }
    }
  }
  return parsePolymarketMarkets(childMarkets);
}

export async function fetchPredictionCatalog(
  opts: { demo?: boolean } = {},
  fetcher: typeof fetch = fetch,
): Promise<{ markets: PredictionMarketSnapshot[]; dataSource: DataSourceMode }> {
  if (opts.demo) {
    return { markets: FIXTURE_PREDICTIONS, dataSource: "fixture_demo" };
  }

  const now = Date.now();
  if (predCatalogCache && predCatalogCache.expiresAt > now) {
    return { markets: predCatalogCache.markets, dataSource: predCatalogCache.dataSource };
  }

  const [polyEventsRaw, polyRaw, kalshiRaw] = await Promise.all([
    fetchJsonRetry<unknown>(POLY_CRYPTO_EVENTS_URL, fetcher, 3500, 2),
    fetchJsonRetry<unknown>(POLY_GAMMA_URL, fetcher, 3500, 2),
    fetchJsonRetry<unknown>(KALSHI_MARKETS_URL, fetcher, 3500, 2),
  ]);

  const seenIds = new Set<string>();
  const combined: PredictionMarketSnapshot[] = [];
  for (const m of [
    ...parsePolymarketEvents(polyEventsRaw),
    ...parsePolymarketMarkets(polyRaw),
    ...parseKalshiMarkets(kalshiRaw),
  ]) {
    if (!seenIds.has(m.marketId)) {
      seenIds.add(m.marketId);
      combined.push(m);
    }
  }
  if (combined.length > 0) {
    predCatalogCache = { expiresAt: now + CACHE_TTL_MS, markets: combined, dataSource: "live" };
    return { markets: combined, dataSource: "live" };
  }

  return { markets: FIXTURE_PREDICTIONS, dataSource: "fixture_fallback" };
}

export function matchPredictionMarket(
  query: string,
  markets: PredictionMarketSnapshot[],
): PredictionMarketSnapshot | null {
  const clean = validateMarketQuery(query, "market_query").toLowerCase();

  return (
    markets.find((m) => m.marketId.toLowerCase() === clean) ??
    markets.find((m) => m.slug.toLowerCase() === clean) ??
    markets.find((m) => m.clobTokenId?.toLowerCase() === clean) ??
    markets.find((m) => m.relatedAsset.toLowerCase() === clean) ??
    markets.find((m) => m.slug.toLowerCase().includes(clean) || m.question.toLowerCase().includes(clean)) ??
    null
  );
}

/** Hydrates real multi-level CLOB / Kalshi orderbook depth for an audited prediction market. */
export async function hydratePredictionOrderbook(
  market: PredictionMarketSnapshot,
  opts: { demo?: boolean } = {},
  fetcher: typeof fetch = fetch,
): Promise<{ market: PredictionMarketSnapshot; bookLive: boolean }> {
  if (opts.demo) {
    return { market, bookLive: false };
  }

  if (market.venue === "Polymarket" && market.clobTokenId) {
    const book = await fetchJsonRetry<{
      bids?: Array<{ price?: string | number; size?: string | number }>;
      asks?: Array<{ price?: string | number; size?: string | number }>;
    }>(`${POLY_CLOB_BOOK_URL}?token_id=${encodeURIComponent(market.clobTokenId)}`, fetcher, 3500, 2);

    if (book && (Array.isArray(book.bids) || Array.isArray(book.asks))) {
      const normalized = normalizeOrderbookLevels(
        (book.bids ?? []).map((b) => ({ price: Number(b.price), sizeShares: Number(b.size) })),
        (book.asks ?? []).map((a) => ({ price: Number(a.price), sizeShares: Number(a.size) })),
      );
      return {
        market: { ...market, bids: normalized.bids, asks: normalized.asks },
        bookLive: true,
      };
    }
  }

  if (market.venue === "Kalshi") {
    const ob = await fetchJsonRetry<{
      orderbook_fp?: { yes_dollars?: Array<[string | number, string | number]>; no_dollars?: Array<[string | number, string | number]> };
      orderbook?: { yes?: Array<[number, number]>; no?: Array<[number, number]> };
    }>(`${KALSHI_MARKET_DETAIL_PREFIX}/${encodeURIComponent(market.marketId)}/orderbook`, fetcher, 3500, 2);

    if (ob?.orderbook_fp) {
      const yesBids = (ob.orderbook_fp.yes_dollars ?? []).map(([p, q]) => ({
        price: Number(p),
        sizeShares: Number(q),
      }));
      // Buying YES on Kalshi = matching against NO bids at (1 - noBidPrice)
      const yesAsks = (ob.orderbook_fp.no_dollars ?? []).map(([p, q]) => ({
        price: 1 - Number(p),
        sizeShares: Number(q),
      }));
      const normalized = normalizeOrderbookLevels(yesBids, yesAsks);
      return {
        market: { ...market, bids: normalized.bids, asks: normalized.asks },
        bookLive: true,
      };
    }
    if (ob?.orderbook) {
      const yesBids = (ob.orderbook.yes ?? []).map(([cents, q]) => ({
        price: Number(cents) / 100,
        sizeShares: Number(q),
      }));
      const yesAsks = (ob.orderbook.no ?? []).map(([cents, q]) => ({
        price: 1 - Number(cents) / 100,
        sizeShares: Number(q),
      }));
      const normalized = normalizeOrderbookLevels(yesBids, yesAsks);
      return {
        market: { ...market, bids: normalized.bids, asks: normalized.asks },
        bookLive: true,
      };
    }
  }

  return { market, bookLive: false };
}
