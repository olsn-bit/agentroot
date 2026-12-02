#!/usr/bin/env node
// agentroot-probe.mjs — standalone AgentRoot conformance CLI.
//
// Zero dependencies: it imports the same isomorphic engines the static
// workbench uses, so a CI job and the browser cannot drift apart.

import { writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { normalizeTargetUrl, probeTargetSite } from "../src/probe-engine.mjs";
import { buildTopologyGraph } from "../src/graph-layout.mjs";
import { computeSiteDiff } from "../src/diff-engine.mjs";
import { generatePatches } from "../src/patch-gen.mjs";

const COLUMN_FALLBACK = {
  front: { x: 40, width: 230 },
  specialists: { x: 320, width: 230 },
  actions: { x: 600, width: 250 },
  peers: { x: 900, width: 250 },
};

const TONES = {
  agent: { stroke: "#0072B2", fill: "#EAF4FB", ink: "#005A8F" },
  read: { stroke: "#0072B2", fill: "#EAF4FB", ink: "#005A8F" },
  write: { stroke: "#B26A00", fill: "#FDF3E1", ink: "#8A5200" },
  irreversible: { stroke: "#B23A1F", fill: "#FBEAE5", ink: "#8A2C16" },
  peer: { stroke: "#007A5A", fill: "#E6F5F0", ink: "#00634A" },
  mcp: { stroke: "#6A4C93", fill: "#F2EDF9", ink: "#523A73" },
  neutral: { stroke: "#64748B", fill: "#F1F5F9", ink: "#334155" },
};

const SVG_FONT = "Inter, 'Segoe UI', system-ui, -apple-system, sans-serif";

function escapeXml(value) {
  return String(value ?? "")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "")
    .replace(/[&<>"']/g, (character) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&apos;",
    })[character]);
}

function truncate(value, maxChars) {
  const text = String(value ?? "").trim();
  if (text.length <= maxChars) return text;
  return `${text.slice(0, Math.max(1, maxChars - 1)).trimEnd()}…`;
}

function nodeTone(node) {
  if (node.kind === "action") return node.riskTier || "read";
  if (node.kind === "peer") return "peer";
  if (node.kind === "mcp") return "mcp";
  return "agent";
}

function nodeBadge(node) {
  if (node.kind === "front") return "FRONT";
  if (node.kind === "specialist") return "AGENT";
  if (node.kind === "peer") return "PEER";
  if (node.kind === "mcp") return "MCP";
  if (node.riskTier === "irreversible") return "IRREV";
  if (node.riskTier === "write") return "WRITE";
  return "READ";
}

function nodeSubtitle(node) {
  if (node.kind === "action") {
    return node.meta?.bridgeShared ? "Shared with any origin" : "Restricted to trusted callers";
  }
  if (node.kind === "peer") return node.rawId;
  return node.subtitle;
}

function edgeTone(edge) {
  if (edge.kind === "action") return edge.riskTier || "read";
  if (edge.kind === "peer") return "peer";
  if (edge.kind === "mcp") return "mcp";
  return "neutral";
}

function dashArray(edge) {
  if (edge.dotted) return "1.5 4";
  if (edge.dashed) return "5 4";
  return "";
}

/**
 * Render a deterministic, standalone four-column SVG from a topology graph.
 * Colors come from the Okabe-Ito colorblind-safe palette. Every label is
 * XML-escaped before it reaches the document.
 */
export function renderTopologySvg(graph) {
  if (!graph || !Array.isArray(graph.nodes) || !Array.isArray(graph.edges)) {
    throw new TypeError("renderTopologySvg needs the object returned by buildTopologyGraph().");
  }

  const width = Math.max(640, Number(graph.bounds?.width) || 1230);
  const height = Math.max(240, Number(graph.bounds?.height) || 240) + 52;
  const columns = Array.isArray(graph.columns) && graph.columns.length
    ? graph.columns
    : [
        { id: "front", index: 0, label: "01 Front Agent" },
        { id: "specialists", index: 1, label: "02 Specialists" },
        { id: "actions", index: 2, label: "03 Website Actions" },
        { id: "peers", index: 3, label: "04 Federated Peers & MCP" },
      ];

  const geometry = new Map();
  for (const column of columns) {
    const first = graph.nodes.find((node) => node.column === column.index);
    const fallback = COLUMN_FALLBACK[column.id] || { x: 40, width: 230 };
    geometry.set(column.id, {
      x: first ? first.x : fallback.x,
      width: first ? first.width : fallback.width,
    });
  }

  const out = [];
  out.push('<?xml version="1.0" encoding="UTF-8"?>');
  out.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" ` +
      `viewBox="0 0 ${width} ${height}" role="img" aria-labelledby="agentroot-title agentroot-desc">`,
  );
  out.push("<title id=\"agentroot-title\">AgentRoot topology</title>");
  out.push(
    "<desc id=\"agentroot-desc\">Front agent, specialists, website actions and federated peers rendered left to right.</desc>",
  );
  out.push(
    `<style>
      text { font-family: ${SVG_FONT}; }
      .canvas { fill: #F8FAFC; }
      .col-label { fill: #0F172A; font-size: 11px; font-weight: 700; letter-spacing: 0.08em; }
      .col-count { fill: #475569; font-size: 10px; font-weight: 500; }
      .col-rule { stroke: #CBD5E1; stroke-width: 1; }
      .edge { fill: none; stroke-width: 1.5; }
      .node { fill: #FFFFFF; stroke-width: 1.25; }
      .node-label { fill: #0F172A; font-size: 12px; font-weight: 600; }
      .node-sub { fill: #475569; font-size: 10px; }
      .badge-text { font-size: 8.5px; font-weight: 700; letter-spacing: 0.04em; }
      .legend-text { fill: #334155; font-size: 10px; }
      .legend-swatch { stroke-width: 2.5; stroke-linecap: round; }
    </style>`,
  );
  out.push(`<rect class="canvas" x="0" y="0" width="${width}" height="${height}" />`);

  // Arrow markers, one per tone, so edges are legible without color alone.
  out.push("<defs>");
  for (const tone of ["neutral", "read", "write", "irreversible", "peer", "mcp"]) {
    out.push(
      `<marker id="arrow-${tone}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" ` +
        `markerHeight="6" orient="auto-start-reverse"><path d="M0 0 10 5 0 10Z" fill="${TONES[tone].stroke}" /></marker>`,
    );
  }
  out.push("</defs>");

  // Column headers and rules are drawn even when a column is empty.
  for (const column of columns) {
    const place = geometry.get(column.id);
    const count = graph.nodes.filter((node) => node.column === column.index).length;
    out.push(
      `<text class="col-label" x="${place.x}" y="22">${escapeXml(column.label)}</text>`,
      `<text class="col-count" x="${place.x + place.width}" y="22" text-anchor="end">${count}</text>`,
      `<line class="col-rule" x1="${place.x}" x2="${place.x + place.width}" y1="31" y2="31" />`,
    );
  }

  // Edges first so nodes sit on top.
  const byId = new Map(graph.nodes.map((node) => [node.id, node]));
  out.push('<g fill="none">');
  for (const edge of graph.edges) {
    const from = byId.get(edge.from);
    const to = byId.get(edge.to);
    if (!from || !to) continue;
    const sx = from.x + from.width;
    const sy = from.y + from.height / 2;
    const tx = to.x;
    const ty = to.y + to.height / 2;
    const dx = Math.max(26, Math.abs(tx - sx) / 2);
    const tone = edgeTone(edge);
    const dash = dashArray(edge);
    out.push(
      `<path class="edge" d="M ${sx} ${sy} C ${sx + dx} ${sy}, ${tx - dx} ${ty}, ${tx} ${ty}" ` +
        `stroke="${TONES[tone].stroke}" marker-end="url(#arrow-${tone})"` +
        `${dash ? ` stroke-dasharray="${dash}"` : ""} />`,
    );
  }
  out.push("</g>");

  // Nodes.
  out.push("<g>");
  for (const node of graph.nodes) {
    const tone = TONES[nodeTone(node)];
    const badge = nodeBadge(node);
    const badgeWidth = Math.ceil(badge.length * 5.6 + 12);
    const labelMax = Math.max(8, Math.floor((node.width - 24 - badgeWidth - 8) / 6.6));
    const subMax = Math.max(6, Math.floor((node.width - 24) / 5.5));
    const label = truncate(node.label, labelMax);
    const subtitle = truncate(nodeSubtitle(node) || "", subMax);
    const badgeX = node.x + node.width - 12 - badgeWidth;

    out.push(
      `<g><title>${escapeXml(`${node.label} — ${nodeSubtitle(node) || node.kind}`)}</title>`,
      `<rect class="node" x="${node.x}" y="${node.y}" width="${node.width}" height="${node.height}" rx="10" ` +
        `stroke="${tone.stroke}" />`,
      `<rect x="${node.x}" y="${node.y}" width="4" height="${node.height}" rx="2" fill="${tone.stroke}" />`,
      `<text class="node-label" x="${node.x + 12}" y="${node.y + 23}">${escapeXml(label)}</text>`,
      `<rect x="${badgeX}" y="${node.y + 10}" width="${badgeWidth}" height="16" rx="8" ` +
        `fill="${tone.fill}" stroke="${tone.stroke}" stroke-width="0.75" />`,
      `<text class="badge-text" x="${badgeX + badgeWidth / 2}" y="${node.y + 21}" text-anchor="middle" ` +
        `fill="${tone.ink}">${escapeXml(badge)}</text>`,
      `<text class="node-sub" x="${node.x + 12}" y="${node.y + 42}">${escapeXml(subtitle)}</text>`,
      "</g>",
    );
  }
  out.push("</g>");

  // Legend.
  const legendY = height - 24;
  let legendX = 40;
  const legendItems = [
    ["Read", "read"],
    ["Write", "write"],
    ["Irreversible", "irreversible"],
    ["Peer", "peer"],
    ["MCP", "mcp"],
  ];
  out.push(`<g><text class="legend-text" x="${legendX}" y="${legendY + 3}" font-weight="700">Legend</text>`);
  legendX += 58;
  for (const [label, tone] of legendItems) {
    out.push(
      `<line class="legend-swatch" x1="${legendX}" x2="${legendX + 20}" y1="${legendY}" y2="${legendY}" ` +
        `stroke="${TONES[tone].stroke}" />`,
      `<text class="legend-text" x="${legendX + 26}" y="${legendY + 3}">${escapeXml(label)}</text>`,
    );
    legendX += 26 + label.length * 6.2 + 18;
  }
  out.push("</g>");

  out.push("</svg>");
  return out.join("\n") + "\n";
}

function usage() {
  return `AgentRoot probe — static agent-surface conformance CLI

Usage:
  agentroot-probe <url> [options]

Arguments:
  <url>                 Site to probe (https://, or http://localhost / 127.0.0.1)

Options:
  --json                Print the machine-readable ProbeReport as JSON
  --svg [file.svg]      Render the four-column topology as standalone SVG
                        (stdout when no path is given)
  --diff <urlB>         Probe both sites and print the computeSiteDiff summary
  --patches             Print remediation patches generated from findings
  -h, --help            Show this help and exit 0

Exit codes:
  0  no error findings (or --help / a rendered --svg)
  1  one or more error findings
  2  invalid CLI usage or invalid target URL

Examples:
  node packages/agentroot-probe.mjs https://agentic.runglab.dev
  node packages/agentroot-probe.mjs https://agentic.runglab.dev --json
  node packages/agentroot-probe.mjs https://agentic.runglab.dev --svg topology.svg
  node packages/agentroot-probe.mjs https://a.example --diff https://b.example
  node packages/agentroot-probe.mjs https://agentic.runglab.dev --patches
`;
}

export function parseArgs(argv) {
  const options = {
    target: "",
    json: false,
    svg: false,
    svgPath: "",
    diff: "",
    patches: false,
    help: false,
    errors: [],
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--help" || arg === "-h") {
      options.help = true;
    } else if (arg === "--json") {
      options.json = true;
    } else if (arg === "--patches") {
      options.patches = true;
    } else if (arg === "--svg") {
      options.svg = true;
      const next = argv[index + 1];
      if (next && !next.startsWith("-")) {
        options.svgPath = next;
        index += 1;
      }
    } else if (arg === "--diff") {
      const next = argv[index + 1];
      if (!next || next.startsWith("-")) options.errors.push("--diff requires a second URL.");
      else {
        options.diff = next;
        index += 1;
      }
    } else if (arg.startsWith("-")) {
      options.errors.push(`Unknown flag: ${arg}`);
    } else if (!options.target) {
      options.target = arg;
    } else {
      options.errors.push(`Unexpected argument: ${arg}`);
    }
  }

  return options;
}

function errorCount(report) {
  return (Array.isArray(report?.findings) ? report.findings : []).filter(
    (finding) => finding?.severity === "error",
  ).length;
}

function severityCount(report, severity) {
  return (Array.isArray(report?.findings) ? report.findings : []).filter(
    (finding) => finding?.severity === severity,
  ).length;
}

function summaryText(report) {
  const conformance = report?.kpis?.conformance || {};
  const risk = report?.kpis?.riskSurface || {};
  const peer = report?.kpis?.peerPolicy || {};
  const errors = errorCount(report);
  const warnings = severityCount(report, "warn");
  const infos = severityCount(report, "info");
  const lines = [];

  lines.push("AgentRoot conformance probe");
  lines.push(`Target:     ${report?.origin || "unknown"}`);
  lines.push(`Manifest:   ${report?.manifestUrl || "not published"}`);
  lines.push(`Probed:     ${report?.timestamp || ""}`);
  lines.push("");
  lines.push(
    `Conformance: ${String(conformance.status || "unknown").toUpperCase()}  ` +
      `${conformance.passed ?? 0} passed / ${conformance.failed ?? 0} failed / ` +
      `${conformance.skipped ?? 0} skipped (${conformance.total ?? 0} checks)`,
  );
  lines.push(`Findings:    ${errors} error / ${warnings} warn / ${infos} info`);
  lines.push(
    `Action risk: ${risk.read ?? 0} read / ${risk.write ?? 0} write / ` +
      `${risk.irreversible ?? 0} irreversible (${risk.totalActions ?? 0} total, ` +
      `${risk.wildcardBridgeWrites ?? 0} wildcard writes)`,
  );
  lines.push(
    `Peer policy: ${peer.mode || "unknown"} / ${peer.allowedPeersCount ?? 0} allowed / ` +
      `${peer.matchedPeersCount ?? 0} matched / ${peer.danglingPeersCount ?? 0} dangling / ` +
      `bridge ${peer.bridgeStatus || "skipped"}` +
      `${Number.isFinite(peer.bridgeLatencyMs) ? ` (${peer.bridgeLatencyMs} ms)` : ""}`,
  );

  const findings = Array.isArray(report?.findings) ? report.findings : [];
  lines.push("");
  if (findings.length === 0) {
    lines.push("Findings");
    lines.push("  None. The agent surface passed every check it could run.");
  } else {
    lines.push(`Findings (${findings.length})`);
    for (const finding of findings) {
      lines.push(
        `  [${String(finding.severity || "info").toUpperCase()}] ${finding.code || "UNKNOWN"} — ` +
          `${finding.title || ""}`,
      );
      if (finding.path) lines.push(`    path: ${finding.path}`);
      if (finding.detail) lines.push(`    ${finding.detail}`);
    }
  }

  const failedChecks = (Array.isArray(report?.checks?.items) ? report.checks.items : []).filter(
    (check) => check.status === "fail",
  );
  if (failedChecks.length) {
    lines.push("");
    lines.push(`Failed checks (${failedChecks.length})`);
    for (const check of failedChecks) {
      lines.push(`  x ${check.label}${check.detail ? ` — ${check.detail}` : ""}`);
    }
  }

  lines.push("");
  lines.push(`Result: ${errors === 0 ? "PASS" : "FAIL"}`);
  return lines.join("\n") + "\n";
}

function diffRowLabel(section, row) {
  if (section === "manifest") return String(row.path || "");
  if (section === "agents") return String(row.name || "");
  if (section === "actions") {
    const before = row.leftEffect || "absent";
    const after = row.rightEffect || "absent";
    return `${row.name || ""} (${before} -> ${after})`;
  }
  if (section === "peers") return String(row.origin || "");
  return String(row?.code || row?.name || "");
}

function diffText(diff) {
  const summary = diff?.summary || {};
  const sections = diff?.sections || {};
  const lines = [];

  lines.push("AgentRoot site diff");
  lines.push(`Left:  ${diff?.leftLabel || "unknown"}`);
  lines.push(`Right: ${diff?.rightLabel || "unknown"}`);
  lines.push("");
  lines.push(
    `Added: ${summary.added ?? 0} / Removed: ${summary.removed ?? 0} / Changed: ${summary.changed ?? 0} / ` +
      `Risk escalations: ${summary.riskEscalations ?? 0} / Peer changes: ${summary.peerChanges ?? 0}`,
  );

  const labels = [
    ["manifest", "Manifest"],
    ["agents", "Agents"],
    ["actions", "Actions"],
    ["peers", "Peers"],
  ];
  for (const [key, label] of labels) {
    const rows = (Array.isArray(sections[key]) ? sections[key] : []).filter(
      (row) => row.status !== "same",
    );
    if (!rows.length) continue;
    lines.push("");
    lines.push(`${label} (${rows.length})`);
    for (const row of rows) {
      const symbol = row.status === "added" ? "+" : row.status === "removed" ? "-" : "~";
      const extra = row.escalated ? "  [RISK ESCALATION]" : "";
      lines.push(`  ${symbol} ${diffRowLabel(key, row)}${extra}`);
    }
  }

  const findings = sections.findings || {};
  const introduced = Array.isArray(findings.introduced) ? findings.introduced : [];
  const resolved = Array.isArray(findings.resolved) ? findings.resolved : [];
  const persistent = Array.isArray(findings.persistent) ? findings.persistent : [];
  if (introduced.length || resolved.length || persistent.length) {
    lines.push("");
    lines.push(
      `Findings: ${introduced.length} introduced / ${resolved.length} resolved / ${persistent.length} persistent`,
    );
    for (const finding of introduced) {
      lines.push(
        `  + [${String(finding.severity || "info").toUpperCase()}] ${finding.code || ""} — ${finding.title || ""}`,
      );
    }
    for (const finding of resolved) {
      lines.push(`  - ${finding.code || ""} — ${finding.title || ""}`);
    }
  }

  return lines.join("\n") + "\n";
}

function patchesText(patches) {
  if (!Array.isArray(patches) || patches.length === 0) {
    return "No remediation patches were generated for this report.\n";
  }
  const lines = [`AgentRoot remediation patches (${patches.length})`, ""];
  for (const patch of patches) {
    lines.push(`### ${patch.title || "Patch"} [${patch.code || "UNKNOWN"}]`);
    lines.push(
      `File: ${patch.filename || patch.artifact || "unknown"} · ` +
        `${patch.validated ? "validated" : "needs review"}`,
    );
    if (patch.reason) lines.push(patch.reason);
    lines.push("---");
    lines.push(String(patch.content || "").trimEnd());
    lines.push("");
  }
  return lines.join("\n") + "\n";
}

export async function main(argv = process.argv.slice(2)) {
  const options = parseArgs(argv);

  if (options.help) {
    process.stdout.write(usage());
    return 0;
  }

  if (options.errors.length) {
    process.stderr.write(`agentroot-probe: ${options.errors.join(" ")}\n\n${usage()}`);
    return 2;
  }

  if (!options.target) {
    process.stderr.write(`agentroot-probe: a target URL is required.\n\n${usage()}`);
    return 2;
  }

  const target = normalizeTargetUrl(options.target);
  if (!target.ok) {
    process.stderr.write(`agentroot-probe: invalid target URL — ${target.reason}\n`);
    return 2;
  }

  if (options.diff) {
    const rightTarget = normalizeTargetUrl(options.diff);
    if (!rightTarget.ok) {
      process.stderr.write(`agentroot-probe: invalid diff target URL — ${rightTarget.reason}\n`);
      return 2;
    }
    const [leftReport, rightReport] = await Promise.all([
      probeTargetSite(target.url),
      probeTargetSite(rightTarget.url),
    ]);
    const diff = computeSiteDiff(leftReport, rightReport, { mode: "sites" });
    if (options.json) {
      process.stdout.write(`${JSON.stringify({ left: leftReport, right: rightReport, diff }, null, 2)}\n`);
    } else {
      process.stdout.write(diffText(diff));
    }
    return errorCount(rightReport) > 0 ? 1 : 0;
  }

  const report = await probeTargetSite(target.url);

  if (options.svg) {
    let svg;
    try {
      svg = renderTopologySvg(buildTopologyGraph(report));
    } catch (error) {
      process.stderr.write(`agentroot-probe: could not render topology — ${error?.message || error}\n`);
      return 1;
    }
    if (options.svgPath) {
      await writeFile(options.svgPath, svg, "utf8");
      process.stderr.write(`Wrote ${options.svgPath}\n`);
    } else {
      process.stdout.write(svg);
    }
    return 0;
  }

  if (options.patches) {
    const patches = generatePatches({ report });
    if (options.json) process.stdout.write(`${JSON.stringify(patches, null, 2)}\n`);
    else process.stdout.write(patchesText(patches));
    return errorCount(report) > 0 ? 1 : 0;
  }

  if (options.json) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    return errorCount(report) > 0 ? 1 : 0;
  }

  process.stdout.write(summaryText(report));
  return errorCount(report) > 0 ? 1 : 0;
}

const entry = process.argv[1] ? pathToFileURL(resolve(process.argv[1])).href : "";
if (entry && import.meta.url === entry) {
  main()
    .then((code) => {
      process.exitCode = code;
    })
    .catch((error) => {
      process.stderr.write(`agentroot-probe: ${error?.stack || error}\n`);
      process.exitCode = 1;
    });
}
