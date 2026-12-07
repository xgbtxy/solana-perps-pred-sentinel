// Minimal x402 v2 resource-server paywall for Solana Mainnet USDC.
// Zero private keys; uses standard Web APIs (fetch/btoa/atob) for Cloudflare Workers & Node 22.

import {
  PLACEHOLDER_SOLANA_PAY_TO,
  SOLANA_MAINNET,
  SOLANA_USDC_MINT,
} from "./core/types.js";

export { PLACEHOLDER_SOLANA_PAY_TO, SOLANA_MAINNET, SOLANA_USDC_MINT };

export interface X402Env {
  PAY_TO?: string;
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
  extra: { name: string; decimals: number; version: string };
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

export function resolvePayTo(env: X402Env): string {
  return isValidSolanaAddress(env.PAY_TO) ? env.PAY_TO : PLACEHOLDER_SOLANA_PAY_TO;
}

export function buildRequirements(
  env: X402Env,
  price: string,
  resource: string,
  description: string,
): PaymentRequirements {
  return {
    scheme: "exact",
    network: env.NETWORK || SOLANA_MAINNET,
    amount: usdToAtomic(price),
    asset: SOLANA_USDC_MINT,
    payTo: resolvePayTo(env),
    maxTimeoutSeconds: 60,
    resource,
    description,
    extra: { name: "USD Coin", decimals: 6, version: "2" },
  };
}

export function paymentRequiredResponse(req: PaymentRequirements, error = "payment required"): Response {
  const body = {
    x402Version: 2,
    error,
    resource: { url: req.resource, description: req.description, mimeType: "application/json" },
    accepts: [req],
  };
  const serialized = JSON.stringify(body);
  return new Response(serialized, {
    status: 402,
    headers: {
      "content-type": "application/json",
      "PAYMENT-REQUIRED": btoa(serialized),
    },
  });
}

export function hasPaymentHeader(headers: Headers): boolean {
  return headers.has("PAYMENT-SIGNATURE") || headers.has("X-PAYMENT");
}

export function readPaymentHeader(headers: Headers): unknown | null {
  const raw = headers.get("PAYMENT-SIGNATURE") ?? headers.get("X-PAYMENT");
  if (!raw || !raw.trim()) return null;
  try {
    const parsed = JSON.parse(atob(raw.trim()));
    if (!parsed || typeof parsed !== "object") return null;
    return parsed;
  } catch {
    return null;
  }
}

export type VerifyResult =
  | { ok: true; settle: () => Promise<Record<string, unknown> | null> }
  | { ok: false; error: string };

export async function verifyPayment(
  env: X402Env,
  headers: Headers,
  req: PaymentRequirements,
  fetcher: typeof fetch = fetch,
): Promise<VerifyResult> {
  const payload = readPaymentHeader(headers);
  if (!payload) return { ok: false, error: "missing or malformed payment header" };

  const base = (env.FACILITATOR_URL || "https://x402.org/facilitator").replace(/\/$/, "");
  const rawHeader = (headers.get("PAYMENT-SIGNATURE") ?? headers.get("X-PAYMENT") ?? "").trim();
  const body = JSON.stringify({
    x402Version: 2,
    paymentPayload: payload,
    paymentHeader: rawHeader,
    paymentRequirements: req,
  });

  try {
    const r = await fetcher(`${base}/verify`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body,
    });
    const j = (await r.json()) as { isValid?: boolean; invalidReason?: string };
    if (!r.ok || !j.isValid) return { ok: false, error: j.invalidReason || "payment invalid" };
  } catch {
    return { ok: false, error: "facilitator unreachable" };
  }

  return {
    ok: true,
    settle: async () => {
      try {
        const r = await fetcher(`${base}/settle`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body,
        });
        if (!r.ok) return null;
        return (await r.json()) as Record<string, unknown>;
      } catch {
        return null;
      }
    },
  };
}

export const isFreeDryRun = (env: X402Env): boolean => String(env.FREE_DRY_RUN).toLowerCase() === "true";
