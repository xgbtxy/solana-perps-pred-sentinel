// Cloudflare Workers HTTP + x402 v2 Solana-USDC + Streamable HTTP MCP entrypoint.
// Enforces 402-before-validation when unpaid, strict param validation before /verify when paid,
// fail-closed /mcp batch rejection (400 -32600 zero settle), and 202 zero-settle notifications.

import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { buildPerpsFundingRadar } from "./core/analytics.js";
import { fetchSolanaPerps } from "./core/perps.js";
import { fetchPredictionCatalog } from "./core/prediction.js";
import {
  MEMO_PROGRAM_ID,
  READ_ONLY_DISCLAIMER,
  SOLANA_MAINNET,
  SOLANA_USDC_MINT,
} from "./core/types.js";
import { prefersHtml, renderTerminalHtml } from "./terminal.js";
import {
  buildServer,
  isPaidTool,
  PRICES,
  runPaidTool,
  SERVICE_NAME,
  SERVICE_VERSION,
  TOOL_DESCRIPTIONS,
  validatePaidToolArgs,
  type PaidTool,
} from "./tools.js";
import {
  buildRequirements,
  hasPaymentHeader,
  isFreeDryRun,
  paymentRequiredResponse,
  readPaymentHeader,
  resolvePayTo,
  usdToAtomic,
  verifyPayment,
  type X402Env,
} from "./x402.js";

export const API_ROUTES: Record<string, PaidTool> = {
  "/api/perps-funding-radar": "perps_funding_radar",
  "/api/prediction-depth-audit": "prediction_depth_audit",
  "/api/cross-market-divergence": "cross_market_divergence",
  "/api/market-compare-matrix": "market_compare_matrix",
};

export const TOOL_ROUTES: Record<PaidTool, string> = {
  perps_funding_radar: "/api/perps-funding-radar",
  prediction_depth_audit: "/api/prediction-depth-audit",
  cross_market_divergence: "/api/cross-market-divergence",
  market_compare_matrix: "/api/market-compare-matrix",
};

export type Env = X402Env & { CONTACT_EMAIL?: string };

interface RpcCall {
  id?: unknown;
  method?: string;
  params?: { name?: string; arguments?: Record<string, unknown> };
}

export function hasRpcRequestId(id: unknown): boolean {
  return typeof id === "string" || (typeof id === "number" && Number.isInteger(id));
}

/** Returns the paid MCP tool invoked by a JSON-RPC request (with valid id), or null if free/notification. */
export function paidToolOf(body: unknown): PaidTool | null {
  const calls: RpcCall[] = Array.isArray(body) ? body : [body as RpcCall];
  for (const c of calls) {
    if (
      c?.method === "tools/call" &&
      hasRpcRequestId(c.id) &&
      isPaidTool(c.params?.name) &&
      c.params?.arguments?.sample !== true
    ) {
      return c.params!.name as PaidTool;
    }
  }
  return null;
}

export const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Accept, Mcp-Session-Id, PAYMENT-SIGNATURE, X-PAYMENT",
  "Access-Control-Expose-Headers": "PAYMENT-REQUIRED, PAYMENT-RESPONSE, Mcp-Session-Id",
};

function withCors(res: Response): Response {
  const h = new Headers(res.headers);
  for (const [k, v] of Object.entries(CORS_HEADERS)) h.set(k, v);
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h });
}

export function discoveryManifest(
  env: Env,
  origin = "https://solana-perps-pred-sentinel.yan8925298.workers.dev",
) {
  const safeOrigin = origin.replace(/\/$/, "");
  const network = env.NETWORK || SOLANA_MAINNET;
  const payTo = resolvePayTo(env);
  const resources = Object.keys(API_ROUTES).map((path) => `${safeOrigin}${path}`);

  const endpoints: Record<string, unknown> = {
    "/": {
      method: "GET",
      url: `${safeOrigin}/`,
      priceUsd: "0",
      paid: false,
      description: "Interactive Solana Perps & Prediction Sentinel HTML terminal (Accept: text/html) or JSON status",
    },
    "/health": {
      method: "GET",
      url: `${safeOrigin}/health`,
      priceUsd: "0",
      paid: false,
      description: "Service health, version, read-only status, and Solana USDC pricing table",
    },
    "/api/catalog": {
      method: "GET",
      url: `${safeOrigin}/api/catalog`,
      priceUsd: "0",
      paid: false,
      description: "Free overview snapshot of active Solana perpetuals and Polymarket/Kalshi prediction markets",
    },
    "/openapi.json": {
      method: "GET",
      url: `${safeOrigin}/openapi.json`,
      priceUsd: "0",
      paid: false,
      description: "OpenAPI 3.1 specification with x402 x-payment-info metadata and strict schemas",
    },
    "/llms.txt": {
      method: "GET",
      url: `${safeOrigin}/llms.txt`,
      priceUsd: "0",
      paid: false,
      description: "LLM and autonomous agent discovery index",
    },
    "/mcp": {
      method: "POST",
      url: `${safeOrigin}/mcp`,
      priceUsd: "0.01-0.02",
      paid: true,
      description: "Streamable HTTP MCP endpoint (free initialize/tools/list/sample_tools; x402 Solana USDC on paid tools)",
    },
  };

  for (const [path, tool] of Object.entries(API_ROUTES)) {
    endpoints[path] = {
      method: "POST",
      url: `${safeOrigin}${path}`,
      tool,
      paid: true,
      network,
      asset: SOLANA_USDC_MINT,
      payTo,
      priceUsd: PRICES[tool],
      priceAtomic: usdToAtomic(PRICES[tool]),
      description: TOOL_DESCRIPTIONS[tool],
    };
  }

  return {
    x402Version: 2,
    service: SERVICE_NAME,
    version: SERVICE_VERSION,
    network,
    asset: SOLANA_USDC_MINT,
    payTo,
    memoProgramId: MEMO_PROGRAM_ID,
    mcpEndpoint: "/mcp",
    mcpUrl: `${safeOrigin}/mcp`,
    facilitator: (env.FACILITATOR_URL || "https://x402.org/facilitator").replace(/\/$/, ""),
    freeDryRun: isFreeDryRun(env),
    resources,
    endpoints,
    tools: (Object.keys(PRICES) as PaidTool[]).map((name) => ({
      name,
      endpoint: `${safeOrigin}${TOOL_ROUTES[name]}`,
      description: TOOL_DESCRIPTIONS[name],
      priceUsd: PRICES[name],
      priceAtomic: usdToAtomic(PRICES[name]),
      sampleArguments: { sample: true },
    })),
  };
}

const ATTESTATION_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    schema: { type: "string", const: "solana-perps-pred-memo-v1" },
    decisionPayload: { type: "object" },
    decisionDigest: { type: "string", pattern: "^[0-9a-f]{64}$" },
    instruction: {
      type: "object",
      additionalProperties: false,
      properties: {
        programId: { type: "string", const: MEMO_PROGRAM_ID },
        keys: { type: "array", maxItems: 0, items: {} },
        dataUtf8: { type: "string" },
        dataBase64: { type: "string" },
        digestSha256: { type: "string", pattern: "^[0-9a-f]{64}$" },
      },
      required: ["programId", "keys", "dataUtf8", "dataBase64", "digestSha256"],
    },
  },
  required: ["schema", "decisionPayload", "decisionDigest", "instruction"],
};

const API_SCHEMAS: Record<PaidTool, { req: unknown; res: unknown }> = {
  perps_funding_radar: {
    req: {
      type: "object",
      additionalProperties: false,
      properties: {
        symbol: {
          type: "string",
          minLength: 1,
          maxLength: 32,
          description: "Optional Solana perpetual ticker or base asset filter such as SOL-PERP, BTC-PERP, or WIF",
        },
        min_abs_funding_apr: {
          type: "number",
          minimum: 0,
          maximum: 5000,
          description: "Minimum absolute annualized funding APR percentage threshold from 0 to 5000",
        },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 50,
          default: 20,
          description: "Maximum number of perpetual markets to return from 1 to 50",
        },
        demo: {
          type: "boolean",
          description: "Set true to evaluate against built-in deterministic offline fixtures",
        },
        sample: {
          type: "boolean",
          description: "Set true to request a free deterministic sample preview",
        },
      },
    },
    res: {
      type: "object",
      additionalProperties: false,
      properties: {
        schemaVersion: { type: "string" },
        generatedAt: { type: "string" },
        dataSource: { type: "string", enum: ["live", "fixture_demo", "fixture_fallback"] },
        summary: { type: "object" },
        items: { type: "array", items: { type: "object" } },
        topCarryOpportunities: { type: "array", items: { type: "object" } },
        decisionDigest: { type: "string" },
        attestation: ATTESTATION_SCHEMA,
        disclaimer: { type: "string" },
      },
      required: [
        "schemaVersion",
        "generatedAt",
        "dataSource",
        "summary",
        "items",
        "topCarryOpportunities",
        "decisionDigest",
        "attestation",
        "disclaimer",
      ],
    },
  },
  prediction_depth_audit: {
    req: {
      type: "object",
      additionalProperties: false,
      properties: {
        market_query: {
          type: "string",
          minLength: 1,
          maxLength: 96,
          description: "Polymarket slug, market ID, Kalshi ticker, or keyword such as sol-above-80-dec",
        },
        demo: {
          type: "boolean",
          description: "Set true to evaluate against built-in deterministic offline fixtures",
        },
        sample: {
          type: "boolean",
          description: "Set true to request a free deterministic sample preview",
        },
      },
      required: ["market_query"],
    },
    res: {
      type: "object",
      additionalProperties: false,
      properties: {
        schemaVersion: { type: "string" },
        generatedAt: { type: "string" },
        dataSource: { type: "string", enum: ["live", "fixture_demo", "fixture_fallback"] },
        market: { type: "object" },
        pricing: { type: "object" },
        liquidity: { type: "object" },
        slippage: { type: "object" },
        resolutionLag: { type: "object" },
        risk: { type: "object" },
        decisionDigest: { type: "string" },
        attestation: ATTESTATION_SCHEMA,
        disclaimer: { type: "string" },
      },
      required: [
        "schemaVersion",
        "generatedAt",
        "dataSource",
        "market",
        "pricing",
        "liquidity",
        "slippage",
        "resolutionLag",
        "risk",
        "decisionDigest",
        "attestation",
        "disclaimer",
      ],
    },
  },
  cross_market_divergence: {
    req: {
      type: "object",
      additionalProperties: false,
      properties: {
        asset: {
          type: "string",
          enum: ["SOL", "BTC", "ETH"],
          default: "SOL",
          description: "Target crypto asset symbol among SOL, BTC, or ETH",
        },
        market_query: {
          type: "string",
          minLength: 1,
          maxLength: 96,
          description: "Optional Polymarket or Kalshi slug paired against the perpetual leg",
        },
        demo: {
          type: "boolean",
          description: "Set true to evaluate against built-in deterministic offline fixtures",
        },
        sample: {
          type: "boolean",
          description: "Set true to request a free deterministic sample preview",
        },
      },
    },
    res: {
      type: "object",
      additionalProperties: false,
      properties: {
        schemaVersion: { type: "string" },
        generatedAt: { type: "string" },
        dataSource: { type: "string", enum: ["live", "fixture_demo", "fixture_fallback"] },
        asset: { type: "string", enum: ["SOL", "BTC", "ETH"] },
        perpsLeg: { type: "object" },
        predictionLeg: { type: "object" },
        divergence: { type: "object" },
        decisionDigest: { type: "string" },
        attestation: ATTESTATION_SCHEMA,
        disclaimer: { type: "string" },
      },
      required: [
        "schemaVersion",
        "generatedAt",
        "dataSource",
        "asset",
        "perpsLeg",
        "predictionLeg",
        "divergence",
        "decisionDigest",
        "attestation",
        "disclaimer",
      ],
    },
  },
  market_compare_matrix: {
    req: {
      type: "object",
      additionalProperties: false,
      properties: {
        targets: {
          type: "array",
          minItems: 2,
          maxItems: 5,
          items: { type: "string", minLength: 1, maxLength: 96 },
          description: "2 to 5 distinct Solana perp tickers or prediction market slugs to compare",
        },
        demo: {
          type: "boolean",
          description: "Set true to evaluate against built-in deterministic offline fixtures",
        },
        sample: {
          type: "boolean",
          description: "Set true to request a free deterministic sample preview",
        },
      },
      required: ["targets"],
    },
    res: {
      type: "object",
      additionalProperties: false,
      properties: {
        schemaVersion: { type: "string" },
        generatedAt: { type: "string" },
        dataSource: { type: "string", enum: ["live", "fixture_demo", "fixture_fallback"] },
        count: { type: "integer" },
        ranked: { type: "array", items: { type: "object" } },
        noSafePick: { type: "boolean" },
        recommendedPick: { type: ["object", "null"] },
        highestRiskWarning: { type: "object" },
        comparisonDigest: { type: "string" },
        attestation: ATTESTATION_SCHEMA,
        disclaimer: { type: "string" },
      },
      required: [
        "schemaVersion",
        "generatedAt",
        "dataSource",
        "count",
        "ranked",
        "noSafePick",
        "recommendedPick",
        "highestRiskWarning",
        "comparisonDigest",
        "attestation",
        "disclaimer",
      ],
    },
  },
};

export function openApiSpec(origin: string, env: Env) {
  const paths: Record<string, unknown> = {};
  for (const [path, tool] of Object.entries(API_ROUTES)) {
    const amount = Number(PRICES[tool]).toFixed(6);
    paths[path] = {
      post: {
        operationId: tool,
        summary: TOOL_DESCRIPTIONS[tool],
        tags: ["Solana Perpetuals", "Prediction Markets", "MCP"],
        "x-payment-info": {
          price: { mode: "fixed", currency: "USD", amount },
          protocols: [{ x402: {} }],
        },
        requestBody: {
          required: true,
          content: { "application/json": { schema: API_SCHEMAS[tool].req } },
        },
        responses: {
          "200": {
            description: "Successful read-only Solana Perps & Prediction Markets JSON analysis with Memo v2 attestation",
            content: { "application/json": { schema: API_SCHEMAS[tool].res } },
          },
          "400": { description: "Invalid request JSON or out-of-range / disallowed query parameter" },
          "402": { description: "Payment Required (x402 v2 Solana Mainnet USDC)" },
        },
      },
    };
  }

  return {
    openapi: "3.1.0",
    info: {
      title: SERVICE_NAME,
      version: SERVICE_VERSION,
      description:
        "Autonomous Solana perpetuals funding/basis arbitrage radar & prediction market orderbook depth/divergence sentinel settled in Solana Mainnet USDC via x402 v2. Read-only analytics; zero private keys; unsigned Solana Memo v2 attestations.",
      "x-guidance":
        "Call POST /api/perps-funding-radar ($0.01), POST /api/prediction-depth-audit ($0.01), POST /api/cross-market-divergence ($0.02), or POST /api/market-compare-matrix ($0.02) using x402 v2 Solana USDC, or append ?sample=true for a free deterministic sample. Browse GET /api/catalog or connect MCP clients to POST /mcp.",
      contact: { email: env.CONTACT_EMAIL || "xgbtxy@users.noreply.github.com" },
    },
    servers: [{ url: origin }],
    paths,
  };
}

async function attachSettlement(
  res: Response,
  settle: (() => Promise<Record<string, unknown> | null>) | null,
): Promise<Response> {
  if (!settle) return res;
  const r = await settle();
  if (!r) return res;
  const h = new Headers(res.headers);
  h.set("PAYMENT-RESPONSE", btoa(JSON.stringify(r)));
  return new Response(res.body, { status: res.status, headers: h });
}

async function shouldSettleMcpResponse(res: Response): Promise<boolean> {
  if (res.status !== 200) return false;
  const ct = res.headers.get("content-type") || "";
  if (!ct.includes("application/json")) return false;
  try {
    const body = await res.clone().json();
    const items = Array.isArray(body) ? body : [body];
    if (items.length === 0) return false;
    for (const item of items) {
      if (!item || typeof item !== "object") return false;
      if ("error" in item && (item as { error?: unknown }).error) return false;
      if (!("result" in item)) return false;
      const result = (item as { result?: { isError?: unknown } }).result;
      if (result && result.isError === true) return false;
    }
    return true;
  } catch {
    return false;
  }
}

export async function handle(request: Request, env: Env, fetcher: typeof fetch = fetch): Promise<Response> {
  return withCors(await route(request, env, fetcher));
}

async function route(request: Request, env: Env, fetcher: typeof fetch): Promise<Response> {
  const url = new URL(request.url);
  if (request.method === "OPTIONS") return new Response(null, { status: 204 });

  if (url.pathname === "/favicon.ico") {
    return new Response(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#0d1422"/><text x="32" y="40" font-size="20" font-weight="bold" text-anchor="middle" fill="#14f195" font-family="monospace">SPP</text></svg>`,
      { status: 200, headers: { "content-type": "image/svg+xml", "cache-control": "public, max-age=86400" } },
    );
  }

  if (url.pathname === "/.well-known/x402") return Response.json(discoveryManifest(env, url.origin));
  if (url.pathname === "/openapi.json") return Response.json(openApiSpec(url.origin, env));

  if (url.pathname === "/llms.txt") {
    const lines = [
      `# ${SERVICE_NAME} (v${SERVICE_VERSION})`,
      "",
      `> Autonomous Solana perpetuals funding/basis arbitrage radar & prediction market orderbook depth/divergence sentinel settled in Solana Mainnet USDC (${SOLANA_MAINNET}, ${SOLANA_USDC_MINT}) via x402 v2.`,
      "",
      `- Interactive Terminal (HTML via Accept: text/html): ${url.origin}/`,
      `- Free Live/Demo Market Catalog (supports ?demo=1): ${url.origin}/api/catalog`,
      `- Streamable HTTP MCP Endpoint: ${url.origin}/mcp`,
      `- Discovery Manifest: ${url.origin}/.well-known/x402`,
      `- OpenAPI 3.1 Spec: ${url.origin}/openapi.json`,
      "",
      "## Paid Tools (Solana USDC via x402 v2)",
      ...(Object.keys(PRICES) as PaidTool[]).map(
        (t) => `- \`${t}\` ($${PRICES[t]} USDC): ${TOOL_DESCRIPTIONS[t]}`,
      ),
      "",
      "## REST Routes (POST)",
      ...Object.entries(API_ROUTES).map(
        ([path, tool]) => `- \`POST ${path}\` -> \`${tool}\` ($${PRICES[tool]} USDC)`,
      ),
      "",
      "Pass `{\"sample\": true}` in MCP `tools/call` or `?sample=true` on POST `/api/*` routes for a free deterministic offline sample.",
      "",
      `Disclaimer: ${READ_ONLY_DISCLAIMER}`,
    ];
    return new Response(lines.join("\n"), {
      status: 200,
      headers: { "content-type": "text/plain; charset=utf-8" },
    });
  }

  if (url.pathname === "/" && prefersHtml(request)) {
    return new Response(renderTerminalHtml(url.origin, env), {
      status: 200,
      headers: { "content-type": "text/html; charset=utf-8", vary: "Accept" },
    });
  }

  if (url.pathname === "/" || url.pathname === "/health") {
    return Response.json(
      {
        name: SERVICE_NAME,
        version: SERVICE_VERSION,
        network: env.NETWORK || SOLANA_MAINNET,
        asset: SOLANA_USDC_MINT,
        memoProgramId: MEMO_PROGRAM_ID,
        mcp: "/mcp",
        openapi: "/openapi.json",
        catalog: "/api/catalog",
        prices_usdc: PRICES,
        free_dry_run: isFreeDryRun(env),
        read_only: true,
      },
      url.pathname === "/" ? { headers: { vary: "Accept" } } : undefined,
    );
  }

  if (url.pathname === "/api/catalog") {
    if (request.method !== "GET") {
      return new Response("method not allowed", { status: 405, headers: { allow: "GET, OPTIONS" } });
    }
    const demo = url.searchParams.get("demo") === "1" || url.searchParams.get("demo") === "true";
    const [perpsRes, predRes] = await Promise.all([
      fetchSolanaPerps({ demo }, fetcher),
      fetchPredictionCatalog({ demo }, fetcher),
    ]);
    const radar = buildPerpsFundingRadar(perpsRes.markets, perpsRes.dataSource, { limit: 20 });
    return Response.json({
      schemaVersion: "1.0.0",
      generatedAt: radar.generatedAt,
      perpsSource: perpsRes.dataSource,
      predictionsSource: predRes.dataSource,
      perpsCount: radar.items.length,
      predictionsCount: predRes.markets.length,
      perps: radar.items,
      predictions: predRes.markets.slice(0, 20).map((m) => ({
        marketId: m.marketId,
        slug: m.slug,
        venue: m.venue,
        question: m.question,
        relatedAsset: m.relatedAsset,
        impliedDirection: m.impliedDirection,
        yesPrice: m.yesPrice,
        reportedLiquidityUsd: m.reportedLiquidityUsd,
        volume24hUsd: m.volume24hUsd,
        endDateIso: m.endDateIso,
      })),
      disclaimer: READ_ONLY_DISCLAIMER,
    });
  }

  const apiTool = API_ROUTES[url.pathname];
  if (apiTool) {
    if (request.method !== "POST") {
      return new Response("method not allowed", { status: 405, headers: { allow: "POST, OPTIONS" } });
    }
    const sampleQuery = url.searchParams.get("sample") === "true";
    const dryRun = isFreeDryRun(env);
    const reqSpec = buildRequirements(env, PRICES[apiTool], request.url, `${SERVICE_NAME} tool ${apiTool}`);

    // 1. 402-before-validation: unpaid requests immediately receive HTTP 402 + PAYMENT-REQUIRED
    if (!sampleQuery && !dryRun && !hasPaymentHeader(request.headers)) {
      return paymentRequiredResponse(reqSpec);
    }

    // 2. Malformed payment header check before body / facilitator /verify
    if (!sampleQuery && !dryRun && !readPaymentHeader(request.headers)) {
      return paymentRequiredResponse(reqSpec, "missing or malformed payment header");
    }

    // 3. Parse & validate parameters BEFORE calling facilitator /verify (zero facilitator/upstream waste on 400!)
    let body: Record<string, unknown> = {};
    try {
      const raw = await request.text();
      if (raw.trim()) {
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          return Response.json({ error: "request body must be a JSON object" }, { status: 400 });
        }
        body = parsed as Record<string, unknown>;
      }
      const effectiveBody = sampleQuery ? { ...body, sample: true } : body;
      validatePaidToolArgs(apiTool, effectiveBody);
    } catch (err) {
      if (err instanceof SyntaxError) {
        return Response.json({ error: "invalid JSON body" }, { status: 400 });
      }
      return Response.json({ error: err instanceof Error ? err.message : String(err) }, { status: 400 });
    }

    // 4. Verify payment with facilitator when paid
    let settle: (() => Promise<Record<string, unknown> | null>) | null = null;
    if (!sampleQuery && !dryRun) {
      const v = await verifyPayment(env, request.headers, reqSpec, fetcher);
      if (!v.ok) return paymentRequiredResponse(reqSpec, v.error);
      settle = v.settle;
    }

    // 5. Execute tool; never settle on runtime lookup error
    let out: unknown;
    try {
      out = await runPaidTool(apiTool, sampleQuery ? { ...body, sample: true } : body, fetcher);
    } catch (err) {
      return Response.json({ error: err instanceof Error ? err.message : String(err) }, { status: 400 });
    }
    return attachSettlement(Response.json(out), settle);
  }

  if (url.pathname !== "/mcp") return new Response("not found", { status: 404 });
  if (request.method !== "POST") {
    return new Response("method not allowed", { status: 405, headers: { allow: "POST, OPTIONS" } });
  }

  let parsed: unknown;
  try {
    parsed = await request.clone().json();
  } catch {
    return Response.json(
      { jsonrpc: "2.0", error: { code: -32700, message: "Parse error" }, id: null },
      { status: 400 },
    );
  }

  let settle: (() => Promise<Record<string, unknown> | null>) | null = null;
  const tool = paidToolOf(parsed);
  if (tool && !isFreeDryRun(env)) {
    const reqSpec = buildRequirements(env, PRICES[tool], request.url, `${SERVICE_NAME} tool ${tool}`);

    // 1. Unpaid MCP paid-tool call (single or batch) -> 402 before validation
    if (!hasPaymentHeader(request.headers)) {
      return paymentRequiredResponse(reqSpec);
    }

    // 2. Paid JSON-RPC batch -> fail-closed 400 -32600 with zero /verify & zero /settle
    if (Array.isArray(parsed) && parsed.length > 1) {
      return Response.json(
        {
          jsonrpc: "2.0",
          error: { code: -32600, message: "Paid tools/call cannot be batched; send one request per payment" },
          id: null,
        },
        { status: 400 },
      );
    }

    // 3. Malformed payment header -> 402
    if (!readPaymentHeader(request.headers)) {
      return paymentRequiredResponse(reqSpec, "missing or malformed payment header");
    }

    // 4. Validate single paid tool arguments BEFORE calling facilitator /verify
    const singleCall = (Array.isArray(parsed) ? parsed[0] : parsed) as RpcCall;
    try {
      validatePaidToolArgs(tool, singleCall.params?.arguments ?? {});
    } catch (err) {
      return Response.json(
        {
          jsonrpc: "2.0",
          error: { code: -32602, message: err instanceof Error ? err.message : String(err) },
          id: singleCall.id ?? null,
        },
        { status: 400 },
      );
    }

    // 5. Facilitator /verify
    const v = await verifyPayment(env, request.headers, reqSpec, fetcher);
    if (!v.ok) return paymentRequiredResponse(reqSpec, v.error);
    settle = v.settle;
  }

  const server = buildServer(fetcher);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  await server.connect(transport);
  const res = await transport.handleRequest(request);
  if (settle && !(await shouldSettleMcpResponse(res))) {
    return res;
  }
  return attachSettlement(res, settle);
}

export default {
  fetch: (req: Request, env: Env) => handle(req, env),
};
