// Direct Solana Mainnet-Beta L1 JSON-RPC telemetry & deterministic Anchor/SPL binary account decoder.
// Verifies live Slot/Epoch, Jupiter JLP Pool (5BUwFW4nRbftYTDMbgxykoFWqWHPzahFSNAaaaJtVKsq) AUM +
// 6 Custody accounts + SPL Token Vault balances, and Jupiter Perps / Drift V2 program executability.
// Supports 4-node public RPC failover with soft cooldown, 2-round parallel batched reads (<=10 accounts/call),
// 45s healthy edge cache, and strict Fail-Closed degradation.

import { buildMemoAttestation } from "./memo.js";
import {
  DRIFT_STATE_PDA,
  DRIFT_V2_PROGRAM_ID,
  JUPITER_JLP_POOL_ADDRESS,
  JUPITER_PERPS_PROGRAM_ID,
  READ_ONLY_DISCLAIMER,
  SOLANA_MAINNET,
  type DataSourceMode,
  type JlpCustodyOnchainInfo,
  type PreTradeVerdict,
  type SolanaOnchainL1Status,
  type SolanaOnchainPerpsHealthReport,
  type SolanaOnchainSnapshot,
  type SolanaProgramHealthInfo,
} from "./types.js";

export const DEFAULT_SOLANA_RPC_ENDPOINTS = [
  "https://solana-rpc.publicnode.com",
  "https://api.mainnet-beta.solana.com",
  "https://solana-rpc.debridge.finance",
  "https://solana.api.pocket.network",
] as const;

const BPF_UPGRADEABLE_LOADER = "BPFLoaderUpgradeab1e11111111111111111111111";
const SPL_TOKEN_PROGRAM_IDS = new Set([
  "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
  "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
]);
export const JLP_POOL_DISCRIMINATOR = new Uint8Array([0xf1, 0x9a, 0x6d, 0x04, 0x11, 0xb1, 0x6d, 0xbc]);
export const JLP_CUSTODY_DISCRIMINATOR = new Uint8Array([0x01, 0xb8, 0x30, 0x51, 0x5d, 0x83, 0x3f, 0x91]);
const FIXTURE_ISO = "2026-12-07T00:00:00.000Z";
const FIXTURE_MS = Date.parse(FIXTURE_ISO);
export const RPC_CALL_TIMEOUT_MS = 6_000;
export const RPC_ENDPOINT_BUDGET_MS = 8_000;
export const RPC_TOTAL_DEADLINE_MS = 14_000;
export const MAX_ACCOUNTS_PER_RPC_CALL = 10;
export const ONCHAIN_CACHE_TTL_MS = 45_000;
const ENDPOINT_COOLDOWN_MS = 180_000;

function hasAnchorDiscriminator(bytes: Uint8Array, expected: Uint8Array): boolean {
  if (bytes.byteLength < expected.byteLength) return false;
  for (let i = 0; i < expected.byteLength; i++) {
    if (bytes[i] !== expected[i]) return false;
  }
  return true;
}

/** Strips path and query secrets (e.g. ?api-key=... or /v2/<key>) from RPC URLs before external output. */
export function redactRpcEndpoint(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).origin;
  } catch {
    return "<redacted-rpc>";
  }
}

export const KNOWN_JLP_MINTS: Readonly<Record<string, string>> = Object.freeze({
  So11111111111111111111111111111111111111112: "SOL",
  "7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs": "ETH",
  "3NZ9JMVBmGAqocybic2c7LQCJScmgsAZ6vQqTDzcqmJh": "WBTC",
  EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v: "USDC",
  Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB: "USDT",
  JuprjznTrTSp2UFa3ZBUFgwdAmtZCq4MQCwysN55USD: "JupUSD",
});

const B58_ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

export function encodeBase58(bytes: Uint8Array): string {
  if (bytes.length === 0) return "";
  let num = 0n;
  for (let i = 0; i < bytes.length; i++) {
    num = (num << 8n) + BigInt(bytes[i]);
  }
  let out = "";
  while (num > 0n) {
    out = B58_ALPHABET[Number(num % 58n)] + out;
    num /= 58n;
  }
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] === 0) out = "1" + out;
    else break;
  }
  return out || "1";
}

export function decodeBase58(str: string, expectedLen = 32): Uint8Array {
  if (!str || typeof str !== "string") {
    throw new Error("Base58 string must be non-empty");
  }
  let num = 0n;
  for (let i = 0; i < str.length; i++) {
    const idx = B58_ALPHABET.indexOf(str[i]);
    if (idx < 0) throw new Error(`Invalid Base58 character "${str[i]}"`);
    num = num * 58n + BigInt(idx);
  }
  const tail: number[] = [];
  while (num > 0n) {
    tail.push(Number(num & 0xffn));
    num >>= 8n;
  }
  tail.reverse();

  let leadingZeros = 0;
  for (let i = 0; i < str.length; i++) {
    if (str[i] === "1") leadingZeros++;
    else break;
  }

  const rawLen = leadingZeros + tail.length;
  if (expectedLen > 0 && rawLen !== expectedLen) {
    throw new Error(`Decoded Base58 length ${rawLen} does not match expected ${expectedLen} bytes`);
  }
  const out = new Uint8Array(rawLen);
  out.set(tail, leadingZeros);
  return out;
}

export function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64.trim());
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

function asBytes(input: string | Uint8Array): Uint8Array {
  return typeof input === "string" ? base64ToBytes(input) : input;
}

export interface DecodedJlpPoolHeader {
  name: string;
  dataBytes: number;
  custodyCount: number;
  custodyAddresses: string[];
  aumUsd: number;
  aumUsdRaw: string;
}

/**
 * Decodes Jupiter Perps Pool Anchor account (`5BUwFW4nRbftYTDMbgxykoFWqWHPzahFSNAaaaJtVKsq`):
 * [0..8] Anchor discriminator
 * [8..12] u32 LE name length, [12..12+nameLen] UTF-8 pool name
 * [vecOffset..vecOffset+4] u32 LE custodies length, followed by N * 32-byte custody pubkeys
 * [afterCustodies..afterCustodies+16] u128 LE aum_usd (USD scaled by 1e6)
 */
export function decodeJlpPoolAccount(input: string | Uint8Array): DecodedJlpPoolHeader {
  const bytes = asBytes(input);
  if (bytes.byteLength < 33) {
    throw new Error(`JLP Pool account buffer too short: ${bytes.byteLength} bytes`);
  }
  if (!hasAnchorDiscriminator(bytes, JLP_POOL_DISCRIMINATOR)) {
    throw new Error("Invalid JLP Pool Anchor discriminator");
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const nameLen = view.getUint32(8, true);
  if (nameLen === 0 || nameLen > 64 || 12 + nameLen + 4 > bytes.byteLength) {
    throw new Error(`Invalid JLP Pool name length: ${nameLen}`);
  }
  const name = new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(12, 12 + nameLen));
  const vecOffset = 12 + nameLen;
  const custodyCount = view.getUint32(vecOffset, true);
  if (custodyCount === 0 || custodyCount > 16) {
    throw new Error(`Invalid JLP Pool custody count: ${custodyCount}`);
  }
  const afterCustodies = vecOffset + 4 + custodyCount * 32;
  if (afterCustodies + 16 > bytes.byteLength) {
    throw new Error(
      `Truncated JLP Pool custody/AUM region: need ${afterCustodies + 16} bytes, got ${bytes.byteLength}`,
    );
  }

  const custodyAddresses: string[] = [];
  for (let i = 0; i < custodyCount; i++) {
    const start = vecOffset + 4 + i * 32;
    custodyAddresses.push(encodeBase58(bytes.subarray(start, start + 32)));
  }

  const aumLo = view.getBigUint64(afterCustodies, true);
  const aumHi = view.getBigUint64(afterCustodies + 8, true);
  const aumUsdRaw = aumLo + (aumHi << 64n);
  if (aumUsdRaw <= 0n) {
    throw new Error("Decoded JLP Pool aumUsdRaw must be positive");
  }

  // Convert 1e6-scaled u128 micro-USD to 2-decimal USD without BigInt->Number overflow
  const wholeCents = aumUsdRaw / 10_000n;
  const subCents = Number(aumUsdRaw % 10_000n) / 10_000;
  const aumUsd = Math.round(Number(wholeCents) + subCents) / 100;

  return {
    name,
    dataBytes: bytes.byteLength,
    custodyCount,
    custodyAddresses,
    aumUsd,
    aumUsdRaw: aumUsdRaw.toString(),
  };
}

export interface DecodedCustodyHeader {
  address: string;
  symbol: string;
  poolPubkey: string;
  mint: string;
  tokenAccount: string;
  decimals: number;
  isStable: boolean;
  poolVerified: boolean;
  accountBytes: number;
  lamports: number;
}

/**
 * Decodes Jupiter Perps Custody Anchor account header:
 * [0..8] Anchor discriminator
 * [8..40] pool pubkey (32B), [40..72] mint pubkey (32B), [72..104] SPL tokenAccount pubkey (32B)
 * [104] u8 decimals, [105] bool isStable
 */
export function decodeCustodyAccount(
  address: string,
  input: string | Uint8Array,
  lamports = 0,
): DecodedCustodyHeader {
  const bytes = asBytes(input);
  if (bytes.byteLength < 106) {
    throw new Error(`JLP Custody account ${address} too short: ${bytes.byteLength} bytes`);
  }
  if (!hasAnchorDiscriminator(bytes, JLP_CUSTODY_DISCRIMINATOR)) {
    throw new Error(`Invalid JLP Custody Anchor discriminator on ${address}`);
  }
  const poolPubkey = encodeBase58(bytes.subarray(8, 40));
  const mint = encodeBase58(bytes.subarray(40, 72));
  const tokenAccount = encodeBase58(bytes.subarray(72, 104));
  const decimals = bytes[104];
  const rawStable = bytes[105];
  if (decimals > 18) {
    throw new Error(`Invalid token decimals ${decimals} on custody ${address}`);
  }
  if (rawStable !== 0 && rawStable !== 1) {
    throw new Error(`Invalid boolean byte ${rawStable} for custody.isStable on ${address}`);
  }

  return {
    address,
    symbol: KNOWN_JLP_MINTS[mint] ?? `${mint.slice(0, 4)}..${mint.slice(-4)}`,
    poolPubkey,
    mint,
    tokenAccount,
    decimals,
    isStable: rawStable === 1,
    poolVerified: poolPubkey === JUPITER_JLP_POOL_ADDRESS,
    accountBytes: bytes.byteLength,
    lamports,
  };
}

export interface DecodedSplVault {
  vaultMint: string;
  vaultMintVerified: boolean;
  rawAmount: string;
  uiAmount: number;
}

/**
 * Decodes standard SPL Token Account (`165` bytes; mint at [0..32], u64 LE amount at [64..72]).
 */
export function decodeSplTokenVaultBalance(
  input: string | Uint8Array,
  decimals: number,
  expectedMint?: string,
): DecodedSplVault {
  const bytes = asBytes(input);
  if (bytes.byteLength < 72) {
    throw new Error(`SPL Token vault account too short: ${bytes.byteLength} bytes`);
  }
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 18) {
    throw new Error(`Invalid SPL decimals: ${decimals}`);
  }
  const vaultMint = encodeBase58(bytes.subarray(0, 32));
  const vaultMintVerified = expectedMint ? vaultMint === expectedMint : true;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const rawAmount = view.getBigUint64(64, true);

  const scale = 10n ** BigInt(decimals);
  const whole = rawAmount / scale;
  const frac = Number(rawAmount % scale) / Number(scale);
  const uiAmount = Math.round((Number(whole) + frac) * 10_000) / 10_000;

  return {
    vaultMint,
    vaultMintVerified,
    rawAmount: rawAmount.toString(),
    uiAmount,
  };
}

/** Binary encoder used by deterministic tests and mock RPC fixtures to synthesize real Anchor Pool bytes. */
export function encodeJlpPoolAccountBase64(params: {
  name: string;
  custodyAddresses: string[];
  aumUsdRaw: bigint;
  totalBytes?: number;
}): string {
  const nameBytes = new TextEncoder().encode(params.name);
  const afterCustodies = 12 + nameBytes.length + 4 + params.custodyAddresses.length * 32;
  const totalLen = Math.max(params.totalBytes ?? 2000, afterCustodies + 16);
  const buf = new Uint8Array(totalLen);
  // Deterministic 8-byte Anchor discriminator tag
  buf.set([0xf1, 0x9a, 0x6d, 0x04, 0x11, 0xb1, 0x6d, 0xbc], 0);
  const view = new DataView(buf.buffer);
  view.setUint32(8, nameBytes.length, true);
  buf.set(nameBytes, 12);
  const vecOffset = 12 + nameBytes.length;
  view.setUint32(vecOffset, params.custodyAddresses.length, true);
  params.custodyAddresses.forEach((addr, idx) => {
    buf.set(decodeBase58(addr, 32), vecOffset + 4 + idx * 32);
  });
  const lo = params.aumUsdRaw & 0xffffffffffffffffn;
  const hi = params.aumUsdRaw >> 64n;
  view.setBigUint64(afterCustodies, lo, true);
  view.setBigUint64(afterCustodies + 8, hi, true);
  return bytesToBase64(buf);
}

/** Binary encoder for Jupiter Perps Custody Anchor account header. */
export function encodeCustodyAccountBase64(params: {
  poolAddress?: string;
  mint: string;
  tokenAccount: string;
  decimals: number;
  isStable: boolean;
  totalBytes?: number;
}): string {
  const totalLen = Math.max(params.totalBytes ?? 2000, 106);
  const buf = new Uint8Array(totalLen);
  buf.set([0x01, 0xb8, 0x30, 0x51, 0x5d, 0x83, 0x3f, 0x91], 0);
  buf.set(decodeBase58(params.poolAddress ?? JUPITER_JLP_POOL_ADDRESS, 32), 8);
  buf.set(decodeBase58(params.mint, 32), 40);
  buf.set(decodeBase58(params.tokenAccount, 32), 72);
  buf[104] = params.decimals;
  buf[105] = params.isStable ? 1 : 0;
  return bytesToBase64(buf);
}

/** Binary encoder for standard 165-byte SPL Token Vault account. */
export function encodeSplTokenVaultBase64(params: {
  mint: string;
  owner?: string;
  rawAmount: bigint;
}): string {
  const buf = new Uint8Array(165);
  buf.set(decodeBase58(params.mint, 32), 0);
  buf.set(decodeBase58(params.owner ?? JUPITER_JLP_POOL_ADDRESS, 32), 32);
  const view = new DataView(buf.buffer);
  view.setBigUint64(64, params.rawAmount, true);
  return bytesToBase64(buf);
}

export const FIXTURE_ONCHAIN_SNAPSHOT: SolanaOnchainSnapshot = {
  rpcEndpoint: "https://solana-rpc.publicnode.com",
  slot: 478_414_290,
  epoch: 1107,
  slotIndex: 190_290,
  slotsInEpoch: 432_000,
  programs: [
    {
      name: "Jupiter Perps",
      programId: JUPITER_PERPS_PROGRAM_ID,
      executable: true,
      lamports: 1_141_552,
      owner: BPF_UPGRADEABLE_LOADER,
    },
    {
      name: "Drift Protocol V2",
      programId: DRIFT_V2_PROGRAM_ID,
      executable: true,
      lamports: 49_155_476,
      owner: BPF_UPGRADEABLE_LOADER,
      stateAccount: {
        address: DRIFT_STATE_PDA,
        dataBytes: 992,
        ownerVerified: true,
      },
    },
  ],
  jlpPool: {
    address: JUPITER_JLP_POOL_ADDRESS,
    name: "Pool",
    ownerVerified: true,
    dataBytes: 2000,
    aumUsd: 580_849_897.38,
    aumUsdRaw: "580849897380000",
    custodyCount: 6,
    decodedFields: [
      "name",
      "custodies",
      "aumUsd",
      "custody.poolPubkey",
      "custody.mint",
      "custody.decimals",
      "custody.isStable",
      "splVault.mint",
      "splVault.amount",
    ],
    custodies: [
      {
        address: "7xS2gz2bTp3fwCC7knJvUWTEU9Tycczu6VhJYKgi1wdz",
        symbol: "SOL",
        mint: "So11111111111111111111111111111111111111112",
        tokenAccount: "BUvduFTd2sWFagCunBPLupG8fBTJqweLw9DuhruNFSCm",
        decimals: 9,
        isStable: false,
        poolVerified: true,
        vaultMintVerified: true,
        accountBytes: 2000,
        lamports: 14_810_884,
        vaultRawAmount: "1281228842000000",
        vaultTokenBalance: 1_281_228.842,
      },
      {
        address: "AQCGyheWPLeo6Qp9WpYS9m3Qj479t7R636N9ey1rEjEn",
        symbol: "ETH",
        mint: "7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs",
        tokenAccount: "Bgarxg65CEjN3kosjCW5Du3wEqvV3dpCGDR3a2HRQsYJ",
        decimals: 8,
        isStable: false,
        poolVerified: true,
        vaultMintVerified: true,
        accountBytes: 2000,
        lamports: 14_810_882,
        vaultRawAmount: "3181753070000",
        vaultTokenBalance: 31_817.5307,
      },
      {
        address: "5Pv3gM9JrFFH883SWAhvJC9RPYmo8UNxuFtv5bMMALkm",
        symbol: "WBTC",
        mint: "3NZ9JMVBmGAqocybic2c7LQCJScmgsAZ6vQqTDzcqmJh",
        tokenAccount: "FgpXg2J3TzSs7w3WGYYE7aWePdrxBVLCXSxmAKnCZNtZ",
        decimals: 8,
        isStable: false,
        poolVerified: true,
        vaultMintVerified: true,
        accountBytes: 2000,
        lamports: 14_810_882,
        vaultRawAmount: "143155400000",
        vaultTokenBalance: 1_431.554,
      },
      {
        address: "G18jKKXQwBbrHeiK3C9MRXhkHsLHf7XgCSisykV46EZa",
        symbol: "USDC",
        mint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
        tokenAccount: "WzWUoCmtVv7eqAbU3BfKPU3fhLP6CXR8NCJH78UK9VS",
        decimals: 6,
        isStable: true,
        poolVerified: true,
        vaultMintVerified: true,
        accountBytes: 2000,
        lamports: 14_810_883,
        vaultRawAmount: "97657376388700",
        vaultTokenBalance: 97_657_376.3887,
      },
      {
        address: "4vkNeXiYEUizLdrpdPS1eC2mccyM4NUPRtERrk6ZETkk",
        symbol: "USDT",
        mint: "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB",
        tokenAccount: "Gex24YznvguMad1mBzTQ7a64U1CJy59gvsStQmNnnwAd",
        decimals: 6,
        isStable: true,
        poolVerified: true,
        vaultMintVerified: true,
        accountBytes: 2000,
        lamports: 14_810_880,
        vaultRawAmount: "99316264700",
        vaultTokenBalance: 99_316.2647,
      },
      {
        address: "DdwY1ELc9rRK7xNL3hTXabSFBmVrTPpfsUZSv2Y3LL1U",
        symbol: "JupUSD",
        mint: "JuprjznTrTSp2UFa3ZBUFgwdAmtZCq4MQCwysN55USD",
        tokenAccount: "6p5mjdPVSYheaFV2bSxb3LvVBnuA6fNYKEXGXD7iTdsd",
        decimals: 6,
        isStable: true,
        poolVerified: true,
        vaultMintVerified: true,
        accountBytes: 1128,
        lamports: 8_741_760,
        vaultRawAmount: "11726260946600",
        vaultTokenBalance: 11_726_260.9466,
      },
    ],
  },
};

interface RpcAccountInfo {
  data?: [string, string] | string;
  executable?: boolean;
  lamports?: number;
  owner?: string;
}

interface OnchainCacheEntry {
  endpointsKey: string;
  expiresAt: number;
  snapshot: SolanaOnchainSnapshot;
  primaryEndpoint: string;
  backupEndpoints: string[];
  fallbackUsed: boolean;
  attemptedCount: number;
  errors: string[];
}

let onchainCache: OnchainCacheEntry | null = null;
const rpcEndpointCooldownUntil = new Map<string, number>();

function createInitialVaultMap(): Map<string, string> {
  return new Map(FIXTURE_ONCHAIN_SNAPSHOT.jlpPool.custodies.map((c) => [c.address, c.tokenAccount]));
}

let knownVaultByCustody = createInitialVaultMap();

export function clearOnchainCache(): void {
  onchainCache = null;
  rpcEndpointCooldownUntil.clear();
  knownVaultByCustody = createInitialVaultMap();
}

function sanitizeRpcEndpoints(customUrl?: string, explicitList?: string[]): string[] {
  const candidates = explicitList && explicitList.length > 0
    ? explicitList
    : [customUrl, ...DEFAULT_SOLANA_RPC_ENDPOINTS].filter((x): x is string => Boolean(x && x.trim()));

  const seen = new Set<string>();
  const valid: string[] = [];
  for (const raw of candidates) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    let parsed: URL;
    try {
      parsed = new URL(trimmed);
    } catch {
      continue;
    }
    if (parsed.protocol !== "https:") continue;
    const host = parsed.hostname.toLowerCase();
    if (
      host === "localhost" ||
      host.startsWith("127.") ||
      host.startsWith("169.254.") ||
      host.startsWith("10.") ||
      host.startsWith("192.168.") ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
      host === "0.0.0.0" ||
      host.includes("::")
    ) {
      continue;
    }
    const norm = parsed.toString().replace(/\/$/, "");
    if (!seen.has(norm)) {
      seen.add(norm);
      valid.push(norm);
    }
  }
  return valid.length > 0 ? valid : [...DEFAULT_SOLANA_RPC_ENDPOINTS];
}

async function solanaRpcCall<T>(
  endpoint: string,
  method: string,
  params: unknown[],
  fetcher: typeof fetch,
  timeoutMs = RPC_CALL_TIMEOUT_MS,
  parentSignal?: AbortSignal,
): Promise<T> {
  const ctrl = new AbortController();
  const onParentAbort = () => ctrl.abort(parentSignal?.reason);
  if (parentSignal) {
    if (parentSignal.aborted) {
      ctrl.abort(parentSignal.reason);
    } else {
      parentSignal.addEventListener("abort", onParentAbort, { once: true });
    }
  }
  const timer = setTimeout(() => ctrl.abort(new Error(`RPC ${method} timeout (${timeoutMs}ms)`)), timeoutMs);
  try {
    const res = await fetcher(endpoint, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json",
        "user-agent": "solana-perps-pred-sentinel/0.2.0",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      signal: ctrl.signal,
    });
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      throw new Error(`HTTP ${res.status} on ${method}`);
    }
    const body = (await res.json()) as { result?: T; error?: { code?: number; message?: string } };
    if (body.error) {
      throw new Error(`RPC ${method} error: ${body.error.message || JSON.stringify(body.error)}`);
    }
    if (body.result === undefined) {
      throw new Error(`RPC ${method} missing result`);
    }
    return body.result;
  } finally {
    clearTimeout(timer);
    parentSignal?.removeEventListener("abort", onParentAbort);
  }
}

function extractBase64Data(acc: RpcAccountInfo | null | undefined): string | null {
  if (!acc || !acc.data) return null;
  if (Array.isArray(acc.data) && typeof acc.data[0] === "string") return acc.data[0];
  if (typeof acc.data === "string") return acc.data;
  return null;
}

async function fetchAccountsChunked(
  endpoint: string,
  addresses: string[],
  fetcher: typeof fetch,
  remaining: () => number,
  parentSignal: AbortSignal,
): Promise<Map<string, RpcAccountInfo | null>> {
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const addr of addresses) {
    if (!seen.has(addr)) {
      seen.add(addr);
      unique.push(addr);
    }
  }
  const out = new Map<string, RpcAccountInfo | null>();
  if (unique.length === 0) return out;

  const chunks: string[][] = [];
  for (let i = 0; i < unique.length; i += MAX_ACCOUNTS_PER_RPC_CALL) {
    chunks.push(unique.slice(i, i + MAX_ACCOUNTS_PER_RPC_CALL));
  }

  const results = await Promise.all(
    chunks.map((chunk) =>
      solanaRpcCall<{ value: Array<RpcAccountInfo | null> }>(
        endpoint,
        "getMultipleAccounts",
        [chunk, { encoding: "base64", commitment: "confirmed" }],
        fetcher,
        remaining(),
        parentSignal,
      ),
    ),
  );

  for (let c = 0; c < chunks.length; c++) {
    const chunk = chunks[c];
    const values = results[c]?.value ?? [];
    for (let i = 0; i < chunk.length; i++) {
      out.set(chunk[i], values[i] ?? null);
    }
  }
  return out;
}

async function probeSingleRpcEndpoint(
  endpoint: string,
  fetcher: typeof fetch,
  endpointDeadlineMs: number,
  callTimeoutMs: number,
): Promise<SolanaOnchainSnapshot> {
  const endpointCtrl = new AbortController();
  const remaining = () => {
    const ms = endpointDeadlineMs - Date.now();
    if (ms <= 50) throw new Error("RPC deadline exceeded");
    return Math.min(callTimeoutMs, ms);
  };

  try {
    // Round 1 (2 parallel calls): getEpochInfo (provides absoluteSlot on mainnet RPCs) + 4 core accounts.
    const [epochInfo, coreAccounts] = await Promise.all([
      solanaRpcCall<{ absoluteSlot?: number; epoch: number; slotIndex: number; slotsInEpoch: number }>(
        endpoint,
        "getEpochInfo",
        [{ commitment: "confirmed" }],
        fetcher,
        remaining(),
        endpointCtrl.signal,
      ),
      solanaRpcCall<{ value: Array<RpcAccountInfo | null> }>(
        endpoint,
        "getMultipleAccounts",
        [
          [JUPITER_PERPS_PROGRAM_ID, JUPITER_JLP_POOL_ADDRESS, DRIFT_V2_PROGRAM_ID, DRIFT_STATE_PDA],
          { encoding: "base64", commitment: "confirmed" },
        ],
        fetcher,
        remaining(),
        endpointCtrl.signal,
      ),
    ]);

    if (!epochInfo || !Number.isFinite(epochInfo.epoch) || !Number.isFinite(epochInfo.slotsInEpoch) || epochInfo.slotsInEpoch <= 0) {
      throw new Error("Invalid getEpochInfo payload");
    }

    const [jupProgAcc, jlpPoolAcc, driftProgAcc, driftStateAcc] = coreAccounts.value ?? [];
    const poolBase64 = extractBase64Data(jlpPoolAcc);
    if (!poolBase64) {
      throw new Error("Missing Jupiter JLP Pool account data");
    }

    const decodedPool = decodeJlpPoolAccount(poolBase64);
    const jlpPoolOwnerVerified = jlpPoolAcc?.owner === JUPITER_PERPS_PROGRAM_ID;

    // Prefetch known SPL token vaults in parallel with custody accounts (<=10 accounts per RPC call)
    // to reduce 3 sequential round trips to 2 while still verifying every vault address from live custody bytes.
    const predictedVaultAddresses: string[] = [];
    for (const addr of decodedPool.custodyAddresses) {
      const predicted = knownVaultByCustody.get(addr);
      if (predicted) predictedVaultAddresses.push(predicted);
    }

    const hasEpochSlot = Number.isInteger(epochInfo.absoluteSlot) && (epochInfo.absoluteSlot as number) > 0;
    const slotPromise = hasEpochSlot
      ? Promise.resolve(epochInfo.absoluteSlot as number)
      : solanaRpcCall<number>(
          endpoint,
          "getSlot",
          [{ commitment: "confirmed" }],
          fetcher,
          remaining(),
          endpointCtrl.signal,
        );

    const [slot, custodyMap, prefetchedVaultMap] = await Promise.all([
      slotPromise,
      fetchAccountsChunked(endpoint, decodedPool.custodyAddresses, fetcher, remaining, endpointCtrl.signal),
      predictedVaultAddresses.length > 0
        ? fetchAccountsChunked(endpoint, predictedVaultAddresses, fetcher, remaining, endpointCtrl.signal)
        : Promise.resolve(new Map<string, RpcAccountInfo | null>()),
    ]);

    if (!Number.isInteger(slot) || slot <= 0) {
      throw new Error(`Invalid Solana slot: ${slot}`);
    }

    const parsedCustodies: JlpCustodyOnchainInfo[] = [];
    const missingVaultAddresses: string[] = [];

    for (const addr of decodedPool.custodyAddresses) {
      const acc = custodyMap.get(addr);
      const b64 = extractBase64Data(acc);
      if (!b64) {
        throw new Error(`Missing JLP Custody account ${addr}`);
      }
      const c = decodeCustodyAccount(addr, b64, acc?.lamports ?? 0);
      const custodyOwnerVerified = acc?.owner === JUPITER_PERPS_PROGRAM_ID;
      if (c.poolVerified && custodyOwnerVerified) {
        knownVaultByCustody.set(c.address, c.tokenAccount);
      }
      if (!prefetchedVaultMap.has(c.tokenAccount)) {
        missingVaultAddresses.push(c.tokenAccount);
      }
      parsedCustodies.push({
        address: c.address,
        symbol: c.symbol,
        mint: c.mint,
        tokenAccount: c.tokenAccount,
        decimals: c.decimals,
        isStable: c.isStable,
        poolVerified: c.poolVerified && custodyOwnerVerified,
        vaultMintVerified: false,
        accountBytes: c.accountBytes,
        lamports: c.lamports,
        vaultRawAmount: null,
        vaultTokenBalance: null,
      });
    }

    // Round 3 only runs when a custody vault rotated or a new custody was added on-chain.
    if (missingVaultAddresses.length > 0) {
      const extraVaults = await fetchAccountsChunked(
        endpoint,
        missingVaultAddresses,
        fetcher,
        remaining,
        endpointCtrl.signal,
      );
      for (const [k, v] of extraVaults.entries()) {
        prefetchedVaultMap.set(k, v);
      }
    }

    for (let i = 0; i < parsedCustodies.length; i++) {
      const vAcc = prefetchedVaultMap.get(parsedCustodies[i].tokenAccount);
      const vB64 = extractBase64Data(vAcc);
      if (!vB64) continue;
      const v = decodeSplTokenVaultBalance(vB64, parsedCustodies[i].decimals, parsedCustodies[i].mint);
      const splOwnerVerified = Boolean(vAcc?.owner && SPL_TOKEN_PROGRAM_IDS.has(vAcc.owner));
      parsedCustodies[i].vaultMintVerified = v.vaultMintVerified && splOwnerVerified;
      parsedCustodies[i].vaultRawAmount = v.rawAmount;
      parsedCustodies[i].vaultTokenBalance = v.uiAmount;
    }

    const driftStateB64 = extractBase64Data(driftStateAcc);
    const driftStateBytes = driftStateB64 ? base64ToBytes(driftStateB64).byteLength : 0;

    const programs: SolanaProgramHealthInfo[] = [
      {
        name: "Jupiter Perps",
        programId: JUPITER_PERPS_PROGRAM_ID,
        executable: Boolean(jupProgAcc?.executable),
        lamports: jupProgAcc?.lamports ?? 0,
        owner: jupProgAcc?.owner ?? null,
      },
      {
        name: "Drift Protocol V2",
        programId: DRIFT_V2_PROGRAM_ID,
        executable: Boolean(driftProgAcc?.executable),
        lamports: driftProgAcc?.lamports ?? 0,
        owner: driftProgAcc?.owner ?? null,
        stateAccount: {
          address: DRIFT_STATE_PDA,
          dataBytes: driftStateBytes,
          ownerVerified: driftStateAcc?.owner === DRIFT_V2_PROGRAM_ID && driftStateBytes > 0,
        },
      },
    ];

    return {
      rpcEndpoint: redactRpcEndpoint(endpoint),
      slot,
      epoch: epochInfo.epoch,
      slotIndex: epochInfo.slotIndex,
      slotsInEpoch: epochInfo.slotsInEpoch,
      programs,
      jlpPool: {
        address: JUPITER_JLP_POOL_ADDRESS,
        name: decodedPool.name,
        ownerVerified: jlpPoolOwnerVerified,
        dataBytes: decodedPool.dataBytes,
        aumUsd: decodedPool.aumUsd,
        aumUsdRaw: decodedPool.aumUsdRaw,
        custodyCount: parsedCustodies.length,
        decodedFields: [
          "name",
          "custodies",
          "aumUsd",
          "custody.poolPubkey",
          "custody.mint",
          "custody.decimals",
          "custody.isStable",
          "splVault.mint",
          "splVault.amount",
        ],
        custodies: parsedCustodies,
      },
    };
  } catch (err) {
    endpointCtrl.abort(err);
    throw err;
  }
}

export function buildSolanaOnchainHealthReport(
  snapshot: SolanaOnchainSnapshot,
  dataSource: DataSourceMode,
  opts: {
    includeCustodies?: boolean;
    primaryEndpoint?: string;
    backupEndpoints?: string[];
    fallbackUsed?: boolean;
    attemptedCount?: number;
    errors?: string[];
    nowMs?: number;
  } = {},
): SolanaOnchainPerpsHealthReport {
  const effectiveNow = opts.nowMs ?? (dataSource === "fixture_demo" ? FIXTURE_MS : Date.now());
  const generatedAt = new Date(effectiveNow).toISOString();
  const includeCustodies = opts.includeCustodies !== false;

  const primaryEndpoint = redactRpcEndpoint(opts.primaryEndpoint ?? DEFAULT_SOLANA_RPC_ENDPOINTS[0])!;
  const backupEndpoints = (opts.backupEndpoints ?? [...DEFAULT_SOLANA_RPC_ENDPOINTS.slice(1)]).map(
    (u) => redactRpcEndpoint(u)!,
  );
  const errors = opts.errors ?? [];

  const allProgramsExecutable =
    snapshot.programs.length >= 2 && snapshot.programs.every((p) => p.executable === true);
  const poolIntact =
    snapshot.jlpPool.ownerVerified &&
    snapshot.jlpPool.aumUsd > 0 &&
    snapshot.jlpPool.custodyCount > 0 &&
    snapshot.jlpPool.custodies.every((c) => c.poolVerified);
  const anyVaultTampered = snapshot.jlpPool.custodies.some(
    (c) => c.vaultTokenBalance !== null && !c.vaultMintVerified,
  );
  const allVaultsPresent = snapshot.jlpPool.custodies.every((c) => c.vaultTokenBalance !== null);
  const driftStateOk = snapshot.programs.every(
    (p) => !p.stateAccount || p.stateAccount.ownerVerified,
  );

  let l1Status: SolanaOnchainL1Status;
  let preTradeGate: PreTradeVerdict;
  let degraded: boolean;
  let failClosed: boolean;
  let degradationReason: string | null;

  if (dataSource === "fixture_fallback") {
    l1Status = "DEGRADED_RPC_FALLBACK";
    preTradeGate = "BLOCK";
    degraded = true;
    failClosed = true;
    degradationReason =
      errors.length > 0
        ? `Fail-closed RPC degradation: all Solana Mainnet-Beta RPC endpoints failed (${errors.join("; ")}). Pre-trade gate locked to BLOCK while returning reference structure.`
        : "Fail-closed RPC degradation: live Solana Mainnet-Beta RPC unreachable; pre-trade gate locked to BLOCK.";
  } else if (!allProgramsExecutable || !poolIntact || anyVaultTampered || !driftStateOk) {
    l1Status = "UNHEALTHY_ONCHAIN_STATE";
    preTradeGate = "BLOCK";
    degraded = true;
    failClosed = true;
    degradationReason =
      "Fail-closed on-chain invariant breach: program executability, Drift state PDA owner, JLP Pool/Custody owner, or SPL vault mint/owner verification failed.";
  } else if (!allVaultsPresent) {
    l1Status = "DEGRADED_PARTIAL_ACCOUNTS";
    preTradeGate = "CAUTION";
    degraded = true;
    failClosed = false;
    degradationReason =
      "One or more SPL token vault accounts returned empty; proceed with caution.";
  } else {
    l1Status = "HEALTHY";
    preTradeGate = "SAFE";
    degraded = false;
    failClosed = false;
    degradationReason = null;
  }

  const stableCustodyVaultUsd =
    Math.round(
      snapshot.jlpPool.custodies
        .filter((c) => c.isStable && c.vaultTokenBalance !== null && c.vaultMintVerified)
        .reduce((sum, c) => sum + (c.vaultTokenBalance ?? 0), 0) * 100,
    ) / 100;

  const epochProgressPct =
    snapshot.slotsInEpoch > 0
      ? Math.round((snapshot.slotIndex / snapshot.slotsInEpoch) * 10_000) / 100
      : 0;

  const attestation = buildMemoAttestation(
    "onchain-health",
    `slot-${snapshot.slot}`,
    `${l1Status}_${preTradeGate}`,
    {
      dataSource,
      l1Status,
      preTradeGate,
      degraded,
      failClosed,
      slot: snapshot.slot,
      epoch: snapshot.epoch,
      jlpPoolAddress: snapshot.jlpPool.address,
      jlpAumUsd: snapshot.jlpPool.aumUsd,
      custodyCount: snapshot.jlpPool.custodyCount,
      stableCustodyVaultUsd,
      programsExecutable: allProgramsExecutable,
    },
  );

  return {
    schemaVersion: "1.0.0",
    generatedAt,
    dataSource,
    l1Status,
    preTradeGate,
    degraded,
    failClosed,
    degradationReason,
    rpc: {
      activeEndpoint: dataSource === "fixture_fallback" ? null : redactRpcEndpoint(snapshot.rpcEndpoint),
      primaryEndpoint,
      backupEndpoints,
      fallbackUsed: Boolean(opts.fallbackUsed),
      attemptedCount: opts.attemptedCount ?? (dataSource === "fixture_demo" ? 0 : 1),
      errors,
    },
    chain: {
      network: SOLANA_MAINNET,
      slot: snapshot.slot,
      epoch: snapshot.epoch,
      slotIndex: snapshot.slotIndex,
      slotsInEpoch: snapshot.slotsInEpoch,
      epochProgressPct,
    },
    programs: snapshot.programs,
    jlpPool: {
      address: snapshot.jlpPool.address,
      name: snapshot.jlpPool.name,
      ownerVerified: snapshot.jlpPool.ownerVerified,
      dataBytes: snapshot.jlpPool.dataBytes,
      aumUsd: snapshot.jlpPool.aumUsd,
      aumUsdRaw: snapshot.jlpPool.aumUsdRaw,
      custodyCount: snapshot.jlpPool.custodyCount,
      stableCustodyVaultUsd,
      decodedFields: snapshot.jlpPool.decodedFields,
      custodies: includeCustodies ? snapshot.jlpPool.custodies : [],
    },
    decisionDigest: attestation.decisionDigest,
    attestation,
    disclaimer: READ_ONLY_DISCLAIMER,
  };
}

export async function fetchSolanaOnchainHealth(
  opts: {
    demo?: boolean;
    includeCustodies?: boolean;
    customRpcUrl?: string;
    rpcEndpoints?: string[];
    nowMs?: number;
    callTimeoutMs?: number;
    endpointBudgetMs?: number;
    totalDeadlineMs?: number;
  } = {},
  fetcher: typeof fetch = fetch,
): Promise<SolanaOnchainPerpsHealthReport> {
  const endpoints = sanitizeRpcEndpoints(opts.customRpcUrl, opts.rpcEndpoints);
  const endpointsKey = endpoints.join("|");
  const primaryEndpoint = endpoints[0];
  const backupEndpoints = endpoints.slice(1);

  if (opts.demo) {
    return buildSolanaOnchainHealthReport(FIXTURE_ONCHAIN_SNAPSHOT, "fixture_demo", {
      includeCustodies: opts.includeCustodies,
      primaryEndpoint,
      backupEndpoints,
      fallbackUsed: false,
      attemptedCount: 0,
      errors: [],
      nowMs: opts.nowMs,
    });
  }

  const now = Date.now();
  if (onchainCache && onchainCache.endpointsKey === endpointsKey && onchainCache.expiresAt > now) {
    return buildSolanaOnchainHealthReport(onchainCache.snapshot, "live", {
      includeCustodies: opts.includeCustodies,
      primaryEndpoint: onchainCache.primaryEndpoint,
      backupEndpoints: onchainCache.backupEndpoints,
      fallbackUsed: onchainCache.fallbackUsed,
      attemptedCount: onchainCache.attemptedCount,
      errors: onchainCache.errors,
      nowMs: opts.nowMs,
    });
  }

  const callTimeoutMs = opts.callTimeoutMs ?? RPC_CALL_TIMEOUT_MS;
  const endpointBudgetMs = opts.endpointBudgetMs ?? RPC_ENDPOINT_BUDGET_MS;
  const totalDeadlineMs = opts.totalDeadlineMs ?? RPC_TOTAL_DEADLINE_MS;

  // Try endpoints not in recent failure cooldown first; still try cooled-down endpoints before failing closed.
  const readyEndpoints = endpoints.filter((ep) => (rpcEndpointCooldownUntil.get(ep) ?? 0) <= now);
  const cooledDownEndpoints = endpoints.filter((ep) => (rpcEndpointCooldownUntil.get(ep) ?? 0) > now);
  const orderedEndpoints = [...readyEndpoints, ...cooledDownEndpoints];

  const errors: string[] = [];
  const deadlineMs = now + totalDeadlineMs;
  for (let idx = 0; idx < orderedEndpoints.length; idx++) {
    const endpoint = orderedEndpoints[idx];
    const currentNow = Date.now();
    if (currentNow >= deadlineMs) {
      errors.push(`${redactRpcEndpoint(endpoint)}: skipped due to total RPC deadline`);
      break;
    }
    const perEndpointDeadline = Math.min(deadlineMs, currentNow + endpointBudgetMs);
    try {
      const snap = await probeSingleRpcEndpoint(endpoint, fetcher, perEndpointDeadline, callTimeoutMs);
      rpcEndpointCooldownUntil.delete(endpoint);
      const fallbackUsed = endpoint !== primaryEndpoint;
      const report = buildSolanaOnchainHealthReport(snap, "live", {
        includeCustodies: opts.includeCustodies,
        primaryEndpoint,
        backupEndpoints,
        fallbackUsed,
        attemptedCount: idx + 1,
        errors,
        nowMs: opts.nowMs,
      });

      if (report.l1Status === "HEALTHY") {
        onchainCache = {
          endpointsKey,
          expiresAt: Date.now() + ONCHAIN_CACHE_TTL_MS,
          snapshot: snap,
          primaryEndpoint: redactRpcEndpoint(primaryEndpoint)!,
          backupEndpoints: backupEndpoints.map((u) => redactRpcEndpoint(u)!),
          fallbackUsed,
          attemptedCount: idx + 1,
          errors: [...errors],
        };
      }
      return report;
    } catch (err) {
      rpcEndpointCooldownUntil.set(endpoint, Date.now() + ENDPOINT_COOLDOWN_MS);
      errors.push(`${redactRpcEndpoint(endpoint)}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  // Fail-closed structured degradation when all primary + backup RPC endpoints fail
  return buildSolanaOnchainHealthReport(
    { ...FIXTURE_ONCHAIN_SNAPSHOT, rpcEndpoint: null },
    "fixture_fallback",
    {
      includeCustodies: opts.includeCustodies,
      primaryEndpoint,
      backupEndpoints,
      fallbackUsed: true,
      attemptedCount: orderedEndpoints.length,
      errors,
      nowMs: opts.nowMs,
    },
  );
}
