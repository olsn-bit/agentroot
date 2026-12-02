import test from "node:test";
import assert from "node:assert/strict";

import {
  analyzeBundle,
  classifyFetchError,
  normalizeTargetUrl,
  parseOfflineBundle,
  probeBridgeFrame,
  probeTargetSite,
} from "../src/probe-engine.mjs";
import { buildTopologyGraph } from "../src/graph-layout.mjs";
import { computeSiteDiff } from "../src/diff-engine.mjs";
import { generatePatches } from "../src/patch-gen.mjs";

function manifestFixture(overrides = {}) {
  return {
    protocol_name: "nsdeploy",
    brand: { name: "Workbench" },
    networks: [{ name: "workbench_network", hocon: "workbench.network.json" }],
    allowed_peers: ["https://peers.example"],
    peer_policy: { mode: "closed" },
    actions: {
      version: 1,
      bridge: "bridge/action-bridge.html",
      agentTools: ["get_workbench_state", "update_workbench_state", "book_demo"],
      effects: {
        get_workbench_state: "read",
        update_workbench_state: "write",
        book_demo: "read",
      },
    },
    llm_router: {
      base_url: "https://api.otari.ai/api/v1",
      byok_router: "https://api.otari.ai/api/v1",
    },
    demo_mode: false,
    ...overrides,
  };
}

function networkFixture(overrides = {}) {
  return {
    name: "workbench_network",
    llm_config: { model_name: "gpt-4.1" },
    tools: [
      {
        name: "workbench_router",
        instructions: "Route visitor requests to the right specialist.",
        llm_config: { model_name: "gpt-4.1" },
        tools: ["workbench_specialist", "https://peers.example/agents/tours"],
      },
      {
        name: "workbench_specialist",
        instructions: "Answer workbench questions.",
        tools: [],
      },
    ],
    ...overrides,
  };
}

function jsonResponse(body, { status = 200, cors = true, headers = {} } = {}) {
  const responseHeaders = { "content-type": "application/json", ...headers };
  if (cors) responseHeaders["access-control-allow-origin"] = "*";
  return new Response(typeof body === "string" ? body : JSON.stringify(body), {
    status,
    headers: responseHeaders,
  });
}

function makeFetch(routes) {
  return async (input) => {
    const path = new URL(input).pathname;
    const route = routes[path] ?? routes["*"];
    if (!route) return jsonResponse({ error: "not found" }, { status: 404 });
    if (route.error) throw route.error;
    if (route.body !== undefined) {
      return jsonResponse(route.body, {
        status: route.status ?? 200,
        cors: route.cors !== false,
        headers: route.headers,
      });
    }
    return jsonResponse({ error: "not found" }, { status: route.status ?? 404, cors: route.cors !== false });
  };
}

function cleanRoutes() {
  return {
    "/agent-manifest.json": { body: manifestFixture() },
    "/workbench.network.json": { body: networkFixture() },
    "*": { status: 404 },
  };
}

function reportFrom({ manifest = manifestFixture(), network = networkFixture(), extra = {} } = {}) {
  const manifestUrl = extra.manifestUrl || "https://site.example/agent-manifest.json";
  const networkUrl = extra.networkUrl || "https://site.example/workbench.network.json";
  return analyzeBundle({
    origin: extra.origin || "https://site.example",
    manifestUrl,
    manifest,
    networkUrl,
    network,
    bridgeProbe: extra.bridgeProbe || { status: "reachable", latencyMs: 12, reason: "Bridge frame loaded" },
    fetchLog: [
      {
        kind: "manifest",
        url: manifestUrl,
        ok: true,
        status: 200,
        headers: { "access-control-allow-origin": "*" },
      },
      { kind: "network", url: networkUrl, ok: true, status: 200 },
    ],
    ...extra,
  });
}

test("normalizeTargetUrl accepts https and loopback http, rejects remote http", () => {
  assert.deepEqual(normalizeTargetUrl("https://example.com/app/"), {
    ok: true,
    url: "https://example.com/app",
    origin: "https://example.com",
    basePath: "/app",
  });
  const local = normalizeTargetUrl("localhost:8080");
  assert.equal(local.ok, true);
  assert.equal(local.origin, "http://localhost:8080");
  assert.equal(local.basePath, "");

  const loopback = normalizeTargetUrl("http://127.0.0.1:3000/agent-manifest.json");
  assert.equal(loopback.ok, true);
  assert.equal(loopback.url, "http://127.0.0.1:3000");

  const insecure = normalizeTargetUrl("http://example.com");
  assert.equal(insecure.ok, false);
  assert.match(insecure.reason, /localhost/);

  assert.equal(normalizeTargetUrl("").ok, false);
});

test("classifyFetchError separates CORS/network, aborts and unknown errors", () => {
  assert.equal(classifyFetchError(new TypeError("Failed to fetch")), "CORS_OR_NETWORK");
  assert.equal(classifyFetchError(Object.assign(new Error("stopped"), { name: "AbortError" })), "ABORTED");
  assert.equal(classifyFetchError(new Error("weird")), "UNKNOWN");
});

test("probeBridgeFrame is skipped outside a browser", async () => {
  const probe = await probeBridgeFrame("https://site.example/bridge/action-bridge.html");
  assert.deepEqual(probe, {
    status: "skipped",
    latencyMs: null,
    reason: "Non-browser environment",
  });
});

test("probeTargetSite: clean site has no failed checks and never counts skips as passes", async () => {
  const report = await probeTargetSite("https://site.example", {
    fetchImpl: makeFetch(cleanRoutes()),
    includeBridgeProbe: false,
  });

  assert.equal(report.origin, "https://site.example");
  assert.equal(report.networkName, "workbench_network");
  assert.equal(report.checks.total, 10);
  assert.equal(report.checks.passed + report.checks.failed + report.checks.skipped, 10);
  assert.equal(report.checks.failed, 0);
  assert.equal(report.checks.skipped, 1, "bridge framing is skipped in Node");
  assert.equal(report.checks.passed, 9);
  assert.equal(report.kpis.conformance.validateErrors, 0);
  assert.equal(report.kpis.conformance.corsHeaderOk, true);
  assert.equal(report.kpis.riskSurface.totalActions, 3);
  assert.equal(report.kpis.riskSurface.read, 2);
  assert.equal(report.kpis.riskSurface.write, 1);
  assert.equal(report.kpis.peerPolicy.mode, "closed");
  assert.equal(report.kpis.peerPolicy.matchedPeersCount, 1);
  assert.equal(report.kpis.peerPolicy.danglingPeersCount, 0);
  assert.equal(report.findings.length, 0);

  const bridgeCheck = report.checks.items.find((item) => item.id === "bridge");
  assert.equal(bridgeCheck.status, "skip");
  assert.equal(report.checks.items.filter((item) => item.status === "pass").length, report.checks.passed);
});

test("analyzeBundle trusts a readable cross-origin manifest when browser headers are hidden", () => {
  const report = reportFrom({
    extra: {
      fetchLog: [
        {
          kind: "manifest",
          url: "https://site.example/agent-manifest.json",
          ok: true,
          status: 200,
          crossOrigin: true,
        },
        { kind: "network", url: "https://site.example/workbench.network.json", ok: true, status: 200 },
      ],
    },
  });
  const corsCheck = report.checks.items.find((item) => item.id === "manifest-cors");
  assert.equal(corsCheck.status, "pass");
  assert.equal(report.kpis.conformance.corsHeaderOk, true);
});

test("extension-host probes report missing CORS headers instead of assuming pass", () => {
  const report = reportFrom({
    extra: {
      fetchLog: [
        {
          kind: "manifest",
          url: "https://site.example/agent-manifest.json",
          ok: true,
          status: 200,
          extensionContext: true,
          headers: { "content-type": "application/json" },
        },
        { kind: "network", url: "https://site.example/workbench.network.json", ok: true, status: 200 },
      ],
    },
  });
  const corsCheck = report.checks.items.find((item) => item.id === "manifest-cors");
  assert.equal(corsCheck.status, "fail");
  assert.ok(report.findings.some((finding) => finding.code === "MANIFEST_CORS_BLOCKED"));
  assert.ok(report.findings.some((finding) => finding.title === "Manifest blocks web agents"));
});

test("probeTargetSite: CORS TypeError is distinct from a 404 manifest", async () => {
  const blocked = await probeTargetSite("https://blocked.example", {
    fetchImpl: makeFetch({
      "/agent-manifest.json": { error: new TypeError("Failed to fetch") },
    }),
  });
  assert.ok(blocked.findings.some((finding) => finding.code === "MANIFEST_CORS_BLOCKED"));
  assert.ok(!blocked.findings.some((finding) => finding.code === "MANIFEST_NOT_FOUND"));
  assert.equal(blocked.fetchLog[0].corsBlocked, true);
  assert.equal(blocked.kpis.conformance.corsHeaderOk, false);

  const missing = await probeTargetSite("https://missing.example", {
    fetchImpl: makeFetch({
      "/agent-manifest.json": { status: 404 },
    }),
  });
  assert.ok(missing.findings.some((finding) => finding.code === "MANIFEST_NOT_FOUND"));
  assert.ok(!missing.findings.some((finding) => finding.code === "MANIFEST_CORS_BLOCKED"));
  assert.equal(missing.fetchLog[0].corsBlocked, undefined);

  for (const report of [blocked, missing]) {
    assert.equal(report.checks.total, 10);
    assert.equal(report.checks.passed + report.checks.failed + report.checks.skipped, 10);
    assert.equal(report.checks.failed > 0, true);
  }
});

test("probeTargetSite flags the Otari /v1 bug, open peers, drift and demo mode", async () => {
  const manifest = manifestFixture({
    allowed_peers: ["https://unused.example"],
    peer_policy: { mode: "open" },
    llm_router: { base_url: "https://api.otari.ai/v1" },
    demo_mode: true,
    actions: {
      version: 1,
      bridge: "bridge/action-bridge.html",
      agentTools: ["get_workbench_state", "update_workbench_state"],
      effects: { get_workbench_state: "read", update_workbench_state: "write" },
      callerOrigins: ["*"],
    },
  });
  const network = networkFixture({
    tools: [
      {
        name: "workbench_router",
        instructions: "Route requests.",
        tools: ["https://actual-peer.example/agents/tours"],
      },
    ],
  });

  const report = await probeTargetSite("https://risky.example", {
    fetchImpl: makeFetch({
      "/agent-manifest.json": { body: manifest },
      "/workbench.network.json": { body: network },
      "*": { status: 404 },
    }),
    includeBridgeProbe: false,
  });

  const codes = report.findings.map((finding) => finding.code);
  assert.ok(codes.includes("LLM_ROUTER_V1_PATH"));
  assert.ok(codes.includes("PEER_POLICY_OPEN"));
  assert.ok(codes.includes("ALLOWED_PEERS_DRIFT"));
  assert.ok(codes.includes("DEMO_MODE_ENABLED"));
  assert.ok(codes.includes("BRIDGE_WILDCARD_WRITE"));

  const drift = report.findings.find((finding) => finding.code === "ALLOWED_PEERS_DRIFT");
  assert.match(drift.detail, /actual-peer\.example/);
  assert.match(drift.detail, /unused\.example/);

  assert.equal(report.kpis.peerPolicy.mode, "open");
  assert.equal(report.kpis.peerPolicy.matchedPeersCount, 0);
  assert.equal(report.kpis.peerPolicy.danglingPeersCount, 1);
  assert.equal(report.kpis.riskSurface.publicBridgeReads, 1);
  assert.equal(report.kpis.riskSurface.wildcardBridgeWrites, 1);

  const peerCheck = report.checks.items.find((item) => item.id === "peer-policy");
  assert.equal(peerCheck.status, "fail");
  const routerCheck = report.checks.items.find((item) => item.id === "router-hygiene");
  assert.equal(routerCheck.status, "fail");
});

test("probeTargetSite reports a manifest found only at a subpath", async () => {
  const report = await probeTargetSite("https://site.example/app", {
    fetchImpl: makeFetch({
      "/app/agent-manifest.json": { body: manifestFixture() },
      "/app/workbench.network.json": { body: networkFixture() },
      "*": { status: 404 },
    }),
    includeBridgeProbe: false,
  });

  const finding = report.findings.find((item) => item.code === "MANIFEST_SUBPATH_ONLY");
  assert.ok(finding);
  assert.equal(finding.severity, "warn");
  assert.match(finding.detail, /\/app\/agent-manifest\.json/);
  const rootCheck = report.checks.items.find((item) => item.id === "manifest-root");
  assert.equal(rootCheck.status, "fail");
});

test("parseOfflineBundle handles valid JSON and invalid JSON", () => {
  const valid = parseOfflineBundle(
    JSON.stringify(manifestFixture()),
    JSON.stringify(networkFixture()),
  );
  assert.equal(valid.networkName, "workbench_network");
  assert.equal(valid.artifacts.manifest.protocol_name, "nsdeploy");
  assert.ok(!valid.findings.some((finding) => finding.code === "MANIFEST_INVALID_JSON"));
  assert.equal(valid.checks.items.find((item) => item.id === "network-validate").status, "pass");
  assert.equal(valid.checks.items.find((item) => item.id === "manifest-cors").status, "skip");

  const invalidManifest = parseOfflineBundle("{ not json");
  assert.ok(invalidManifest.findings.some((finding) => finding.code === "MANIFEST_INVALID_JSON"));
  assert.equal(invalidManifest.artifacts.manifest, null);
  assert.equal(invalidManifest.checks.items.find((item) => item.id === "manifest-json").status, "fail");

  const invalidNetwork = parseOfflineBundle(JSON.stringify(manifestFixture()), "{ nope");
  assert.ok(invalidNetwork.findings.some((finding) => finding.code === "NETWORK_INVALID"));
  assert.equal(invalidNetwork.artifacts.network, null);
});

test("buildTopologyGraph places four columns deterministically and sorts risk tiers", () => {
  const network = networkFixture({
    tools: [
      {
        name: "workbench_router",
        instructions: "Route requests.",
        llm_config: { model_name: "gpt-4.1" },
        tools: [
          "workbench_specialist",
          "website_get_workbench_state",
          "website_update_workbench_state",
          "website_book_demo",
          "https://peers.example/agents/tours",
          "https://mcp.example.com/mcp",
        ],
      },
      { name: "workbench_specialist", instructions: "Specialist.", tools: [] },
    ],
  });
  const report = reportFrom({
    manifest: manifestFixture({
      actions: {
        version: 1,
        bridge: "bridge/action-bridge.html",
        agentTools: ["get_workbench_state", "update_workbench_state", "book_demo"],
        effects: {
          get_workbench_state: "read",
          update_workbench_state: "write",
          book_demo: "irreversible",
        },
      },
    }),
    network,
  });

  const graph = buildTopologyGraph(report);
  assert.deepEqual(
    graph.columns.map((column) => column.id),
    ["front", "specialists", "actions", "peers"],
  );
  assert.deepEqual(
    graph.columns.map((column) => column.index),
    [0, 1, 2, 3],
  );

  const front = graph.nodes.find((node) => node.column === 0);
  assert.equal(front.kind, "front");
  assert.equal(front.rawId, "workbench_router");
  assert.equal(front.riskTier, "agent");

  const specialist = graph.nodes.find((node) => node.column === 1);
  assert.equal(specialist.rawId, "workbench_specialist");

  const actions = graph.nodes.filter((node) => node.column === 2);
  assert.deepEqual(actions.map((node) => node.riskTier), ["read", "write", "irreversible"]);
  assert.deepEqual(actions.map((node) => node.row), [0, 1, 2]);
  const stateAction = actions.find((node) => node.rawId === "get_workbench_state");
  assert.equal(stateAction.label, "Get Workbench State");
  assert.equal(stateAction.rawId, "get_workbench_state");

  assert.ok(graph.nodes.some((node) => node.kind === "peer" && node.column === 3));
  assert.ok(graph.nodes.some((node) => node.kind === "mcp" && node.column === 3));

  const kinds = new Set(graph.edges.map((edge) => edge.kind));
  for (const kind of ["delegate", "action", "peer", "mcp"]) assert.ok(kinds.has(kind), `missing ${kind} edge`);

  const ids = new Set(graph.nodes.map((node) => node.id));
  for (const node of graph.nodes) {
    assert.ok(Number.isInteger(node.column) && node.column >= 0 && node.column <= 3);
    assert.ok(Number.isInteger(node.row) && node.row >= 0);
    for (const key of ["x", "y", "width", "height"]) {
      assert.ok(Number.isFinite(node[key]), `${node.id}.${key} must be finite`);
    }
  }
  for (const edge of graph.edges) {
    assert.ok(ids.has(edge.from), `edge from ${edge.from}`);
    assert.ok(ids.has(edge.to), `edge to ${edge.to}`);
    assert.equal(typeof edge.dashed, "boolean");
    assert.equal(typeof edge.dotted, "boolean");
  }
  assert.ok(Number.isFinite(graph.bounds.width) && graph.bounds.width > 0);
  assert.ok(Number.isFinite(graph.bounds.height) && graph.bounds.height >= 240);

  assert.deepEqual(buildTopologyGraph(report), graph, "layout must be deterministic");
});

test("computeSiteDiff catches risk escalation, peer drift and resolved findings", () => {
  const leftManifest = manifestFixture();
  const leftNetwork = networkFixture();
  const left = reportFrom({
    manifest: leftManifest,
    network: leftNetwork,
    extra: {
      bridgeProbe: { status: "frame_blocked", latencyMs: 3500, reason: "Timed out" },
    },
  });

  const rightManifest = manifestFixture({
    allowed_peers: ["https://new-peer.example"],
    peer_policy: { mode: "open" },
    llm_router: { base_url: "https://api.otari.ai/v1" },
    demo_mode: true,
    actions: {
      version: 1,
      bridge: "bridge/action-bridge.html",
      agentTools: ["get_workbench_state", "update_workbench_state", "book_demo"],
      effects: {
        get_workbench_state: "read",
        update_workbench_state: "irreversible",
        book_demo: "irreversible",
      },
    },
  });
  const rightNetwork = networkFixture({
    tools: [
      {
        name: "workbench_router",
        instructions: "Route requests.",
        llm_config: { model_name: "gpt-5" },
        tools: ["workbench_specialist", "https://new-peer.example/agents/tours"],
      },
      { name: "workbench_specialist", instructions: "Answer.", tools: [] },
    ],
  });
  const right = reportFrom({
    manifest: rightManifest,
    network: rightNetwork,
    extra: {
      origin: "https://right.example",
      bridgeProbe: { status: "reachable", latencyMs: 9, reason: "Loaded" },
    },
  });

  const diff = computeSiteDiff(left, right);
  assert.equal(diff.mode, "sites");
  assert.equal(diff.leftLabel, "https://site.example");
  assert.equal(diff.rightLabel, "https://right.example");

  const update = diff.sections.actions.find((action) => action.name === "update_workbench_state");
  assert.equal(update.status, "changed");
  assert.equal(update.escalated, true);
  assert.ok(diff.summary.riskEscalations >= 1);

  const oldPeer = diff.sections.peers.find((peer) => peer.origin === "https://peers.example");
  const newPeer = diff.sections.peers.find((peer) => peer.origin === "https://new-peer.example");
  assert.equal(oldPeer.status, "removed");
  assert.equal(oldPeer.inLeftAllowed, true);
  assert.equal(newPeer.status, "added");
  assert.equal(newPeer.inRightAllowed, true);
  assert.ok(diff.summary.peerChanges >= 2);

  const modelAgent = diff.sections.agents.find((agent) => agent.name === "workbench_router");
  assert.equal(modelAgent.status, "changed");
  assert.equal(modelAgent.modelChanged, true);

  assert.ok(diff.sections.findings.resolved.some((finding) => finding.code === "BRIDGE_FRAME_BLOCKED"));
  assert.ok(diff.sections.findings.introduced.some((finding) => finding.code === "DEMO_MODE_ENABLED"));
  assert.ok(diff.sections.findings.introduced.some((finding) => finding.code === "PEER_POLICY_OPEN"));

  const router = diff.sections.manifest.find((row) => row.path === "llm_router.base_url");
  assert.equal(router.status, "changed");
  assert.equal(router.severity, "error");
});

test("generatePatches emits valid _headers, vercel.json, manifest fixes and HOCON guidance", () => {
  const report = reportFrom({
    manifest: manifestFixture({
      peer_policy: { mode: "open" },
      allowed_peers: ["https://unused.example"],
      llm_router: { base_url: "https://api.otari.ai/v1" },
      demo_mode: true,
      actions: {
        version: 1,
        bridge: "bridge/action-bridge.html",
        agentTools: [
          { name: "book_demo", effect: "irreversible", callerOrigins: ["*"] },
          { name: "get_workbench_state", effect: "read", callerOrigins: ["*"] },
        ],
        effects: { book_demo: "irreversible", get_workbench_state: "read" },
      },
    }),
    network: networkFixture({
      tools: [
        {
          name: "workbench_router",
          instructions: "Route requests.",
          tools: ["https://actual-peer.example/agents/tours"],
        },
      ],
    }),
  });

  const cloudflare = generatePatches({
    report,
    findingCodes: ["MANIFEST_CORS_BLOCKED", "BRIDGE_FRAME_BLOCKED"],
    host: "cloudflare-pages",
  });
  const corsHeaders = cloudflare.find(
    (patch) => patch.code === "MANIFEST_CORS_BLOCKED" && patch.artifact === "_headers",
  );
  assert.ok(corsHeaders);
  assert.equal(corsHeaders.validated, true);
  assert.match(corsHeaders.content, /\/agent-manifest\.json/);
  assert.match(corsHeaders.content, /Access-Control-Allow-Origin: \*/);

  const bridgeHeaders = cloudflare.find(
    (patch) => patch.code === "BRIDGE_FRAME_BLOCKED" && patch.artifact === "_headers",
  );
  assert.ok(bridgeHeaders);
  assert.equal(bridgeHeaders.validated, true);
  assert.match(bridgeHeaders.content, /\/bridge\/action-bridge\.html/);
  assert.match(bridgeHeaders.content, /^\s*! X-Frame-Options$/m);

  const vercel = generatePatches({
    report,
    findingCodes: ["MANIFEST_CORS_BLOCKED", "BRIDGE_FRAME_BLOCKED"],
    host: "vercel",
  });
  const vercelCors = vercel.find(
    (patch) => patch.code === "MANIFEST_CORS_BLOCKED" && patch.artifact === "vercel.json",
  );
  assert.ok(vercelCors);
  assert.equal(vercelCors.validated, true);
  const parsedVercel = JSON.parse(vercelCors.content);
  assert.ok(Array.isArray(parsedVercel.headers));
  assert.ok(parsedVercel.headers.some((entry) => entry.source === "/agent-manifest.json"));

  const fixes = generatePatches({
    report,
    findingCodes: [
      "PEER_POLICY_OPEN",
      "ALLOWED_PEERS_DRIFT",
      "LLM_ROUTER_V1_PATH",
      "DEMO_MODE_ENABLED",
      "BRIDGE_MISSING",
      "BRIDGE_WILDCARD_WRITE",
    ],
    targetOrigin: "https://agentroot.example",
  });
  const peerPatch = fixes.find((patch) => patch.code === "PEER_POLICY_OPEN");
  assert.ok(peerPatch);
  assert.equal(peerPatch.artifact, "agent-manifest.json");
  assert.equal(peerPatch.validated, true);
  const peerManifest = JSON.parse(peerPatch.content);
  assert.equal(peerManifest.peer_policy.mode, "closed");
  assert.ok(peerManifest.allowed_peers.includes("https://actual-peer.example"));

  const routerPatch = fixes.find((patch) => patch.code === "LLM_ROUTER_V1_PATH");
  assert.ok(routerPatch);
  assert.match(JSON.parse(routerPatch.content).llm_router.base_url, /\/api\/v1$/);

  const demoPatch = fixes.find((patch) => patch.code === "DEMO_MODE_ENABLED");
  assert.equal(JSON.parse(demoPatch.content).demo_mode, false);

  const bridgePatch = fixes.find((patch) => patch.code === "BRIDGE_MISSING");
  assert.equal(JSON.parse(bridgePatch.content).actions.bridge, "/bridge/action-bridge.html");

  const wildcardPatch = fixes.find((patch) => patch.code === "BRIDGE_WILDCARD_WRITE");
  assert.ok(wildcardPatch.validated);
  const wildcardManifest = JSON.parse(wildcardPatch.content);
  const bookAction = wildcardManifest.actions.agentTools.find((action) => action.name === "book_demo");
  assert.deepEqual(bookAction.callerOrigins, ["https://agentroot.example"]);
  const readAction = wildcardManifest.actions.agentTools.find((action) => action.name === "get_workbench_state");
  assert.deepEqual(readAction.callerOrigins, ["*"], "read actions may stay public");

  const guidance = generatePatches({
    report,
    findingCodes: ["VALIDATE_NETWORK_ERROR", "NETWORK_INVALID"],
    targetOrigin: "https://agentroot.example",
  });
  assert.equal(guidance.length, 2);
  for (const patch of guidance) {
    assert.equal(patch.artifact, "hocon");
    assert.match(patch.filename, /\.hocon$/);
    assert.match(patch.content, /# AgentRoot patch guidance/);
    assert.equal(patch.validated, false);
  }

  const alias = generatePatches({ findingCodes: ["CORS_MISSING"], host: "cloudflare-pages" });
  assert.ok(alias.length > 0);
  assert.ok(alias.every((patch) => patch.code === "CORS_MISSING"));
});

test("generatePatches ignores unknown codes instead of emitting placeholders", () => {
  const patches = generatePatches({ findingCodes: ["SOMETHING_NEW"], report: null });
  assert.deepEqual(patches, []);
});
