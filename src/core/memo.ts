// Deterministic SHA-256 canonical JSON hashing & UNSIGNED Solana Memo v2 instruction builder.
// Holds zero private keys (keys: []); any trader or keeper wallet can attach the instruction.

import { createHash } from "node:crypto";
import { MEMO_PROGRAM_ID, type SolanaMemoAttestation } from "./types.js";

/** Recursively sorts object keys and omits undefined properties for canonical hashing. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) {
    return "[" + value.map((item) => canonicalJson(item)).join(",") + "]";
  }
  if (value !== null && typeof value === "object") {
    const obj = value as Record<string, unknown>;
    const pairs = Object.keys(obj)
      .sort()
      .filter((k) => obj[k] !== undefined)
      .map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`);
    return "{" + pairs.join(",") + "}";
  }
  return JSON.stringify(value ?? null);
}

export function sha256Hex(payload: unknown): string {
  const serialized = typeof payload === "string" ? payload : canonicalJson(payload);
  return createHash("sha256").update(serialized, "utf8").digest("hex");
}

function utf8ToBase64(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

/**
 * Builds an UNSIGNED Solana Memo v2 (`MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr`)
 * decision attestation with `keys: []` (zero private keys / zero signers held by server).
 */
export function buildMemoAttestation(
  scope: "perps-radar" | "pred-depth" | "cross-div" | "compare-matrix" | "onchain-health" | "pretrade-guard",
  subject: string,
  verdict: string,
  decisionPayload: Record<string, unknown>,
): SolanaMemoAttestation {
  const cleanSubject = subject.replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 36);
  const cleanVerdict = verdict.replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 36);
  const digestSha256 = sha256Hex(decisionPayload);
  const dataUtf8 = `sol-perps-pred:v1:${scope}:${cleanSubject}:${cleanVerdict}:${digestSha256}`;

  return {
    schema: "solana-perps-pred-memo-v1",
    decisionPayload,
    decisionDigest: digestSha256,
    instruction: {
      programId: MEMO_PROGRAM_ID,
      keys: [],
      dataUtf8,
      dataBase64: utf8ToBase64(dataUtf8),
      digestSha256,
    },
  };
}
