// Minimal x402 v2 resource-server paywall for Solana Mainnet USDC (primary)
// with optional secondary Base Mainnet USDC rail (eip155:8453).
// Zero private keys; uses standard Web APIs (fetch/btoa/atob) for Cloudflare Workers & Node 22.

import {
  PLACEHOLDER_SOLANA_PAY_TO,
  SOLANA_MAINNET,
  SOLANA_USDC_MINT,
} from "./core/types.js";

export { PLACEHOLDER_SOLANA_PAY_TO, SOLANA_MAINNET, SOLANA_USDC_MINT };

export const BASE_MAINNET = "eip155:8453";
export const BASE_USDC_ASSET = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
export const DEFAULT_BASE_PAY_TO = "0xdd816c84e34e1a4d28480ddd751224abc19be6c9";

const DISABLED_RAIL_VALUES = new Set(["false", "0", "off", "none", "disabled"]);

export interface X402Env {
  PAY_TO?: string;
  X402_BASE_PAY_TO?: string;
  SOLANA_FEE_PAYER?: string;
  NETWORK?: string;
  FACILITATOR_URL?: string;
  FREE_DRY_RUN?: string;
}

export interface PaymentRequirements {
  scheme: "exact";
  network: string;
  amount: string; // atomic USDC units (6 decimals)
  asset: string;
  payTo: string;
  maxTimeoutSeconds: number;
  resource: string;
  description: string;
  extra: { name: string; decimals?: number; version: string; feePayer?: string };
}

/** Converts USD decimal string ("0.01" -> "10000") without floating-point precision loss. */
export function usdToAtomic(price: string): string {
  const [i, f = ""] = price.replace(/^\$/, "").split(".");
  return (BigInt(i || "0") * 1_000_000n + BigInt((f + "000000").slice(0, 6))).toString();
}

/** Validates standard Base58 Solana public key (32..44 Base58 chars, excluding 0, O, I, l). */
export function isValidSolanaAddress(addr: string | undefined): addr is string {
  return !!addr && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(addr);
}

/** Validates standard 20-byte EVM hex address (0x + 40 hex chars). */
export function isValidEvmAddress(addr: string | undefined): addr is string {
  return !!addr && /^0x[0-9a-fA-F]{40}$/.test(addr);
}

export function resolvePayTo(env: X402Env): string {
  return isValidSolanaAddress(env.PAY_TO) ? env.PAY_TO : PLACEHOLDER_SOLANA_PAY_TO;
}

/**
 * Resolves the optional secondary Base Mainnet USDC recipient address:
 * - Defaults to public address DEFAULT_BASE_PAY_TO when env.X402_BASE_PAY_TO is unset or blank.
 * - Returns null (disabling secondary Base rail) when set to a disable keyword or malformed address.
 */
export function resolveBasePayTo(env: X402Env): string | null {
  const raw = typeof env.X402_BASE_PAY_TO === "string" ? env.X402_BASE_PAY_TO.trim() : "";
  if (!raw) return DEFAULT_BASE_PAY_TO;
  if (DISABLED_RAIL_VALUES.has(raw.toLowerCase())) return null;
  return isValidEvmAddress(raw) ? raw : null;
}

/**
 * Normalizes CAIP-2 and x402 v1 legacy network aliases while keeping Base58 Solana genesis hashes case-exact
 * and never conflating testnets (base-sepolia, eip155:84532, solana-devnet) with mainnet rails.
 */
export function normalizeNetworkId(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  const lower = trimmed.toLowerCase();
  if (lower === "eip155:8453" || lower === "base" || lower === "base-mainnet") {
    return BASE_MAINNET;
  }
  if (
    trimmed === SOLANA_MAINNET ||
    lower === "solana" ||
    lower === "solana-mainnet" ||
    lower === "solana-mainnet-beta"
  ) {
    return SOLANA_MAINNET;
  }
  if (lower.startsWith("eip155:")) {
    return lower;
  }
  return trimmed;
}

function toV1NetworkName(canonicalNetwork: string): string | null {
  if (canonicalNetwork === BASE_MAINNET) return "base";
  if (canonicalNetwork === SOLANA_MAINNET) return "solana";
  return null;
}

export function buildRequirements(
  env: X402Env,
  price: string,
  resource: string,
  description: string,
): PaymentRequirements {
  const trimmedFeePayer = env.SOLANA_FEE_PAYER?.trim();
  const feePayer = isValidSolanaAddress(trimmedFeePayer) ? trimmedFeePayer : undefined;
  return {
    scheme: "exact",
    network: env.NETWORK || SOLANA_MAINNET,
    amount: usdToAtomic(price),
    asset: SOLANA_USDC_MINT,
    payTo: resolvePayTo(env),
    maxTimeoutSeconds: 60,
    resource,
    description,
    extra: {
      name: "USD Coin",
      decimals: 6,
      version: "2",
      ...(feePayer ? { feePayer } : {}),
    },
  };
}

export function buildBaseRequirements(
  env: X402Env,
  price: string,
  resource: string,
  description: string,
): PaymentRequirements | null {
  const basePayTo = resolveBasePayTo(env);
  if (!basePayTo) return null;
  return {
    scheme: "exact",
    network: BASE_MAINNET,
    amount: usdToAtomic(price),
    asset: BASE_USDC_ASSET,
    payTo: basePayTo,
    maxTimeoutSeconds: 60,
    resource,
    description,
    extra: { name: "USD Coin", version: "2" },
  };
}

export function buildAccepts(
  env: X402Env,
  price: string,
  resource: string,
  description: string,
  baseFirst = false,
): PaymentRequirements[] {
  const primary = buildRequirements(env, price, resource, description);
  const secondary = buildBaseRequirements(env, price, resource, description);
  if (!secondary || normalizeNetworkId(primary.network) === normalizeNetworkId(secondary.network)) {
    return [primary];
  }
  return baseFirst ? [secondary, primary] : [primary, secondary];
}

const FACILITATOR_TIMEOUT_MS = 8000;

/** UTF-8 safe Base64 encoder that never throws on non-Latin-1 characters. */
export function utf8ToBase64(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

/** UTF-8 safe Base64 / Base64URL decoder with strict character & padding validation. */
export function decodeUtf8Base64(b64: string): string {
  const normalized = b64.trim().replace(/-/g, "+").replace(/_/g, "/");
  if (!normalized || /[^A-Za-z0-9+/=]/.test(normalized)) {
    throw new Error("invalid base64");
  }
  const unpadded = normalized.replace(/=+$/, "");
  const padCheck = normalized.length - unpadded.length;
  if (padCheck > 2 || unpadded.length % 4 === 1) {
    throw new Error("invalid base64 padding");
  }
  const padded = unpadded + "=".repeat((4 - (unpadded.length % 4)) % 4);
  const bin = atob(padded);
  const bytes = Uint8Array.from(bin, (ch) => ch.charCodeAt(0));
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}

export function paymentRequiredResponse(
  reqs: PaymentRequirements | readonly PaymentRequirements[],
  error = "payment required",
): Response {
  const accepts = Array.isArray(reqs) ? [...reqs] : [reqs as PaymentRequirements];
  const primary = accepts[0];
  const body = {
    x402Version: 2,
    error,
    resource: { url: primary.resource, description: primary.description, mimeType: "application/json" },
    accepts,
  };
  const serialized = JSON.stringify(body);
  return new Response(serialized, {
    status: 402,
    headers: {
      "content-type": "application/json",
      "PAYMENT-REQUIRED": utf8ToBase64(serialized),
    },
  });
}

export function hasPaymentHeader(headers: Headers): boolean {
  return headers.has("PAYMENT-SIGNATURE") || headers.has("X-PAYMENT");
}

function extractRawPaymentHeader(headers: Headers): string | null {
  const v2Raw = headers.get("PAYMENT-SIGNATURE");
  const v1Raw = headers.get("X-PAYMENT");
  const v2 = v2Raw !== null ? v2Raw.trim() : "";
  const v1 = v1Raw !== null ? v1Raw.trim() : "";
  if (v2Raw !== null && !v2 && v1Raw === null) return null;
  if (v1Raw !== null && !v1 && v2Raw === null) return null;
  if (v2 && v1 && v2 !== v1) return null;
  return v2 || v1 || null;
}

export function readPaymentHeader(headers: Headers): Record<string, unknown> | null {
  const raw = extractRawPaymentHeader(headers);
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(decodeUtf8Base64(raw));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function addressesEqual(canonicalNetwork: string, a: string, b: string): boolean {
  if (canonicalNetwork.startsWith("eip155:")) {
    return a.trim().toLowerCase() === b.trim().toLowerCase();
  }
  return a.trim() === b.trim();
}

function isLegacyNetworklessSolanaTxPayload(inner: Record<string, unknown>): boolean {
  if ("authorization" in inner && inner.authorization !== undefined) return false;
  if ("signature" in inner && typeof inner.signature === "string" && /^0x[0-9a-fA-F]+$/.test(inner.signature)) {
    return false;
  }
  if (typeof inner.solanaTxBase64 === "string" && inner.solanaTxBase64.trim().length > 0) return true;
  if (typeof inner.serializedTransaction === "string" && inner.serializedTransaction.trim().length > 0) return true;
  if (
    typeof inner.transaction === "string" &&
    inner.transaction.trim().length > 0 &&
    !/^0x[0-9a-fA-F]+$/.test(inner.transaction.trim())
  ) {
    return true;
  }
  return false;
}

export type MatchPaymentResult =
  | { ok: true; requirement: PaymentRequirements; payloadVersion: 1 | 2 }
  | { ok: false; error: string };

/**
 * Fail-closed matcher that binds a client's x402 paymentPayload to the server-authoritative
 * `accepts[i]` entry matching its network, verifying any echoed scheme/asset/payTo/amount fields.
 */
export function matchPaymentRequirements(
  payload: unknown,
  accepts: readonly PaymentRequirements[],
): MatchPaymentResult {
  if (!isPlainObject(payload)) {
    return { ok: false, error: "missing or malformed payment header" };
  }
  if (accepts.length === 0) {
    return { ok: false, error: "no payment rails configured" };
  }

  let payloadVersion: 1 | 2 = 2;
  if ("x402Version" in payload && payload.x402Version !== undefined) {
    if (payload.x402Version !== 1 && payload.x402Version !== 2) {
      return { ok: false, error: "unsupported x402Version in paymentPayload" };
    }
    payloadVersion = payload.x402Version;
  }

  let accepted: Record<string, unknown> | null = null;
  if ("accepted" in payload && payload.accepted !== undefined) {
    if (!isPlainObject(payload.accepted)) {
      return { ok: false, error: "malformed accepted requirements in paymentPayload" };
    }
    accepted = payload.accepted;
  }

  if (!("payload" in payload) || !isPlainObject(payload.payload)) {
    return { ok: false, error: "missing or malformed payload in paymentPayload" };
  }
  const inner = payload.payload;

  const declaredNetworks: Array<{ raw: string; canonical: string }> = [];
  for (const [sourceObj, key] of [
    [accepted, "network"],
    [payload, "network"],
    [inner, "network"],
  ] as const) {
    if (sourceObj && key in sourceObj && sourceObj[key] !== undefined) {
      const val = sourceObj[key];
      if (typeof val !== "string" || !val.trim()) {
        return { ok: false, error: "invalid network in paymentPayload" };
      }
      declaredNetworks.push({ raw: val.trim(), canonical: normalizeNetworkId(val) });
    }
  }

  if (declaredNetworks.length > 1) {
    const first = declaredNetworks[0].canonical;
    if (!declaredNetworks.every((n) => n.canonical === first)) {
      return { ok: false, error: "conflicting network fields in paymentPayload" };
    }
  }

  let matched: PaymentRequirements | undefined;
  if (declaredNetworks.length > 0) {
    const targetCanonical = declaredNetworks[0].canonical;
    matched = accepts.find((a) => normalizeNetworkId(a.network) === targetCanonical);
    if (!matched) {
      return { ok: false, error: `unsupported payment network: ${declaredNetworks[0].raw}` };
    }
  } else if (isLegacyNetworklessSolanaTxPayload(inner)) {
    matched = accepts.find((a) => normalizeNetworkId(a.network).startsWith("solana"));
    if (!matched) {
      return { ok: false, error: "Solana payment rail not available" };
    }
  } else {
    return { ok: false, error: "missing payment network in paymentPayload" };
  }

  const matchedCanonical = normalizeNetworkId(matched.network);
  const isEvm = matchedCanonical.startsWith("eip155:");
  const isSolana = matchedCanonical.startsWith("solana");

  // Cross-rail payload confusion guard
  if (isEvm && ("solanaTxBase64" in inner || "serializedTransaction" in inner)) {
    return { ok: false, error: "Solana transaction payload cannot settle on EVM rail" };
  }
  if (isSolana && "authorization" in inner && inner.authorization !== undefined) {
    return { ok: false, error: "EVM authorization payload cannot settle on Solana rail" };
  }

  if ("scheme" in payload && payload.scheme !== undefined && payload.scheme !== matched.scheme) {
    return { ok: false, error: "unsupported payment scheme" };
  }

  if (accepted) {
    if ("scheme" in accepted && accepted.scheme !== undefined && accepted.scheme !== matched.scheme) {
      return { ok: false, error: "accepted.scheme mismatch" };
    }
    if ("asset" in accepted && accepted.asset !== undefined) {
      if (typeof accepted.asset !== "string" || !addressesEqual(matchedCanonical, accepted.asset, matched.asset)) {
        return { ok: false, error: "accepted.asset mismatch" };
      }
    }
    if ("payTo" in accepted && accepted.payTo !== undefined) {
      if (typeof accepted.payTo !== "string" || !addressesEqual(matchedCanonical, accepted.payTo, matched.payTo)) {
        return { ok: false, error: "accepted.payTo mismatch" };
      }
    }
    if ("amount" in accepted && accepted.amount !== undefined) {
      if (
        typeof accepted.amount !== "string" ||
        !/^\d+$/.test(accepted.amount) ||
        BigInt(accepted.amount) !== BigInt(matched.amount)
      ) {
        return { ok: false, error: "accepted.amount mismatch" };
      }
    }
  }

  if (isEvm && "authorization" in inner && inner.authorization !== undefined) {
    if (!isPlainObject(inner.authorization)) {
      return { ok: false, error: "malformed EVM authorization in paymentPayload" };
    }
    const auth = inner.authorization;
    if ("to" in auth && auth.to !== undefined) {
      if (typeof auth.to !== "string" || !addressesEqual(matchedCanonical, auth.to, matched.payTo)) {
        return { ok: false, error: "authorization.to does not match Base payTo" };
      }
    }
    if ("value" in auth && auth.value !== undefined) {
      const valStr =
        typeof auth.value === "number" && Number.isSafeInteger(auth.value) && auth.value >= 0
          ? String(auth.value)
          : typeof auth.value === "string"
            ? auth.value.trim()
            : "";
      if (!/^\d+$/.test(valStr) || BigInt(valStr) !== BigInt(matched.amount)) {
        return { ok: false, error: "authorization.value does not match required amount" };
      }
    }
  }

  return { ok: true, requirement: matched, payloadVersion };
}

export type SettleResult =
  | { ok: true; receipt: Record<string, unknown> }
  | { ok: false; error: string };

export type VerifyResult =
  | { ok: true; matchedRequirements: PaymentRequirements; settle: () => Promise<SettleResult> }
  | { ok: false; error: string };

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  fetcher: typeof fetch,
  timeoutMs = FACILITATOR_TIMEOUT_MS,
): Promise<Response> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetcher(url, { ...init, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

export async function verifyPayment(
  env: X402Env,
  headers: Headers,
  reqs: PaymentRequirements | readonly PaymentRequirements[],
  fetcher: typeof fetch = fetch,
): Promise<VerifyResult> {
  const rawHeader = extractRawPaymentHeader(headers);
  const payload = readPaymentHeader(headers);
  if (!rawHeader || !payload) return { ok: false, error: "missing or malformed payment header" };

  const accepts = Array.isArray(reqs) ? reqs : [reqs as PaymentRequirements];
  const matchedResult = matchPaymentRequirements(payload, accepts);
  if (!matchedResult.ok) return { ok: false, error: matchedResult.error };

  const { requirement: matchedReq, payloadVersion } = matchedResult;
  let facilitatorRequirements: Record<string, unknown> = { ...matchedReq };
  if (payloadVersion === 1) {
    const v1Net = toV1NetworkName(normalizeNetworkId(matchedReq.network));
    if (!v1Net) return { ok: false, error: `x402 v1 unsupported on network: ${matchedReq.network}` };
    facilitatorRequirements = {
      ...matchedReq,
      network: v1Net,
      maxAmountRequired: matchedReq.amount,
      mimeType: "application/json",
    };
  }

  const base = (env.FACILITATOR_URL || "https://x402.org/facilitator").replace(/\/$/, "");
  const body = JSON.stringify({
    x402Version: payloadVersion,
    paymentPayload: payload,
    paymentHeader: rawHeader,
    paymentRequirements: facilitatorRequirements,
  });

  try {
    const r = await fetchWithTimeout(
      `${base}/verify`,
      { method: "POST", headers: { "content-type": "application/json" }, body },
      fetcher,
    );
    let j: { isValid?: boolean; invalidReason?: string; error?: string } | null = null;
    try {
      const parsed: unknown = await r.json();
      if (isPlainObject(parsed)) j = parsed as { isValid?: boolean; invalidReason?: string; error?: string };
    } catch {
      j = null;
    }
    if (!r.ok || !j || j.isValid !== true) {
      const reason =
        (j && typeof j.invalidReason === "string" && j.invalidReason) ||
        (j && typeof j.error === "string" && j.error) ||
        "payment invalid";
      return { ok: false, error: reason };
    }
  } catch {
    return { ok: false, error: "facilitator unreachable" };
  }

  return {
    ok: true,
    matchedRequirements: matchedReq,
    settle: async (): Promise<SettleResult> => {
      try {
        const r = await fetchWithTimeout(
          `${base}/settle`,
          { method: "POST", headers: { "content-type": "application/json" }, body },
          fetcher,
        );
        let j: Record<string, unknown> | null = null;
        try {
          const parsed: unknown = await r.json();
          if (isPlainObject(parsed)) j = parsed;
        } catch {
          j = null;
        }
        if (!r.ok) {
          const detail =
            j && typeof (j.errorReason ?? j.error) === "string"
              ? `: ${String(j.errorReason ?? j.error)}`
              : "";
          return { ok: false, error: `settlement failed (HTTP ${r.status}${detail})` };
        }
        if (!j || (j.success !== true && j.settled !== true)) {
          return {
            ok: false,
            error:
              j && typeof (j.errorReason ?? j.error) === "string"
                ? String(j.errorReason ?? j.error)
                : "settlement rejected",
          };
        }
        return { ok: true, receipt: j };
      } catch {
        return { ok: false, error: "settlement unreachable" };
      }
    },
  };
}

export const isFreeDryRun = (env: X402Env): boolean => String(env.FREE_DRY_RUN).toLowerCase() === "true";
