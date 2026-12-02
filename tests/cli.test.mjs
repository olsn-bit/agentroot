// Stage 3 checks: the standalone CLI exits with the documented codes and the
// SVG renderer emits well-formed, fully escaped four-column markup.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { analyzeBundle } from "../src/probe-engine.mjs";
import { buildTopologyGraph } from "../src/graph-layout.mjs";
import { renderTopologySvg } from "../packages/agentroot-probe.mjs";

const CLI = fileURLToPath(new URL("../packages/agentroot-probe.mjs", import.meta.url));

function runCli(args) {
  return spawnSync(process.execPath, [CLI, ...args], {
    encoding: "utf8",
    timeout: 60_000,
    env: { ...process.env, NO_COLOR: "1" },
  });
}

test("--help prints usage and exits 0", () => {
  const result = runCli(["--help"]);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /AgentRoot probe/);
  assert.match(result.stdout, /Usage:/);
  assert.match(result.stdout, /--svg \[file\.svg\]/);
  assert.match(result.stdout, /Exit codes:/);
});

test("missing target exits 2 with usage on stderr", () => {
  const result = runCli([]);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /target URL is required/);
  assert.match(result.stderr, /Usage:/);
});

test("invalid target URL exits 2", () => {
  const result = runCli(["ftp://example.com"]);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /invalid target URL/);
});

test("--diff without a second URL exits 2", () => {
  const result = runCli(["https://example.com", "--diff"]);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /--diff requires a second URL/);
});

test("SVG renderer emits valid four-column XML with escaped labels", () => {
  const manifest = {
    protocol_name: "nsdeploy",
    networks: [{ name: "fixture_network", hocon: "fixture.network.json" }],
    allowed_peers: ["https://peer.example"],
    peer_policy: { mode: "closed" },
    actions: {
      version: 1,
      bridge: "bridge/action-bridge.html",
      agentTools: ["get_state", "update_state", "pay_now"],
      effects: {
        get_state: "read",
        update_state: "write",
        pay_now: "irreversible",
      },
    },
  };
  const network = {
    name: "A & B <c>",
    tools: [
      {
        name: "front_agent",
        instructions: "Route requests.",
        tools: [
          "specialist_agent",
          "get_state",
          "update_state",
          "pay_now",
          "https://peer.example/agent",
        ],
      },
      { name: "specialist_agent", instructions: "Answer questions.", tools: [] },
    ],
  };

  const report = analyzeBundle({
    origin: "https://fixture.example",
    manifestUrl: "https://fixture.example/agent-manifest.json",
    manifest,
    networkUrl: "https://fixture.example/fixture.network.json",
    network,
    bridgeProbe: { status: "reachable", latencyMs: 8, reason: "Bridge frame loaded" },
    fetchLog: [
      {
        kind: "manifest",
        url: "https://fixture.example/agent-manifest.json",
        ok: true,
        status: 200,
        headers: { "access-control-allow-origin": "*" },
      },
      {
        kind: "network",
        url: "https://fixture.example/fixture.network.json",
        ok: true,
        status: 200,
      },
    ],
  });

  const graph = buildTopologyGraph(report);
  assert.equal(graph.columns.length, 4);
  for (const column of graph.columns) {
    assert.ok(
      graph.nodes.some((node) => node.column === column.index),
      `column ${column.id} has no nodes`,
    );
  }

  const svg = renderTopologySvg(graph);

  assert.match(svg, /^<\?xml version="1\.0" encoding="UTF-8"\?>\n<svg\b/);
  assert.match(svg, /xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
  assert.match(svg, /viewBox="0 0 \d+ \d+"/);
  assert.match(svg, /width="\d+" height="\d+"/);
  assert.match(svg, /<\/svg>\n$/);

  for (const label of [
    "01 Front Agent",
    "02 Specialists",
    "03 Website Actions",
    "04 Federated Peers &amp; MCP",
  ]) {
    assert.ok(svg.includes(label), `missing column label: ${label}`);
  }

  assert.ok(svg.includes("A &amp; B &lt;c&gt;"), "network subtitle was not escaped");
  assert.ok(svg.includes("Front Agent"));
  assert.ok(svg.includes("Specialist Agent"));
  assert.ok(svg.includes("Pay Now"));

  assert.doesNotMatch(
    svg,
    /&(?!amp;|lt;|gt;|quot;|apos;|#\d+;|#x[0-9a-fA-F]+;)/,
    "SVG contains an unescaped ampersand",
  );
  assert.equal((svg.match(/<g(?:\s|>)/g) || []).length, (svg.match(/<\/g>/g) || []).length);

  assert.throws(() => renderTopologySvg(null), /buildTopologyGraph/);
});
