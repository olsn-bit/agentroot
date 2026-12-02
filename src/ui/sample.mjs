// sample.mjs — two deterministic demo reports so the workbench has something
// real to show without network access. The second report intentionally carries
// regressions so the Compare and Fixes views are demonstrable.

import { analyzeBundle } from "../probe-engine.mjs";

const ORIGIN = "https://demo.agentroot.dev";

function baseManifest() {
  return {
    protocol_name: "nsdeploy",
    brand: { name: "Aurora Travel" },
    networks: [{ name: "aurora_network", hocon: "aurora.network.json" }],
    allowed_peers: ["https://guides.example"],
    peer_policy: { mode: "closed" },
    actions: {
      version: 1,
      bridge: "/bridge/action-bridge.html",
      agentTools: [
        { name: "list_trips", effect: "read", description: "List published itineraries" },
        { name: "get_trip", effect: "read", description: "Read one itinerary" },
        {
          name: "save_trip_note",
          effect: "write",
          description: "Save a planning note",
          callerOrigins: ["https://studio.example"],
        },
      ],
    },
    llm_router: { base_url: "https://api.otari.ai/api/v1" },
    demo_mode: false,
  };
}

function baseNetwork() {
  return {
    name: "aurora_network",
    llm_config: { model_name: "gpt-4.1" },
    tools: [
      {
        name: "aurora_concierge",
        instructions: "Route visitor requests to the right travel specialist.",
        llm_config: { model_name: "gpt-4.1" },
        tools: [
          "aurora_guide",
          "aurora_planner",
          "https://guides.example/agents/local-guide",
          "https://mcp.example.com/mcp",
        ],
      },
      {
        name: "aurora_guide",
        instructions: "Answer itinerary and accessibility questions.",
        tools: [],
      },
      {
        name: "aurora_planner",
        instructions: "Draft day-by-day plans from published trips.",
        tools: [],
      },
    ],
  };
}

function currentManifest() {
  const manifest = baseManifest();
  manifest.allowed_peers = ["https://guides.example", "https://stale.example"];
  manifest.peer_policy = { mode: "open" };
  manifest.llm_router = { base_url: "https://api.otari.ai/v1" };
  manifest.demo_mode = true;
  manifest.actions.agentTools = [
    { name: "list_trips", effect: "read", description: "List published itineraries" },
    { name: "get_trip", effect: "read", description: "Read one itinerary" },
    {
      name: "save_trip_note",
      effect: "irreversible",
      description: "Save a note and notify the host",
      callerOrigins: ["https://studio.example"],
    },
    {
      name: "cancel_booking",
      effect: "irreversible",
      description: "Cancel a booked trip and issue a refund",
      callerOrigins: ["*"],
    },
  ];
  return manifest;
}

function currentNetwork() {
  const network = baseNetwork();
  network.tools[0].tools = [
    "aurora_guide",
    "aurora_ops",
    "https://guides.example/agents/local-guide",
    "https://new-partner.example/agents/ops",
    "https://mcp.example.com/mcp",
  ];
  network.tools.push({
    name: "aurora_ops",
    instructions: "Handle cancellations and refund questions.",
    tools: [],
  });
  return network;
}

function build({ manifest, network, bridgeProbe, timestamp }) {
  const report = analyzeBundle({
    origin: ORIGIN,
    manifestUrl: `${ORIGIN}/agent-manifest.json`,
    manifest,
    networkUrl: `${ORIGIN}/aurora.network.json`,
    network,
    bridgeProbe,
    fetchLog: [
      {
        kind: "manifest",
        url: `${ORIGIN}/agent-manifest.json`,
        method: "GET",
        ok: true,
        status: 200,
        headers: { "access-control-allow-origin": "*", "content-type": "application/json" },
      },
      {
        kind: "network",
        url: `${ORIGIN}/aurora.network.json`,
        method: "GET",
        ok: true,
        status: 200,
        headers: { "content-type": "application/json" },
      },
    ],
  });
  report.timestamp = timestamp;
  return report;
}

export function demoReports() {
  const now = Date.now();
  const baseline = build({
    manifest: baseManifest(),
    network: baseNetwork(),
    bridgeProbe: { status: "reachable", latencyMs: 9, reason: "Bridge frame loaded" },
    timestamp: new Date(now - 2 * 60 * 60 * 1000).toISOString(),
  });
  const current = build({
    manifest: currentManifest(),
    network: currentNetwork(),
    bridgeProbe: { status: "reachable", latencyMs: 6, reason: "Bridge frame loaded" },
    timestamp: new Date(now - 5 * 60 * 1000).toISOString(),
  });
  return [current, baseline];
}
