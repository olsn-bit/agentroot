// graph-layout.mjs — deterministic four-column topology layout for AgentRoot.
// No force simulation, no randomness: the same report always produces the same
// coordinates so the SVG renderer can diff frames cheaply.

import { allowedDownstreamSly, allowedUpstreamSly, isExternalAgent, isMcpTool } from "../runtime/kernel.js";
import { extractActionCatalog } from "./probe-engine.mjs";

const COLUMNS = [
  { id: "front", index: 0, label: "01 Front Agent", x: 40, width: 230 },
  { id: "specialists", index: 1, label: "02 Specialists", x: 320, width: 230 },
  { id: "actions", index: 2, label: "03 Website Actions", x: 600, width: 250 },
  { id: "peers", index: 3, label: "04 Federated Peers & MCP", x: 900, width: 250 },
];

const TOP = 48;
const ROW_HEIGHT = 88;
const NODE_HEIGHT = 58;
const RIGHT_PADDING = 40;
const BOTTOM_PADDING = 24;
const EFFECT_ORDER = { read: 0, write: 1, irreversible: 2 };
const ACRONYMS = new Map([
  ["mcp", "MCP"],
  ["url", "URL"],
  ["urls", "URLs"],
  ["api", "API"],
  ["id", "ID"],
  ["llm", "LLM"],
  ["kpi", "KPI"],
  ["http", "HTTP"],
  ["https", "HTTPS"],
  ["json", "JSON"],
  ["ui", "UI"],
  ["ai", "AI"],
  ["cors", "CORS"],
  ["sly", "Sly"],
]);

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function toArray(value) {
  return Array.isArray(value) ? value : [];
}

function asString(value) {
  return typeof value === "string" ? value : "";
}

function unique(values) {
  return [...new Set(values.filter(Boolean))];
}

function humanize(value) {
  const text = asString(value)
    .replace(/^website_/i, "")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2");
  const words = text
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((word) => ACRONYMS.get(word.toLowerCase()) || word.charAt(0).toUpperCase() + word.slice(1).toLowerCase());
  return words.join(" ") || "Untitled";
}

function originOf(ref) {
  if (!isObject(ref) && typeof ref !== "string") return "";
  const value = isObject(ref) ? asString(ref.url) : ref;
  if (!value || !/^https?:\/\//i.test(value)) return "";
  try {
    return new URL(value).origin;
  } catch {
    return "";
  }
}

function refUrl(ref) {
  if (typeof ref === "string") return ref;
  if (isObject(ref)) return asString(ref.url);
  return "";
}

function peerLabel(url) {
  try {
    const parsed = new URL(url);
    const segments = parsed.pathname.split("/").filter(Boolean);
    const tail = segments.length ? ` ${humanize(segments[segments.length - 1])}` : "";
    return `${parsed.host}${tail}`;
  } catch {
    return humanize(url);
  }
}

function agentModel(agent, network) {
  return asString(agent?.llm_config?.model_name) || asString(network?.llm_config?.model_name);
}

function nodeBase(column, row, kind, riskTier, label, rawId, subtitle, meta) {
  const geometry = COLUMNS[column];
  return {
    id: "",
    kind,
    riskTier,
    label,
    rawId,
    subtitle,
    column,
    row,
    x: geometry.x,
    y: TOP + row * ROW_HEIGHT,
    width: geometry.width,
    height: NODE_HEIGHT,
    meta,
  };
}

function makeEdge(edges, seen, from, to, kind, riskTier) {
  if (!from || !to) return;
  const id = `${kind}:${from}->${to}`;
  if (seen.has(id)) return;
  seen.add(id);
  edges.push({
    id,
    from,
    to,
    kind,
    riskTier,
    dashed: kind === "peer" || (kind === "action" && riskTier === "write"),
    dotted: kind === "mcp" || (kind === "action" && riskTier === "irreversible"),
  });
}

/**
 * Build the deterministic topology graph from a ProbeReport.
 */
export function buildTopologyGraph(report) {
  const manifest = isObject(report?.artifacts?.manifest) ? report.artifacts.manifest : null;
  const network = isObject(report?.artifacts?.network) ? report.artifacts.network : null;
  const actionEffects = isObject(report?.actionEffects) ? report.actionEffects : {};
  const { defs } = extractActionCatalog(manifest);
  const bridgeDeclared = !!asString(manifest?.actions?.bridge);
  const bridgeOrigins = new Set(
    toArray(manifest?.actions?.callerOrigins ?? manifest?.actions?.caller_origins).map(String),
  );
  const allowedOrigins = new Set(toArray(manifest?.allowed_peers).map(originOf));

  const nodes = [];
  const edges = [];
  const seenEdges = new Set();
  const agentNodeId = new Map();
  const peerByOrigin = new Map();
  const mcpByUrl = new Map();
  const actionByRef = new Map();
  const specs = toArray(network?.tools).filter(isObject);
  const specByName = new Map();
  for (const spec of specs) if (asString(spec.name)) specByName.set(spec.name, spec);

  // Column 0 — front agent.
  const frontName =
    asString(report?.frontMan) ||
    asString(specs.find((spec) => spec.instructions && !spec.class && !spec.toolbox)?.name) ||
    asString(specs[0]?.name);
  let frontId = "";
  if (frontName) {
    const spec = specByName.get(frontName) || {};
    const node = nodeBase(
      0,
      0,
      "front",
      "agent",
      humanize(frontName),
      frontName,
      asString(network?.name) || "Front agent",
      {
        instructions: asString(spec.instructions) || undefined,
        model: agentModel(spec, network) || undefined,
        slyDownstream: allowedDownstreamSly(spec) ?? undefined,
        slyUpstream: allowedUpstreamSly(spec) ?? undefined,
      },
    );
    node.id = `front:${frontName}`;
    frontId = node.id;
    nodes.push(node);
    agentNodeId.set(frontName, node.id);
  }

  // Column 1 — specialists (every local agent other than the front man).
  const specialists = specs
    .filter((spec) => asString(spec.name) && spec.name !== frontName)
    .sort((a, b) => asString(a.name).localeCompare(asString(b.name)));
  specialists.forEach((spec, row) => {
    const name = asString(spec.name);
    const node = nodeBase(
      1,
      row,
      "specialist",
      "agent",
      humanize(name),
      name,
      agentModel(spec, network) || "Specialist",
      {
        instructions: asString(spec.instructions) || undefined,
        model: agentModel(spec, network) || undefined,
        slyDownstream: allowedDownstreamSly(spec) ?? undefined,
        slyUpstream: allowedUpstreamSly(spec) ?? undefined,
      },
    );
    node.id = `specialist:${name}`;
    nodes.push(node);
    agentNodeId.set(name, node.id);
    makeEdge(edges, seenEdges, frontId, node.id, "delegate", "agent");
  });

  // Column 2 — website actions, sorted read -> write -> irreversible.
  const actionNames = Object.keys(actionEffects)
    .map((name) => ({ name, effect: EFFECT_ORDER[actionEffects[name]] === undefined ? "read" : actionEffects[name] }))
    .sort((a, b) => {
      const delta = EFFECT_ORDER[a.effect] - EFFECT_ORDER[b.effect];
      return delta !== 0 ? delta : a.name.localeCompare(b.name);
    });

  actionNames.forEach((action, row) => {
    const def = defs.get(action.name);
    const origins = toArray(def?.callerOrigins ?? bridgeOrigins);
    const effect = action.effect;
    const node = nodeBase(
      2,
      row,
      "action",
      effect,
      humanize(action.name),
      action.name,
      effect,
      {
        effect,
        parameters: def?.parameters ?? undefined,
        bridgeShared: bridgeDeclared && origins.includes("*"),
      },
    );
    node.id = `action:${action.name}`;
    nodes.push(node);
    actionByRef.set(action.name, node.id);
    actionByRef.set(`website_${action.name}`, node.id);
  });

  // Column 3 — federated peers and MCP servers.
  const peerData = new Map();
  for (const ref of toArray(report?.validation?.externals)) {
    const url = refUrl(ref);
    const origin = originOf(ref);
    if (!origin) continue;
    if (!peerData.has(origin)) peerData.set(origin, { origin, url, allowedPeer: false });
  }
  for (const allowed of toArray(manifest?.allowed_peers)) {
    const origin = originOf(allowed);
    if (!origin) continue;
    if (!peerData.has(origin)) peerData.set(origin, { origin, url: asString(allowed), allowedPeer: true });
    else peerData.get(origin).allowedPeer = true;
  }

  const mcpData = new Map();
  for (const ref of toArray(report?.validation?.mcps)) {
    const url = refUrl(ref);
    if (!url) continue;
    if (!mcpData.has(url)) mcpData.set(url, url);
  }

  const peerNodes = [...peerData.values()].sort((a, b) => a.origin.localeCompare(b.origin));
  for (const peer of peerNodes) {
    const node = nodeBase(3, 0, "peer", "peer", peerLabel(peer.url || peer.origin), peer.origin, peer.origin, {
      url: peer.url || peer.origin,
      allowedPeer: peer.allowedPeer,
      corsStatus: "unknown",
    });
    node.id = `peer:${peer.origin}`;
    nodes.push(node);
    peerByOrigin.set(peer.origin, node.id);
  }

  const mcpNodes = [...mcpData.values()].sort((a, b) => a.localeCompare(b));
  mcpNodes.forEach((url) => {
    const node = nodeBase(3, 0, "mcp", "peer", peerLabel(url), url, "MCP server", {
      url,
      allowedPeer: allowedOrigins.has(originOf(url)),
      corsStatus: "unknown",
    });
    node.id = `mcp:${url}`;
    nodes.push(node);
    mcpByUrl.set(url, node.id);
  });

  // Lay out column 3 rows after the peer/mcp nodes are known.
  let peerRow = 0;
  for (const node of nodes) {
    if (node.column !== 3) continue;
    node.row = peerRow;
    node.y = TOP + peerRow * ROW_HEIGHT;
    peerRow += 1;
  }

  // Edges from agent tools: actions, peers and MCP servers.
  for (const spec of specs) {
    const ownerName = asString(spec.name);
    const fromId = agentNodeId.get(ownerName);
    if (!fromId) continue;
    for (const ref of toArray(spec.tools)) {
      const url = refUrl(ref);
      if (typeof ref === "string" && actionByRef.has(ref)) {
        const actionId = actionByRef.get(ref);
        const actionName = actionId.slice("action:".length);
        const effect = actionEffects[actionName] || "read";
        makeEdge(edges, seenEdges, fromId, actionId, "action", effect);
        continue;
      }
      if (isMcpTool(ref)) {
        const mcpId = mcpByUrl.get(url);
        if (mcpId) makeEdge(edges, seenEdges, fromId, mcpId, "mcp", "peer");
        continue;
      }
      if (isExternalAgent(ref)) {
        const origin = originOf(ref);
        const peerId = peerByOrigin.get(origin);
        if (peerId) makeEdge(edges, seenEdges, fromId, peerId, "peer", "peer");
      }
    }
  }

  // Any action without an owning agent still hangs off the front agent.
  for (const action of actionNames) {
    const actionId = actionByRef.get(action.name);
    if (!frontId || !actionId) continue;
    const hasIncoming = edges.some((edge) => edge.to === actionId);
    if (!hasIncoming) {
      makeEdge(edges, seenEdges, frontId, actionId, "action", action.effect);
    }
  }

  const maxRows = [0, 1, 2, 3].reduce((max, column) => {
    const count = nodes.filter((node) => node.column === column).length;
    return Math.max(max, count);
  }, 0);
  const last = COLUMNS[COLUMNS.length - 1];

  return {
    columns: COLUMNS.map(({ id, index, label }) => ({ id, index, label })),
    nodes,
    edges,
    bounds: {
      width: last.x + last.width + RIGHT_PADDING,
      height: Math.max(240, TOP + maxRows * ROW_HEIGHT + BOTTOM_PADDING),
    },
  };
}
