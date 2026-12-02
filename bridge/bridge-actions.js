// bridge/bridge-actions.js — the read-only actions AgentRoot shares with every agent
// site. The build names this file in bridge/agent-manifest.json. Another site's
// assistant loads bridge/action-bridge.html in a hidden frame on this origin, which
// has no page and no DOM, then calls the actions registered here.
//
// Everything here is public read: it probes a public site or renders public header
// templates. Nothing reads this page, its saved probes or any visitor state. That is
// why callerOrigins is ["*"], the one case the linking guide allows it for reads.

import { buildTopologyGraph } from "../src/graph-layout.mjs";
import { generatePatches } from "../src/patch-gen.mjs";
import { probeTargetSite } from "../src/probe-engine.mjs";

const FIX_HOSTS = ["cloudflare-pages", "vercel", "github-pages"];
const PATCH_CODES = ["MANIFEST_CORS_BLOCKED", "BRIDGE_FRAME_BLOCKED"];

function hostOf(value) {
  const host = String(value || "").toLowerCase();
  return FIX_HOSTS.includes(host) ? host : "cloudflare-pages";
}

function originOf(value) {
  try {
    const url = new URL(String(value || ""));
    if (url.protocol !== "http:" && url.protocol !== "https:") return "https://example.pages.dev";
    return url.origin;
  } catch (error) {
    return "https://example.pages.dev";
  }
}

function countNodes(graph, kind) {
  return graph.nodes.filter((node) => node.kind === kind).length;
}

function packTemplate(patch) {
  if (!patch) return null;
  return {
    artifact: patch.artifact,
    filename: patch.filename,
    content: patch.content,
    validated: patch.validated === true,
    validationErrors: Array.isArray(patch.validationErrors) ? patch.validationErrors : [],
  };
}

function topFindings(report, limit = 8) {
  const findings = Array.isArray(report?.findings) ? report.findings : [];
  const rank = { error: 0, warn: 1, info: 2 };
  return findings
    .slice()
    .sort((a, b) => (rank[a?.severity] ?? 3) - (rank[b?.severity] ?? 3))
    .slice(0, limit)
    .map((finding) => ({
      code: finding?.code || "",
      severity: finding?.severity || "",
      path: finding?.path || "",
      title: finding?.title || "",
      fixable: finding?.fixable === true,
    }));
}

/**
 * The reads this site shares with other agent sites.
 */
class BridgeActions {
  /**
   * Register the shared reads.
   *
   * :param actions: A registry facade with register(definition).
   */
  static registerActions(actions) {
    actions.register(BridgeActions.inspectPublicSiteAction());
    actions.register(BridgeActions.getPatchTemplatesAction());
  }

  static inspectPublicSiteAction() {
    return {
      name: "inspect_public_site",
      description:
        "Probe a public agent website and return concise conformance and topology counts: the front agent, specialists, website actions, federated peers, MCP servers, findings by severity and the peer policy. Reads only public discovery files, so it changes nothing. Call it before answering whether a site is agent-ready.",
      effect: "read",
      availability: "bridge",
      callerOrigins: ["*"],
      inputSchema: {
        type: "object",
        required: ["url"],
        properties: {
          url: {
            type: "string",
            minLength: 1,
            maxLength: 2048,
            description: "The public site URL to probe, such as https://example.com.",
          },
          includeBridgeProbe: {
            type: "boolean",
            description: "Probe the site's action bridge in a hidden frame. Defaults to true.",
          },
        },
        additionalProperties: false,
      },
      execute: BridgeActions.inspectPublicSite,
    };
  }

  /**
   * Probe a public site with AgentRoot's own engine.
   *
   * :param args: Validated arguments with url and optional includeBridgeProbe.
   * :return: The conformance summary and topology counts.
   */
  static async inspectPublicSite(args = {}) {
    const report = await probeTargetSite(args.url, {
      includeBridgeProbe: args.includeBridgeProbe !== false,
    });
    const conformance = report.kpis?.conformance || {};
    const riskSurface = report.kpis?.riskSurface || {};
    const peerPolicy = report.kpis?.peerPolicy || {};
    let graph = { nodes: [] };
    try {
      graph = buildTopologyGraph(report);
    } catch (error) {
      graph = { nodes: [] };
    }
    if (!report.origin && !report.manifestUrl) {
      const first = (report.findings || [])[0];
      return {
        ok: false,
        reason: first?.detail || first?.title || "The URL could not be probed.",
        findings: topFindings(report),
      };
    }
    return {
      ok: true,
      target: report.origin || "",
      manifestUrl: report.manifestUrl || "",
      networkUrl: report.networkUrl || "",
      networkName: report.networkName || "",
      frontMan: report.frontMan || "",
      conformance: {
        status: conformance.status || "warn",
        passed: Number(conformance.passed) || 0,
        failed: Number(conformance.failed) || 0,
        skipped: Number(conformance.skipped) || 0,
        total: Number(conformance.total) || 0,
        corsHeaderOk: conformance.corsHeaderOk === true,
        validateErrors: Number(conformance.validateErrors) || 0,
      },
      topology: {
        nodes: graph.nodes.length,
        agents: 1 + countNodes(graph, "specialist"),
        frontAgent: report.frontMan || "",
        specialists: countNodes(graph, "specialist"),
        actions: countNodes(graph, "action"),
        peers: countNodes(graph, "peer"),
        mcpServers: countNodes(graph, "mcp"),
      },
      riskSurface: {
        read: Number(riskSurface.read) || 0,
        write: Number(riskSurface.write) || 0,
        irreversible: Number(riskSurface.irreversible) || 0,
        publicBridgeReads: Number(riskSurface.publicBridgeReads) || 0,
        wildcardBridgeWrites: Number(riskSurface.wildcardBridgeWrites) || 0,
      },
      peerPolicy: {
        mode: peerPolicy.mode || "closed",
        allowedPeersCount: Number(peerPolicy.allowedPeersCount) || 0,
        matchedPeersCount: Number(peerPolicy.matchedPeersCount) || 0,
        danglingPeersCount: Number(peerPolicy.danglingPeersCount) || 0,
        bridgeStatus: peerPolicy.bridgeStatus || "skipped",
      },
      findings: topFindings(report),
    };
  }

  static getPatchTemplatesAction() {
    return {
      name: "get_patch_templates",
      description:
        "Return validated deployment templates for fixing an agent website's CORS and action-bridge headers: the _headers file, vercel.json and .nojekyll. Choose a host to see which file it recommends. Reads only; changes nothing.",
      effect: "read",
      availability: "bridge",
      callerOrigins: ["*"],
      inputSchema: {
        type: "object",
        properties: {
          host: {
            type: "string",
            enum: FIX_HOSTS,
            description: "Deployment host. Defaults to cloudflare-pages.",
          },
          targetOrigin: {
            type: "string",
            maxLength: 2048,
            description: "The site origin shown in the generated guidance. Defaults to https://example.pages.dev.",
          },
        },
        additionalProperties: false,
      },
      execute: BridgeActions.getPatchTemplates,
    };
  }

  /**
   * Generate the three public header templates with AgentRoot's patch generator.
   *
   * :param args: Validated arguments with optional host and targetOrigin.
   * :return: The validated templates and the chosen host's recommendation.
   */
  static getPatchTemplates(args = {}) {
    const host = hostOf(args.host);
    const targetOrigin = originOf(args.targetOrigin);
    const make = (selectedHost) =>
      generatePatches({ findingCodes: PATCH_CODES, host: selectedHost, targetOrigin });
    const templates = {
      _headers: packTemplate(make("cloudflare-pages").find((patch) => patch.artifact === "_headers")),
      "vercel.json": packTemplate(make("vercel").find((patch) => patch.artifact === "vercel.json")),
      ".nojekyll": packTemplate(make("github-pages").find((patch) => patch.artifact === ".nojekyll")),
    };
    return {
      ok: true,
      host,
      targetOrigin,
      templates,
      recommended:
        host === "vercel"
          ? ["vercel.json"]
          : host === "github-pages"
            ? [".nojekyll", "_headers", "vercel.json"]
            : ["_headers", "vercel.json"],
      note:
        "Vercel and Cloudflare Pages/Netlify can send the CORS and framing headers. GitHub Pages cannot set response headers: commit .nojekyll so underscore paths are served, and host the headers file elsewhere or move to a host that can.",
    };
  }
}

// The runtime calls the module's registerActions export.
export const registerActions = BridgeActions.registerActions;
