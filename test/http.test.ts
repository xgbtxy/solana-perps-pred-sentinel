import { beforeEach, describe, expect, it } from "vitest";
import pkg from "../package.json";
import serverManifest from "../server.json";
import { createFixtureFetch } from "../src/core/fixtures";
import { clearOnchainCache } from "../src/core/onchain";
import { clearPerpsCache } from "../src/core/perps";
import { clearPredictionCache } from "../src/core/prediction";
import {
  JUPITER_JLP_POOL_ADDRESS,
  MEMO_PROGRAM_ID,
  SOLANA_MAINNET,
  SOLANA_USDC_MINT,
} from "../src/core/types";
import { API_ROUTES, handle, type Env } from "../src/index";
import { escapeHtml } from "../src/terminal";
import { PRICES, SERVICE_NAME, SERVICE_VERSION } from "../src/tools";
import { BASE_MAINNET, BASE_USDC_ASSET, DEFAULT_BASE_PAY_TO } from "../src/x402";

const HDR = { "content-type": "application/json", accept: "application/json, text/event-stream" };
const rpc = (method: string, params?: unknown, id = 1) => ({ jsonrpc: "2.0", id, method, params });
const postMcp = (body: unknown, headers: Record<string, string> = {}) =>
  new Request("https://spp.test/mcp", { method: "POST", headers: { ...HDR, ...headers }, body: JSON.stringify(body) });
const callTool = (name: string, args: unknown, id = 1) => rpc("tools/call", { name, arguments: args }, id);
const payHeader = btoa(JSON.stringify({ x402Version: 2, payload: { solanaTxBase64: "AQAB..." } }));
const ENV: Env = { PAY_TO: "BZzBzvG71psSKW9GHovEQvdhoF6hRNVJe6yWEyjYP1k3" };

function facilitatorAndUpstream(valid: boolean) {
  const calls: string[] = [];
  const upstream = createFixtureFetch();
  const f = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    calls.push(url);
    if (url.endsWith("/verify")) {
      return Response.json({ isValid: valid, invalidReason: valid ? undefined : "invalid_solana_signature" });
    }
    if (url.endsWith("/settle")) {
      return Response.json({ success: true, transaction: "5SolanaTxSig111111111111111111111111111111" });
    }
    return upstream(input, init);
  }) as unknown as typeof fetch;
  return { f, calls };
}

beforeEach(() => {
  clearPerpsCache();
  clearPredictionCache();
  clearOnchainCache();
});

describe("HTTP, x402 v2 Solana-USDC, Fail-Closed MCP, Glama A-Grade & Judge Terminal", () => {
  it("21. keeps package.json, server.json, and SERVICE_VERSION synchronized (v0.2.0, description <= 100c)", () => {
    expect(pkg.name).toBe("solana-perps-pred-sentinel");
    expect(pkg.version).toBe("0.2.0");
    expect(serverManifest.name).toBe("io.github.xgbtxy/solana-perps-pred-sentinel");
    expect(serverManifest.version).toBe("0.2.0");
    expect(serverManifest.description.length).toBeLessThanOrEqual(100);
    expect(SERVICE_NAME).toBe("solana-perps-pred-sentinel");
    expect(SERVICE_VERSION).toBe("0.2.0");
  });

  it("22. GET /health returns Solana USDC & Memo v2 metadata; 404/405/400 behave strictly", async () => {
    const r = await handle(new Request("https://spp.test/health"), ENV);
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({
      name: "solana-perps-pred-sentinel",
      version: "0.2.0",
      network: SOLANA_MAINNET,
      asset: SOLANA_USDC_MINT,
      memoProgramId: MEMO_PROGRAM_ID,
      read_only: true,
      prices_usdc: PRICES,
    });

    expect((await handle(new Request("https://spp.test/does-not-exist"), ENV)).status).toBe(404);
    expect((await handle(new Request("https://spp.test/mcp"), ENV)).status).toBe(405);
    expect((await handle(new Request("https://spp.test/api/perps-funding-radar"), ENV)).status).toBe(405);
    expect((await handle(new Request("https://spp.test/api/solana-onchain-perps-health"), ENV)).status).toBe(405);
    const putGuard = await handle(new Request("https://spp.test/api/pretrade-risk", { method: "PUT" }), ENV);
    expect(putGuard.status).toBe(405);
    expect(putGuard.headers.get("allow")).toBe("GET, POST, OPTIONS");
    expect((await handle(new Request("https://spp.test/api/catalog", { method: "POST" }), ENV)).status).toBe(405);
    expect((await handle(new Request("https://spp.test/mcp", { method: "POST", headers: HDR, body: "{" }), ENV)).status).toBe(400);
  });

  it("23. GET /favicon.ico serves SVG and GET /llms.txt advertises all 5 tools & Solana USDC", async () => {
    const fav = await handle(new Request("https://spp.test/favicon.ico"), ENV);
    expect(fav.status).toBe(200);
    expect(fav.headers.get("content-type")).toContain("image/svg+xml");

    const llms = await handle(new Request("https://spp.test/llms.txt"), ENV);
    expect(llms.status).toBe(200);
    const txt = await llms.text();
    expect(txt).toContain("solana-perps-pred-sentinel (v0.2.0)");
    expect(txt).toContain(SOLANA_MAINNET);
    expect(txt).toContain(SOLANA_USDC_MINT);
    for (const p of Object.keys(API_ROUTES)) {
      expect(txt).toContain(p);
    }
  });

  it("24. GET /api/catalog?demo=1 returns Solana L1 JLP + Perps + Prediction Markets with zero outbound fetches", async () => {
    const mustNotFetch = (async () => {
      throw new Error("demo catalog must never make network calls");
    }) as unknown as typeof fetch;

    const r = await handle(new Request("https://spp.test/api/catalog?demo=1"), ENV, mustNotFetch);
    expect(r.status).toBe(200);
    const j = (await r.json()) as {
      perpsSource: string;
      predictionsSource: string;
      onchainSource: string;
      perpsCount: number;
      predictionsCount: number;
      solanaL1: { l1Status: string; preTradeGate: string; jlpPool: { aumUsd: number; custodyCount: number } };
    };
    expect(j.perpsSource).toBe("fixture_demo");
    expect(j.predictionsSource).toBe("fixture_demo");
    expect(j.onchainSource).toBe("fixture_demo");
    expect(j.perpsCount).toBe(6);
    expect(j.predictionsCount).toBe(5);
    expect(j.solanaL1.l1Status).toBe("HEALTHY");
    expect(j.solanaL1.preTradeGate).toBe("SAFE");
    expect(j.solanaL1.jlpPool.aumUsd).toBe(580_849_897.38);
    expect(j.solanaL1.jlpPool.custodyCount).toBe(6);
  });

  it("25. GET /.well-known/x402 exposes full dynamic Solana-USDC resources, endpoints, and 6 paid tools", async () => {
    const r = await handle(new Request("https://spp.test/.well-known/x402"), ENV);
    expect(r.status).toBe(200);
    const m = (await r.json()) as {
      x402Version: number;
      network: string;
      asset: string;
      payTo: string;
      memoProgramId: string;
      resources: string[];
      endpoints: Record<string, { paid: boolean; priceUsd: string; method?: string }>;
      tools: Array<{ name: string; priceUsd: string; priceAtomic: string; endpoint: string }>;
    };
    expect(m).toMatchObject({
      x402Version: 2,
      network: SOLANA_MAINNET,
      asset: SOLANA_USDC_MINT,
      payTo: ENV.PAY_TO,
      memoProgramId: MEMO_PROGRAM_ID,
    });
    expect(m.resources).toEqual([
      "https://spp.test/api/perps-funding-radar",
      "https://spp.test/api/pretrade-risk",
      "https://spp.test/api/prediction-depth-audit",
      "https://spp.test/api/cross-market-divergence",
      "https://spp.test/api/market-compare-matrix",
      "https://spp.test/api/solana-onchain-perps-health",
    ]);
    expect(m.endpoints["/api/catalog"].paid).toBe(false);
    expect(m.endpoints["/api/pretrade-risk"].method).toBe("GET, POST");
    expect(m.tools.map((t) => [t.name, t.priceUsd, t.priceAtomic])).toEqual([
      ["perps_funding_radar", "0.01", "10000"],
      ["perps_pretrade_risk_guard", "0.01", "10000"],
      ["prediction_depth_audit", "0.01", "10000"],
      ["cross_market_divergence", "0.02", "20000"],
      ["market_compare_matrix", "0.02", "20000"],
      ["solana_onchain_perps_health", "0.01", "10000"],
    ]);
  });

  it("26. GET /openapi.json is strict OpenAPI 3.1 + x-payment-info and matches actual 200 response keys", async () => {
    const r = await handle(new Request("https://spp.test/openapi.json"), ENV);
    expect(r.status).toBe(200);
    const spec = (await r.json()) as {
      openapi: string;
      paths: Record<
        string,
        {
          post: {
            "x-payment-info": { price: { amount: string; currency: string } };
            requestBody: { content: { "application/json": { schema: { additionalProperties: boolean } } } };
            responses: {
              "200": {
                content: {
                  "application/json": { schema: { properties: Record<string, unknown>; required: string[] } };
                };
              };
              "402": unknown;
            };
          };
        }
      >;
    };
    expect(spec.openapi).toBe("3.1.0");
    expect(spec.paths["/api/perps-funding-radar"].post["x-payment-info"].price.amount).toBe("0.010000");
    expect(spec.paths["/api/pretrade-risk"].post["x-payment-info"].price.amount).toBe("0.010000");
    expect((spec.paths["/api/pretrade-risk"] as { get?: { "x-payment-info": { price: { amount: string } } } }).get?.["x-payment-info"].price.amount).toBe("0.010000");
    expect(spec.paths["/api/cross-market-divergence"].post["x-payment-info"].price.amount).toBe("0.020000");
    expect(spec.paths["/api/solana-onchain-perps-health"].post["x-payment-info"].price.amount).toBe("0.010000");

    // Verify zero mismatch between OpenAPI 200 response schema keys and actual sample responses!
    for (const path of Object.keys(API_ROUTES)) {
      const postOp = spec.paths[path].post;
      expect(postOp.requestBody.content["application/json"].schema.additionalProperties).toBe(false);
      expect(postOp.responses["402"]).toBeTruthy();

      const sampleRes = await handle(new Request(`https://spp.test${path}?sample=true`, { method: "POST" }), ENV);
      const actualBody = (await sampleRes.json()) as Record<string, unknown>;
      const schemaProps = Object.keys(postOp.responses["200"].content["application/json"].schema.properties).sort();
      const requiredProps = [...postOp.responses["200"].content["application/json"].schema.required].sort();
      expect(Object.keys(actualBody).sort(), path).toEqual(schemaProps);
      expect(requiredProps, path).toEqual(schemaProps);
    }
  });

  it("27. enforces 402-before-validation on all 6 unpaid POST /api/* endpoints & GET /api/pretrade-risk", async () => {
    for (const [path, expectedAtomic] of [
      ["/api/perps-funding-radar", "10000"],
      ["/api/pretrade-risk", "10000"],
      ["/api/prediction-depth-audit", "10000"],
      ["/api/cross-market-divergence", "20000"],
      ["/api/market-compare-matrix", "20000"],
      ["/api/solana-onchain-perps-health", "10000"],
    ]) {
      const r = await handle(new Request(`https://spp.test${path}`, { method: "POST", body: "not-valid-json" }), ENV);
      expect(r.status, path).toBe(402);
      const hdr = JSON.parse(atob(r.headers.get("PAYMENT-REQUIRED")!));
      const body = (await r.json()) as {
        x402Version: number;
        accepts: Array<{ amount: string; network: string; asset: string; payTo: string }>;
      };
      expect(body).toEqual(hdr);
      expect(body.x402Version).toBe(2);
      expect(body.accepts[0]).toMatchObject({
        amount: expectedAtomic,
        network: SOLANA_MAINNET,
        asset: SOLANA_USDC_MINT,
        payTo: ENV.PAY_TO,
      });
    }
  });

  it("28. serves ?sample=true on all 5 REST endpoints with zero outbound network calls", async () => {
    const mustNotFetch = (async () => {
      throw new Error("sample must never make outbound requests");
    }) as unknown as typeof fetch;

    for (const path of Object.keys(API_ROUTES)) {
      const r = await handle(new Request(`https://spp.test${path}?sample=true`, { method: "POST" }), ENV, mustNotFetch);
      expect(r.status, path).toBe(200);
      const j = (await r.json()) as { attestation: { instruction: { programId: string; keys: unknown[] } } };
      expect(j.attestation.instruction.programId).toBe(MEMO_PROGRAM_ID);
      expect(j.attestation.instruction.keys).toEqual([]);
    }
  });

  it("29. validates parameters BEFORE calling facilitator /verify on paid REST calls (zero /verify & zero /settle)", async () => {
    const badCases: Array<[string, string]> = [
      ["/api/perps-funding-radar", "{broken-json"],
      ["/api/perps-funding-radar", JSON.stringify([1, 2, 3])],
      ["/api/perps-funding-radar", JSON.stringify({ unexpected_field: true })],
      ["/api/perps-funding-radar", JSON.stringify({ limit: 999 })],
      ["/api/perps-funding-radar", JSON.stringify({ min_abs_funding_apr: -10 })],
      ["/api/perps-funding-radar", JSON.stringify({ side: "NEUTRAL" })],
      ["/api/perps-funding-radar", JSON.stringify({ side: "long" })],
      ["/api/pretrade-risk", JSON.stringify({ leverage: 99 })],
      ["/api/pretrade-risk", JSON.stringify({ leverage: 0 })],
      ["/api/pretrade-risk", JSON.stringify({ notional_usd: 5 })],
      ["/api/pretrade-risk", JSON.stringify({ include_onchain: "yes" })],
      ["/api/pretrade-risk", JSON.stringify({ symbol: "https://127.0.0.1/admin" })],
      ["/api/pretrade-risk", JSON.stringify({ extra_param: true })],
      ["/api/prediction-depth-audit", JSON.stringify({})],
      ["/api/prediction-depth-audit", JSON.stringify({ market_query: "https://169.254.169.254/latest/meta-data" })],
      ["/api/cross-market-divergence", JSON.stringify({ asset: "DOGE" })],
      ["/api/cross-market-divergence", JSON.stringify({ asset: "SOL", side: "BOTH" })],
      ["/api/market-compare-matrix", JSON.stringify({ targets: ["SOL-PERP"] })],
      ["/api/market-compare-matrix", JSON.stringify({ targets: ["SOL-PERP", "sol-perp"] })],
      ["/api/solana-onchain-perps-health", JSON.stringify({ include_custodies: "yes" })],
      ["/api/solana-onchain-perps-health", JSON.stringify({ extra_key: 1 })],
    ];

    for (const [path, rawBody] of badCases) {
      const spy = facilitatorAndUpstream(true);
      const r = await handle(
        new Request(`https://spp.test${path}`, {
          method: "POST",
          headers: { "content-type": "application/json", "PAYMENT-SIGNATURE": payHeader },
          body: rawBody,
        }),
        ENV,
        spy.f,
      );
      expect(r.status, `${path} ${rawBody}`).toBe(400);
      expect(spy.calls, `${path} must not call /verify or upstream`).toHaveLength(0);
      expect(r.headers.get("PAYMENT-RESPONSE")).toBeNull();
    }
  });

  it("30. verifies and settles valid paid REST calls, and never settles when runtime lookup returns 400", async () => {
    const { f, calls } = facilitatorAndUpstream(true);
    const ok = await handle(
      new Request("https://spp.test/api/cross-market-divergence", {
        method: "POST",
        headers: { "content-type": "application/json", "PAYMENT-SIGNATURE": payHeader },
        body: JSON.stringify({ asset: "SOL" }),
      }),
      ENV,
      f,
    );
    expect(ok.status).toBe(200);
    expect(JSON.parse(atob(ok.headers.get("PAYMENT-RESPONSE")!)).transaction).toBe(
      "5SolanaTxSig111111111111111111111111111111",
    );
    expect(calls.some((u) => u.endsWith("/verify"))).toBe(true);
    expect(calls.some((u) => u.endsWith("/settle"))).toBe(true);

    // Valid syntax query that does not exist in live catalog -> 400 after /verify, ZERO /settle!
    const missAttempt = facilitatorAndUpstream(true);
    const miss = await handle(
      new Request("https://spp.test/api/prediction-depth-audit", {
        method: "POST",
        headers: { "content-type": "application/json", "X-PAYMENT": payHeader },
        body: JSON.stringify({ market_query: "totally-nonexistent-slug-9999" }),
      }),
      ENV,
      missAttempt.f,
    );
    expect(miss.status).toBe(400);
    expect(missAttempt.calls.some((u) => u.endsWith("/settle"))).toBe(false);
  });

  it("31. rejects invalid payment signatures, malformed base64 headers, and facilitator outages with 402", async () => {
    const { f, calls } = facilitatorAndUpstream(false);
    const r1 = await handle(
      new Request("https://spp.test/api/perps-funding-radar", {
        method: "POST",
        headers: { "X-PAYMENT": payHeader, "content-type": "application/json" },
        body: JSON.stringify({ symbol: "SOL" }),
      }),
      ENV,
      f,
    );
    expect(r1.status).toBe(402);
    expect(((await r1.json()) as { error: string }).error).toBe("invalid_solana_signature");
    expect(calls).toHaveLength(1);

    const malformedSpy = facilitatorAndUpstream(true);
    const r2 = await handle(
      new Request("https://spp.test/api/perps-funding-radar", {
        method: "POST",
        headers: { "X-PAYMENT": "%%%not-base64%%%" },
      }),
      ENV,
      malformedSpy.f,
    );
    expect(r2.status).toBe(402);
    expect(malformedSpy.calls).toHaveLength(0);

    const down = (async () => {
      throw new Error("facilitator timeout");
    }) as unknown as typeof fetch;
    const r3 = await handle(
      new Request("https://spp.test/api/perps-funding-radar", {
        method: "POST",
        headers: { "PAYMENT-SIGNATURE": payHeader },
      }),
      ENV,
      down,
    );
    expect(r3.status).toBe(402);
    expect(((await r3.json()) as { error: string }).error).toBe("facilitator unreachable");
  });

  it("32. FREE_DRY_RUN=true allows paid endpoints without payment headers", async () => {
    const r = await handle(
      new Request("https://spp.test/api/market-compare-matrix", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ targets: ["SOL-PERP", "ETH-PERP"], demo: true }),
      }),
      { ...ENV, FREE_DRY_RUN: "true" },
    );
    expect(r.status).toBe(200);
    expect(((await r.json()) as { count: number }).count).toBe(2);
  });

  it("33. MCP JSON-RPC initialize, notifications/initialized, tools/list, and sample_tools work cleanly", async () => {
    const init = await handle(
      postMcp(rpc("initialize", { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "t", version: "1" } })),
      ENV,
    );
    expect(init.status).toBe(200);
    expect(((await init.json()) as { result: { serverInfo: { name: string } } }).result.serverInfo.name).toBe(
      "solana-perps-pred-sentinel",
    );

    const notif = await handle(postMcp({ jsonrpc: "2.0", method: "notifications/initialized" }), ENV);
    expect(notif.status).toBe(202);

    const free = await handle(postMcp(callTool("sample_tools", {})), ENV);
    expect(free.status).toBe(200);
  });

  it("34. passes Glama A-grade TDQS checks: imperative verbs, zero parentheses, annotations & strict inputSchema", async () => {
    const list = await handle(postMcp(rpc("tools/list", {}, 2)), ENV);
    const listJson = (await list.json()) as {
      result: {
        tools: Array<{
          name: string;
          title?: string;
          description?: string;
          inputSchema?: {
            additionalProperties?: boolean;
            properties?: Record<string, { description?: string }>;
          };
          annotations?: Record<string, boolean>;
        }>;
      };
    };
    expect(listJson.result.tools.map((t) => t.name).sort()).toEqual([
      "cross_market_divergence",
      "market_compare_matrix",
      "perps_funding_radar",
      "perps_pretrade_risk_guard",
      "prediction_depth_audit",
      "sample_tools",
      "solana_onchain_perps_health",
    ]);

    for (const t of listJson.result.tools) {
      expect(t.title, t.name).toBeTruthy();
      expect(t.description, t.name).toMatch(/^(Scan|Audit|Compute|Compare|Verify|List)\b/);
      expect(t.description, t.name).not.toMatch(/[()]/);
      expect(t.inputSchema?.additionalProperties, t.name).toBe(false);

      for (const [propName, propSchema] of Object.entries(t.inputSchema?.properties ?? {})) {
        expect(propSchema.description, `${t.name}.${propName}`).toBeTruthy();
        expect(propSchema.description, `${t.name}.${propName}`).not.toMatch(/[()]/);
      }

      if (t.name !== "sample_tools") {
        expect(t.annotations, t.name).toEqual({
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: true,
        });
      }
    }
  });

  it("35. enforces HTTP 402 on unpaid single and mixed-batch MCP tools/call", async () => {
    const u1 = await handle(postMcp(callTool("perps_funding_radar", { symbol: "SOL" })), ENV);
    expect(u1.status).toBe(402);
    expect(((await u1.json()) as { accepts: Array<{ amount: string }> }).accepts[0].amount).toBe("10000");

    const u2 = await handle(postMcp(callTool("cross_market_divergence", { asset: "SOL" })), ENV);
    expect(u2.status).toBe(402);
    expect(((await u2.json()) as { accepts: Array<{ amount: string }> }).accepts[0].amount).toBe("20000");

    const u3 = await handle(postMcp(callTool("solana_onchain_perps_health", {})), ENV);
    expect(u3.status).toBe(402);
    expect(((await u3.json()) as { accepts: Array<{ amount: string }> }).accepts[0].amount).toBe("10000");

    const uBatch = await handle(postMcp([callTool("sample_tools", {}, 1), callTool("perps_funding_radar", {}, 2)]), ENV);
    expect(uBatch.status).toBe(402);
  });

  it("36. serves sample: true across all 5 paid MCP tools with zero outbound fetches", async () => {
    const mustNotFetch = (async () => {
      throw new Error("MCP sample must not fetch");
    }) as unknown as typeof fetch;

    for (const tool of Object.keys(PRICES)) {
      const r = await handle(postMcp(callTool(tool, { sample: true })), ENV, mustNotFetch);
      expect(r.status, tool).toBe(200);
    }
  });

  it("37. verifies and settles paid single MCP tools/call end-to-end with PAYMENT-RESPONSE", async () => {
    const { f, calls } = facilitatorAndUpstream(true);
    const res = await handle(
      postMcp(callTool("cross_market_divergence", { asset: "BTC" }), { "PAYMENT-SIGNATURE": payHeader }),
      ENV,
      f,
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("PAYMENT-RESPONSE")).toBeTruthy();
    expect(calls.some((u) => u.endsWith("/verify"))).toBe(true);
    expect(calls.some((u) => u.endsWith("/settle"))).toBe(true);

    const payload = (await res.json()) as { result: { content: Array<{ text: string }> } };
    const report = JSON.parse(payload.result.content[0].text) as {
      divergence: { perps_vs_prediction_signal: string };
    };
    expect(report.divergence.perps_vs_prediction_signal).toBe("PERPS_PANIC_SHORT_VS_PREDICTION_RESILIENT");
  });

  it("38. validates paid MCP arguments BEFORE /verify and blocks SSRF / extra keys with zero /verify & zero /settle", async () => {
    for (const badArgs of [
      { market_query: "https://169.254.169.254/latest/meta-data" },
      { extra_unknown: 123, market_query: "sol-above-80-dec" },
      {},
    ]) {
      const spy = facilitatorAndUpstream(true);
      const r = await handle(
        postMcp(callTool("prediction_depth_audit", badArgs), { "PAYMENT-SIGNATURE": payHeader }),
        ENV,
        spy.f,
      );
      expect(r.status).toBe(400);
      expect(r.headers.get("PAYMENT-RESPONSE")).toBeNull();
      expect(spy.calls).toHaveLength(0);
    }
  });

  it("39. blocks paid /mcp JSON-RPC batch bypass with 400 -32600 and zero /verify & zero /settle", async () => {
    const attempt1 = facilitatorAndUpstream(true);
    const res1 = await handle(
      postMcp(
        [callTool("perps_funding_radar", { symbol: "SOL" }, 1), rpc("bogus/method", {}, 2)],
        { "PAYMENT-SIGNATURE": payHeader },
      ),
      ENV,
      attempt1.f,
    );
    expect(res1.status).toBe(400);
    expect(res1.headers.get("PAYMENT-RESPONSE")).toBeNull();
    expect(((await res1.json()) as { error: { code: number } }).error.code).toBe(-32600);
    expect(attempt1.calls).toHaveLength(0);

    const attempt2 = facilitatorAndUpstream(true);
    const res2 = await handle(
      postMcp(
        [
          callTool("perps_funding_radar", { symbol: "SOL" }, 1),
          callTool("cross_market_divergence", { asset: "SOL" }, 2),
        ],
        { "PAYMENT-SIGNATURE": payHeader },
      ),
      ENV,
      attempt2.f,
    );
    expect(res2.status).toBe(400);
    expect(attempt2.calls).toHaveLength(0);
  });

  it("40. never charges or verifies id-less 202 JSON-RPC notifications on /mcp", async () => {
    const spy = facilitatorAndUpstream(true);
    const paidNotif = await handle(
      postMcp(
        {
          jsonrpc: "2.0",
          method: "tools/call",
          params: { name: "cross_market_divergence", arguments: { asset: "SOL" } },
        },
        { "PAYMENT-SIGNATURE": payHeader },
      ),
      ENV,
      spy.f,
    );
    expect(paidNotif.status).toBe(202);
    expect(paidNotif.headers.get("PAYMENT-RESPONSE")).toBeNull();
    expect(spy.calls).toHaveLength(0);

    const unpaidNotif = await handle(
      postMcp({
        jsonrpc: "2.0",
        method: "tools/call",
        params: { name: "perps_funding_radar", arguments: {} },
      }),
      ENV,
      spy.f,
    );
    expect(unpaidNotif.status).toBe(202);
    expect(spy.calls).toHaveLength(0);
  });

  it("41. OPTIONS preflight and all responses expose required x402 & MCP CORS headers", async () => {
    for (const p of ["/", "/health", "/api/catalog", "/.well-known/x402", "/openapi.json", "/mcp"]) {
      const opt = await handle(new Request(`https://spp.test${p}`, { method: "OPTIONS" }), ENV);
      expect(opt.status, p).toBe(204);
      expect(opt.headers.get("Access-Control-Allow-Origin")).toBe("*");
      expect(opt.headers.get("Access-Control-Expose-Headers")).toContain("PAYMENT-REQUIRED");
      expect(opt.headers.get("Access-Control-Expose-Headers")).toContain("PAYMENT-RESPONSE");
    }
  });

  it("42. GET / negotiates zero-CDN dark Interactive Judge Terminal, compiles JS cleanly, escapes XSS & links Glama", async () => {
    for (const accept of [undefined, "*/*", "application/json", "application/json, text/html;q=0.7", "text/html;q=0"]) {
      const headers: Record<string, string> = accept ? { accept } : {};
      const r = await handle(new Request("https://spp.test/", { headers }), ENV);
      expect(r.headers.get("content-type"), String(accept)).toContain("application/json");
      expect(r.headers.get("vary")).toContain("Accept");
    }

    const htmlRes = await handle(
      new Request("https://spp.test/", {
        headers: { accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8" },
      }),
      ENV,
    );
    expect(htmlRes.status).toBe(200);
    expect(htmlRes.headers.get("content-type")).toContain("text/html");
    const html = await htmlRes.text();

    expect(html).toContain("Solana Perps &amp; Prediction Sentinel Terminal");
    expect(html).toContain("perps_funding_radar");
    expect(html).toContain("perps_pretrade_risk_guard");
    expect(html).toContain("/api/pretrade-risk");
    expect(html).toContain("prediction_depth_audit");
    expect(html).toContain("cross_market_divergence");
    expect(html).toContain("market_compare_matrix");
    expect(html).toContain("solana_onchain_perps_health");
    expect(html).toContain(JUPITER_JLP_POOL_ADDRESS);
    expect(html).toContain("Copy Memo v2");
    expect(html).toContain(
      '<a href="https://glama.ai/mcp/servers/xgbtxy/solana-perps-pred-sentinel" target="_blank" rel="noopener">Glama MCP Server</a>',
    );
    expect(html).toContain(
      '<a href="https://glama.ai/mcp/connectors/io.github.xgbtxy/solana-perps-pred-sentinel" target="_blank" rel="noopener">Glama MCP Connector</a>',
    );
    expect(html).not.toMatch(/<script[^>]+src=/i);
    expect(html).not.toMatch(/<link[^>]+href=["']https?:/i);

    expect(escapeHtml("XSS'\"<>&")).toBe("XSS&#39;&quot;&lt;&gt;&amp;");

    const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
    expect(scriptMatch).toBeTruthy();
    expect(scriptMatch![1]).toContain('.replace(/\'/g, "&#39;")');
    expect(() => new Function(scriptMatch![1])).not.toThrow();

    const escLine = scriptMatch![1].match(/const esc = [^\n]+/)?.[0];
    const escFn = new Function(`${escLine}; return esc;`)() as (s: unknown) => string;
    expect(escFn("BAD' onclick='alert(1)\"<>&")).toBe("BAD&#39; onclick=&#39;alert(1)&quot;&lt;&gt;&amp;");
  });

  it("43. settles paid REST & MCP solana_onchain_perps_health and side-aware perps_funding_radar end-to-end", async () => {
    const spyRest = facilitatorAndUpstream(true);
    const restRes = await handle(
      new Request("https://spp.test/api/solana-onchain-perps-health", {
        method: "POST",
        headers: { "content-type": "application/json", "PAYMENT-SIGNATURE": payHeader },
        body: JSON.stringify({ include_custodies: true }),
      }),
      ENV,
      spyRest.f,
    );
    expect(restRes.status).toBe(200);
    expect(restRes.headers.get("PAYMENT-RESPONSE")).toBeTruthy();
    const onchainBody = (await restRes.json()) as {
      dataSource: string;
      l1Status: string;
      preTradeGate: string;
      jlpPool: { aumUsd: number; custodies: unknown[] };
      attestation: { instruction: { programId: string; keys: unknown[] } };
    };
    expect(onchainBody.dataSource).toBe("live");
    expect(onchainBody.l1Status).toBe("HEALTHY");
    expect(onchainBody.preTradeGate).toBe("SAFE");
    expect(onchainBody.jlpPool.aumUsd).toBe(580_849_897.38);
    expect(onchainBody.jlpPool.custodies).toHaveLength(6);
    expect(onchainBody.attestation.instruction.programId).toBe(MEMO_PROGRAM_ID);
    expect(onchainBody.attestation.instruction.keys).toEqual([]);

    clearOnchainCache();
    const spyMcp = facilitatorAndUpstream(true);
    const mcpRes = await handle(
      postMcp(callTool("solana_onchain_perps_health", { include_custodies: false }), {
        "PAYMENT-SIGNATURE": payHeader,
      }),
      ENV,
      spyMcp.f,
    );
    expect(mcpRes.status).toBe(200);
    expect(mcpRes.headers.get("PAYMENT-RESPONSE")).toBeTruthy();
    const mcpJson = (await mcpRes.json()) as { result: { content: Array<{ text: string }> } };
    const mcpReport = JSON.parse(mcpJson.result.content[0].text) as {
      jlpPool: { custodyCount: number; custodies: unknown[] };
    };
    expect(mcpReport.jlpPool.custodyCount).toBe(6);
    expect(mcpReport.jlpPool.custodies).toEqual([]);

    // Side-aware paid REST call on perps_funding_radar (LONG vs SHORT on SOL)
    const spyLong = facilitatorAndUpstream(true);
    const longRes = await handle(
      new Request("https://spp.test/api/perps-funding-radar", {
        method: "POST",
        headers: { "content-type": "application/json", "PAYMENT-SIGNATURE": payHeader },
        body: JSON.stringify({ symbol: "SOL", side: "LONG" }),
      }),
      ENV,
      spyLong.f,
    );
    expect(longRes.status).toBe(200);
    const longReport = (await longRes.json()) as { items: Array<{ verdict: string }> };
    expect(longReport.items[0].verdict).toBe("BLOCK");

    const spyShort = facilitatorAndUpstream(true);
    const shortRes = await handle(
      new Request("https://spp.test/api/perps-funding-radar", {
        method: "POST",
        headers: { "content-type": "application/json", "PAYMENT-SIGNATURE": payHeader },
        body: JSON.stringify({ symbol: "SOL", side: "SHORT" }),
      }),
      ENV,
      spyShort.f,
    );
    expect(shortRes.status).toBe(200);
    const shortReport = (await shortRes.json()) as { items: Array<{ verdict: string }> };
    expect(shortReport.items[0].verdict).toBe("SAFE");
  });

  it("44. enforces P1/P2 hardening: explicit sample miss 400, paid body.sample 400, RPC key redaction & fail-closed /settle 402", async () => {
    // Explicit nonexistent market_query with ?sample=true must return 400 (no silent market swap!)
    const sampleMiss = await handle(
      new Request("https://spp.test/api/prediction-depth-audit?sample=true", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ market_query: "nonexistent-judge-slug-xyz" }),
      }),
      ENV,
    );
    expect(sampleMiss.status).toBe(400);

    // Paid REST call with body.sample=true must reject with 400 BEFORE /verify (prevent accidental USDC charge)
    const spySampleBody = facilitatorAndUpstream(true);
    const bodySampleRes = await handle(
      new Request("https://spp.test/api/perps-funding-radar", {
        method: "POST",
        headers: { "content-type": "application/json", "PAYMENT-SIGNATURE": payHeader },
        body: JSON.stringify({ sample: true }),
      }),
      ENV,
      spySampleBody.f,
    );
    expect(bodySampleRes.status).toBe(400);
    expect(spySampleBody.calls).toHaveLength(0);

    // SOLANA_RPC_URL secret must never leak on ?sample=true
    const secretEnv: Env = { ...ENV, SOLANA_RPC_URL: "https://rpc.example.com/v2/SECRET_API_KEY_999" };
    const sampleOnchain = await handle(
      new Request("https://spp.test/api/solana-onchain-perps-health?sample=true", { method: "POST" }),
      secretEnv,
    );
    expect(sampleOnchain.status).toBe(200);
    const sampleText = await sampleOnchain.text();
    expect(sampleText).toContain("https://rpc.example.com");
    expect(sampleText).not.toContain("SECRET_API_KEY_999");

    // Fail-closed /settle rejection (success: false) must return HTTP 402 without leaking paid payload
    const upstream = createFixtureFetch();
    const failSettleFetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const u = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (u.endsWith("/verify")) return Response.json({ isValid: true });
      if (u.endsWith("/settle")) return Response.json({ success: false, errorReason: "solana_tx_simulation_failed" });
      return upstream(input, init);
    }) as unknown as typeof fetch;

    const failSettleRes = await handle(
      new Request("https://spp.test/api/perps-funding-radar", {
        method: "POST",
        headers: { "content-type": "application/json", "PAYMENT-SIGNATURE": payHeader },
        body: JSON.stringify({ symbol: "SOL" }),
      }),
      ENV,
      failSettleFetch,
    );
    expect(failSettleRes.status).toBe(402);
    expect(((await failSettleRes.json()) as { error: string }).error).toBe("solana_tx_simulation_failed");
  });

  it("45. supports GET & POST /api/pretrade-risk + MCP perps_pretrade_risk_guard with x402 paywall, strict query validation & sample mode", async () => {
    // 1. Unpaid GET /api/pretrade-risk -> 402-before-validation with Solana USDC challenge
    const unpaidGet = await handle(
      new Request("https://spp.test/api/pretrade-risk?symbol=SOL-PERP&leverage=notanumber", { method: "GET" }),
      ENV,
    );
    expect(unpaidGet.status).toBe(402);
    expect(unpaidGet.headers.get("PAYMENT-REQUIRED")).toBeTruthy();

    // 2. Free GET /api/pretrade-risk?sample=true -> 200 with zero outbound fetches
    const mustNotFetch = (async () => {
      throw new Error("GET sample must never fetch");
    }) as unknown as typeof fetch;
    const sampleGet = await handle(
      new Request("https://spp.test/api/pretrade-risk?symbol=SOL-PERP&side=LONG&leverage=5&notional_usd=10000&sample=true"),
      ENV,
      mustNotFetch,
    );
    expect(sampleGet.status).toBe(200);
    const sampleBody = (await sampleGet.json()) as {
      dataSource: string;
      guard: { verdict: string; recommendedMaxLeverage: number; effectiveRiskScore: number };
      liquidationMargin: { requestedLeverage: number; effectiveLiquidationSafetyMarginPct: number };
      attestation: { instruction: { programId: string; keys: unknown[] } };
    };
    expect(sampleBody.dataSource).toBe("fixture_demo");
    expect(sampleBody.guard.verdict).toBe("BLOCK");
    expect(sampleBody.guard.recommendedMaxLeverage).toBe(1);
    expect(sampleBody.liquidationMargin.requestedLeverage).toBe(5);
    expect(sampleBody.attestation.instruction.programId).toBe(MEMO_PROGRAM_ID);
    expect(sampleBody.attestation.instruction.keys).toEqual([]);

    // 3. Paid GET /api/pretrade-risk rejects invalid query params BEFORE /verify (zero /verify & zero /settle)
    for (const qs of [
      "leverage=abc",
      "leverage=99",
      "side=BOTH",
      "unknown_param=1",
      "include_onchain=maybe",
      "symbol=https://169.254.169.254",
      "sample=1",
    ]) {
      const spy = facilitatorAndUpstream(true);
      const r = await handle(
        new Request(`https://spp.test/api/pretrade-risk?${qs}`, {
          method: "GET",
          headers: { "PAYMENT-SIGNATURE": payHeader },
        }),
        ENV,
        spy.f,
      );
      expect(r.status, qs).toBe(400);
      expect(spy.calls, qs).toHaveLength(0);
    }

    // 4. Paid GET /api/pretrade-risk settles end-to-end with PAYMENT-RESPONSE
    const spyGet = facilitatorAndUpstream(true);
    const paidGet = await handle(
      new Request("https://spp.test/api/pretrade-risk?symbol=ETH-PERP&side=LONG&leverage=3&notional_usd=2500", {
        method: "GET",
        headers: { "PAYMENT-SIGNATURE": payHeader },
      }),
      ENV,
      spyGet.f,
    );
    expect(paidGet.status).toBe(200);
    expect(paidGet.headers.get("PAYMENT-RESPONSE")).toBeTruthy();
    const paidGetBody = (await paidGet.json()) as {
      dataSource: string;
      guard: { verdict: string; recommendedMaxLeverage: number };
      solanaL1Gate: { checked: boolean; preTradeGate: string };
    };
    expect(paidGetBody.dataSource).toBe("live");
    expect(paidGetBody.guard.verdict).toBe("SAFE");
    expect(paidGetBody.guard.recommendedMaxLeverage).toBe(10);
    expect(paidGetBody.solanaL1Gate.checked).toBe(true);
    expect(paidGetBody.solanaL1Gate.preTradeGate).toBe("SAFE");

    // 5. Paid MCP tools/call perps_pretrade_risk_guard settles end-to-end
    const spyMcp = facilitatorAndUpstream(true);
    const mcpRes = await handle(
      postMcp(
        callTool("perps_pretrade_risk_guard", { symbol: "SOL", side: "SHORT", leverage: 3, include_onchain: true }),
        { "PAYMENT-SIGNATURE": payHeader },
      ),
      ENV,
      spyMcp.f,
    );
    expect(mcpRes.status).toBe(200);
    expect(mcpRes.headers.get("PAYMENT-RESPONSE")).toBeTruthy();
    const mcpJson = (await mcpRes.json()) as { result: { content: Array<{ text: string }> } };
    const report = JSON.parse(mcpJson.result.content[0].text) as {
      guard: { verdict: string; evaluatedSide: string };
      liquidationMargin: { leverageUtilizationStatus: string };
    };
    expect(report.guard.evaluatedSide).toBe("SHORT");
    expect(report.guard.verdict).toBe("SAFE");
    expect(report.liquidationMargin.leverageUtilizationStatus).toBe("WITHIN_SAFE_ENVELOPE");
  });

  it("46. advertises optional secondary Base USDC (eip155:8453) rail in accepts[] and /.well-known/x402 while keeping Solana accepts[0] 100% unchanged", async () => {
    const r = await handle(new Request("https://spp.test/api/pretrade-risk", { method: "GET" }), ENV);
    expect(r.status).toBe(402);
    const body = (await r.json()) as {
      x402Version: number;
      accepts: Array<{
        scheme: string;
        network: string;
        amount: string;
        asset: string;
        payTo: string;
        extra: Record<string, unknown>;
      }>;
    };
    expect(body.accepts).toHaveLength(2);
    expect(body.accepts[0]).toMatchObject({
      scheme: "exact",
      network: SOLANA_MAINNET,
      amount: "10000",
      asset: SOLANA_USDC_MINT,
      payTo: ENV.PAY_TO,
      extra: { name: "USD Coin", decimals: 6, version: "2" },
    });
    expect(body.accepts[1]).toMatchObject({
      scheme: "exact",
      network: BASE_MAINNET,
      amount: "10000",
      asset: BASE_USDC_ASSET,
      payTo: DEFAULT_BASE_PAY_TO,
      extra: { name: "USD Coin", version: "2" },
    });

    // Custom X402_BASE_PAY_TO override + SOLANA_FEE_PAYER
    const customBase = "0x1111111111111111111111111111111111111111";
    const feePayer = "CjNFTjvBhbJJd2B5ePPMHRLx1ELZpa8dwQgGL727eKww";
    const rCustom = await handle(
      new Request("https://spp.test/api/cross-market-divergence", { method: "POST" }),
      { ...ENV, X402_BASE_PAY_TO: customBase, SOLANA_FEE_PAYER: feePayer },
    );
    const bCustom = (await rCustom.json()) as { accepts: Array<{ amount: string; payTo: string; extra: Record<string, unknown> }> };
    expect(bCustom.accepts).toHaveLength(2);
    expect(bCustom.accepts[0].extra.feePayer).toBe(feePayer);
    expect(bCustom.accepts[1].amount).toBe("20000");
    expect(bCustom.accepts[1].payTo).toBe(customBase);

    // Optional disable via X402_BASE_PAY_TO=disabled
    const rDisabled = await handle(
      new Request("https://spp.test/api/pretrade-risk", { method: "GET" }),
      { ...ENV, X402_BASE_PAY_TO: "disabled" },
    );
    const bDisabled = (await rDisabled.json()) as { accepts: unknown[] };
    expect(bDisabled.accepts).toHaveLength(1);

    // /.well-known/x402 keeps primary top-level Solana metadata while exposing dual-rail info
    const wk = await handle(new Request("https://spp.test/.well-known/x402"), ENV);
    const wkBody = (await wk.json()) as {
      network: string;
      asset: string;
      payTo: string;
      rails: Array<{ network: string; asset: string; payTo: string }>;
    };
    expect(wkBody.network).toBe(SOLANA_MAINNET);
    expect(wkBody.asset).toBe(SOLANA_USDC_MINT);
    expect(wkBody.rails).toHaveLength(2);
    expect(wkBody.rails[1]).toMatchObject({
      network: BASE_MAINNET,
      asset: BASE_USDC_ASSET,
      payTo: DEFAULT_BASE_PAY_TO,
    });
  });

  it("47. matches Base USDC (eip155:8453 v2 & base v1) paymentPayload to accepts[1] in /verify & /settle across REST and MCP", async () => {
    const verifyBodies: Array<Record<string, unknown>> = [];
    const settleBodies: Array<Record<string, unknown>> = [];
    const upstream = createFixtureFetch();
    const dualFetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const u = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (u.endsWith("/verify")) {
        verifyBodies.push(JSON.parse(String(init?.body)));
        return Response.json({ isValid: true });
      }
      if (u.endsWith("/settle")) {
        settleBodies.push(JSON.parse(String(init?.body)));
        return Response.json({ success: true, transaction: "0xbaseusdcsettlementtxhash0000000000000001" });
      }
      return upstream(input, init);
    }) as unknown as typeof fetch;

    const baseV2Header = btoa(
      JSON.stringify({
        x402Version: 2,
        accepted: {
          scheme: "exact",
          network: BASE_MAINNET,
          amount: "10000",
          asset: BASE_USDC_ASSET,
          payTo: DEFAULT_BASE_PAY_TO.toUpperCase().replace("0X", "0x"),
        },
        payload: {
          signature: "0xabcdef123456",
          authorization: {
            from: "0x2222222222222222222222222222222222222222",
            to: DEFAULT_BASE_PAY_TO,
            value: "10000",
            validAfter: "0",
            validBefore: "9999999999",
            nonce: "0x0000000000000000000000000000000000000000000000000000000000000001",
          },
        },
      }),
    );

    const restRes = await handle(
      new Request("https://spp.test/api/pretrade-risk?symbol=ETH-PERP&side=LONG&leverage=3", {
        method: "GET",
        headers: { "PAYMENT-SIGNATURE": baseV2Header },
      }),
      ENV,
      dualFetch,
    );
    expect(restRes.status).toBe(200);
    expect(JSON.parse(atob(restRes.headers.get("PAYMENT-RESPONSE")!)).transaction).toBe(
      "0xbaseusdcsettlementtxhash0000000000000001",
    );
    expect(verifyBodies).toHaveLength(1);
    expect(settleBodies).toHaveLength(1);
    expect(verifyBodies[0].paymentRequirements).toMatchObject({
      network: BASE_MAINNET,
      asset: BASE_USDC_ASSET,
      payTo: DEFAULT_BASE_PAY_TO,
      amount: "10000",
    });
    expect(settleBodies[0].paymentRequirements).toEqual(verifyBodies[0].paymentRequirements);

    // MCP paid call with x402 v1 Base header
    const baseV1Header = btoa(
      JSON.stringify({
        x402Version: 1,
        scheme: "exact",
        network: "base",
        payload: {
          signature: "0xabcdef9999",
          authorization: {
            from: "0x2222222222222222222222222222222222222222",
            to: DEFAULT_BASE_PAY_TO,
            value: "20000",
          },
        },
      }),
    );
    const mcpRes = await handle(
      postMcp(callTool("cross_market_divergence", { asset: "BTC" }), { "X-PAYMENT": baseV1Header }),
      ENV,
      dualFetch,
    );
    expect(mcpRes.status).toBe(200);
    expect(mcpRes.headers.get("PAYMENT-RESPONSE")).toBeTruthy();
    expect(verifyBodies).toHaveLength(2);
    expect(verifyBodies[1].x402Version).toBe(1);
    expect(verifyBodies[1].paymentRequirements).toMatchObject({
      network: "base",
      maxAmountRequired: "20000",
      asset: BASE_USDC_ASSET,
      payTo: DEFAULT_BASE_PAY_TO,
    });
  });

  it("48. fails closed with HTTP 402 and zero /verify or /settle on unsupported, testnet, conflicting, or tampered paymentPayload rails", async () => {
    const badPayloads: Array<{ label: string; payload: unknown; envOverride?: Env }> = [
      {
        label: "Base Sepolia testnet eip155:84532",
        payload: { x402Version: 2, accepted: { network: "eip155:84532" }, payload: { signature: "0x12" } },
      },
      {
        label: "Polygon eip155:137",
        payload: { x402Version: 2, accepted: { network: "eip155:137" }, payload: { signature: "0x12" } },
      },
      {
        label: "Solana Devnet",
        payload: {
          x402Version: 2,
          accepted: { network: "solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1" },
          payload: { transaction: "AQAB" },
        },
      },
      {
        label: "Conflicting top-level vs accepted network",
        payload: {
          x402Version: 2,
          network: SOLANA_MAINNET,
          accepted: { network: BASE_MAINNET },
          payload: { signature: "0x12" },
        },
      },
      {
        label: "Tampered accepted.payTo on Base rail",
        payload: {
          x402Version: 2,
          accepted: {
            network: BASE_MAINNET,
            payTo: "0x9999999999999999999999999999999999999999",
          },
          payload: { signature: "0x12" },
        },
      },
      {
        label: "Underpaid accepted.amount on Base rail",
        payload: {
          x402Version: 2,
          accepted: { network: BASE_MAINNET, amount: "100" },
          payload: { signature: "0x12" },
        },
      },
      {
        label: "Tampered EIP-3009 authorization.to recipient",
        payload: {
          x402Version: 2,
          accepted: { network: BASE_MAINNET },
          payload: {
            signature: "0x12",
            authorization: { to: "0x9999999999999999999999999999999999999999", value: "10000" },
          },
        },
      },
      {
        label: "Cross-rail Solana tx inside Base network header",
        payload: {
          x402Version: 2,
          accepted: { network: BASE_MAINNET },
          payload: { solanaTxBase64: "AQAB..." },
        },
      },
      {
        label: "EVM payload without network declaration",
        payload: {
          x402Version: 2,
          payload: { signature: "0x1234", authorization: { to: DEFAULT_BASE_PAY_TO, value: "10000" } },
        },
      },
      {
        label: "Base rail disabled via X402_BASE_PAY_TO=disabled",
        payload: { x402Version: 2, accepted: { network: BASE_MAINNET }, payload: { signature: "0x12" } },
        envOverride: { ...ENV, X402_BASE_PAY_TO: "disabled" },
      },
    ];

    for (const c of badPayloads) {
      const spy = facilitatorAndUpstream(true);
      const hdr = btoa(JSON.stringify(c.payload));
      const res = await handle(
        new Request("https://spp.test/api/pretrade-risk?symbol=SOL-PERP", {
          method: "GET",
          headers: { "PAYMENT-SIGNATURE": hdr },
        }),
        c.envOverride ?? ENV,
        spy.f,
      );
      expect(res.status, c.label).toBe(402);
      expect(spy.calls, `${c.label} must not call /verify or /settle`).toHaveLength(0);
      expect(res.headers.get("PAYMENT-RESPONSE"), c.label).toBeNull();
    }
  });

  it("49. exposes Base-first accepts[] on /base/api/* aliases while preserving Solana-first on /api/*", async () => {
    const rBaseFirst = await handle(
      new Request("https://spp.test/base/api/pretrade-risk?symbol=SOL-PERP&side=LONG&leverage=5", {
        method: "GET",
      }),
      ENV,
    );
    expect(rBaseFirst.status).toBe(402);
    const bBaseFirst = (await rBaseFirst.json()) as {
      accepts: Array<{ network: string; asset: string; payTo: string }>;
    };
    expect(bBaseFirst.accepts).toHaveLength(2);
    expect(bBaseFirst.accepts[0]).toMatchObject({
      network: BASE_MAINNET,
      asset: BASE_USDC_ASSET,
      payTo: DEFAULT_BASE_PAY_TO,
    });
    expect(bBaseFirst.accepts[1].network).toBe(SOLANA_MAINNET);

    // Free sample also works on /base/api/pretrade-risk?sample=true
    const rSample = await handle(
      new Request("https://spp.test/base/api/pretrade-risk?symbol=SOL-PERP&side=LONG&leverage=5&sample=true", {
        method: "GET",
      }),
      ENV,
    );
    expect(rSample.status).toBe(200);
  });
});
