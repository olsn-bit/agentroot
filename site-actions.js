// site-actions.js — the workbench's own operations, registered with the browser runtime.
// agent-manifest.json names this module in "actions.module"; every name in
// "actions.agentTools" becomes a model tool called website_<name>.
//
// These actions wrap the controller the page already exposes as window.__agentroot.
// They add no business rules of their own: reads take a plain snapshot, writes call the
// same controller methods the page's own buttons call. Irreversible actions also expose
// a read-only check<Name>() and a confirmation descriptor, which site.js uses to decide
// whether to open its <dialog> and what to show.

import { bumpStateVersion, getAppState } from "./src/app-state.mjs";
import { buildTopologyGraph } from "./src/graph-layout.mjs";
import { generatePatches } from "./src/patch-gen.mjs";
import { normalizeTargetUrl } from "./src/probe-engine.mjs";
import { clearHistory } from "./src/ui/store.mjs";

const TABS = ["findings", "checks", "actions", "topology", "fixes"];
const FIX_HOSTS = ["cloudflare-pages", "vercel", "github-pages"];
const MAX_LIST = 100;

function controller() {
  const win = typeof window !== "undefined" ? window : null;
  return win?.__agentroot || globalThis.__agentroot || null;
}

function activeReport(ctrl) {
  if (!ctrl) return null;
  if (typeof ctrl.selectedReport === "function") {
    try {
      return ctrl.selectedReport();
    } catch (error) {
      return null;
    }
  }
  const reports = Array.isArray(ctrl.state?.reports) ? ctrl.state.reports : [];
  return reports.find((report) => report?.id === ctrl.state?.selectedId) || null;
}

function targetOf(report) {
  return report?.targetUrl || report?.origin || "";
}

function unique(values) {
  return [...new Set(values.filter(Boolean))];
}

function patchTarget(report) {
  const origin = report?.origin || "";
  return /^https?:\/\//i.test(origin) ? origin : "https://example.pages.dev";
}

function patchKey(patch) {
  return `${patch?.artifact || ""}|${patch?.filename || ""}|${patch?.content || ""}`;
}

function dedupePatches(patches) {
  const seen = new Map();
  for (const patch of patches) {
    const key = patchKey(patch);
    if (seen.has(key)) {
      const existing = seen.get(key);
      if (patch.code && !existing.codes.includes(patch.code)) existing.codes.push(patch.code);
      continue;
    }
    seen.set(key, { ...patch, codes: patch.code ? [patch.code] : [] });
  }
  return [...seen.values()];
}

function findingCodes(report) {
  return unique(
    (Array.isArray(report?.findings) ? report.findings : [])
      .filter((finding) => finding?.fixable)
      .map((finding) => finding?.code),
  );
}

function prepareExport(args = {}) {
  const ctrl = controller();
  if (!ctrl) {
    return { ok: false, reason: "The AgentRoot workbench is not loaded in this page." };
  }
  const report = activeReport(ctrl);
  if (!report) {
    return { ok: false, reason: "There is no active report. Probe a site or open a saved probe first." };
  }
  const host = String(args.host || ctrl.state?.fix?.host || "cloudflare-pages");
  if (!FIX_HOSTS.includes(host)) {
    return { ok: false, reason: `Unknown host "${host}". Use ${FIX_HOSTS.join(", ")}.`, field: "host" };
  }
  const requested = Array.isArray(args.findingCodes) && args.findingCodes.length
    ? unique(args.findingCodes.map((code) => String(code || "").trim().toUpperCase()))
    : findingCodes(report);
  if (!requested.length) {
    return { ok: false, reason: "This report has no fixable findings, so there is no patch bundle to export." };
  }
  const patches = dedupePatches(
    generatePatches({
      report,
      findingCodes: requested,
      host,
      targetOrigin: patchTarget(report),
    }),
  );
  if (!patches.length) {
    return {
      ok: false,
      reason: `No patch templates exist for ${requested.join(", ")} on ${host}.`,
    };
  }
  return {
    ok: true,
    ctrl,
    report,
    host,
    codes: requested,
    patches,
    files: unique(patches.map((patch) => patch.filename)),
    target: targetOf(report) || patchTarget(report),
  };
}

function bundleText(prepared) {
  const lines = [
    "# AgentRoot remediation bundle",
    `# Target: ${prepared.target}`,
    `# Host: ${prepared.host}`,
    `# Remediation codes: ${prepared.codes.join(", ")}`,
    `# Generated: ${new Date().toISOString()}`,
    "# Review every change before shipping. AgentRoot never applies patches for you.",
    "",
  ];
  for (const patch of prepared.patches) {
    lines.push(
      `## ${patch.filename} — ${patch.title || patch.artifact}`,
      `# ${patch.reason || ""}`,
      "",
      String(patch.content || "").trimEnd(),
      "",
    );
  }
  return lines.join("\n");
}

function checkExportPatchBundle(args = {}) {
  const prepared = prepareExport(args);
  if (!prepared.ok) return prepared;
  return {
    ok: true,
    target: prepared.target,
    host: prepared.host,
    patchCount: prepared.patches.length,
    files: prepared.files,
    codes: prepared.codes,
  };
}

function checkClearSavedProbes() {
  const info = getAppState();
  if (!info.available) {
    return { ok: false, reason: "The AgentRoot workbench is not loaded in this page." };
  }
  if (info.reportCount === 0) {
    return { ok: false, reason: "There are no saved probes to clear." };
  }
  return {
    ok: true,
    count: info.reportCount,
    targets: info.savedProbes.map((probe) => probe.label),
  };
}

function findReport(ctrl, value) {
  const wanted = String(value || "").trim();
  if (!wanted) return null;
  const reports = Array.isArray(ctrl.state?.reports) ? ctrl.state.reports : [];
  return (
    reports.find(
      (report) =>
        report?.id === wanted ||
        report?.targetUrl === wanted ||
        report?.origin === wanted ||
        report?.networkUrl === wanted,
    ) || null
  );
}

async function resolveReport(ctrl, value, probeMissing) {
  const saved = findReport(ctrl, value);
  if (saved) return { report: saved, probed: false };
  if (!probeMissing) {
    return { error: `No saved probe matches "${value}". Probe it first or allow probeMissing.` };
  }
  const normalized = normalizeTargetUrl(value);
  if (!normalized.ok) return { error: normalized.reason };
  const before = new Set((ctrl.state?.reports || []).map((report) => report.id));
  if (typeof ctrl.probeSite !== "function") {
    return { error: "The workbench cannot start a probe right now." };
  }
  await ctrl.probeSite(normalized.url, { tabAfter: "topology" });
  const report = activeReport(ctrl);
  if (!report || before.has(report.id)) {
    return { error: `The probe for ${normalized.url} did not return a new report.` };
  }
  return { report, probed: true };
}

function reportBrief(report) {
  const conformance = report?.kpis?.conformance || {};
  const findings = Array.isArray(report?.findings) ? report.findings : [];
  return {
    id: report?.id || "",
    target: targetOf(report),
    networkName: report?.networkName || "",
    frontMan: report?.frontMan || "",
    conformance: {
      status: conformance.status || "",
      passed: Number(conformance.passed) || 0,
      failed: Number(conformance.failed) || 0,
      skipped: Number(conformance.skipped) || 0,
      total: Number(conformance.total) || 0,
    },
    counts: {
      errors: findings.filter((finding) => finding?.severity === "error").length,
      warnings: findings.filter((finding) => finding?.severity === "warn").length,
      notes: findings.filter((finding) => finding?.severity === "info").length,
    },
  };
}

/**
 * The site's actions, in the shape the runtime's ActionRegistry expects.
 */
class SiteActions {
  /**
   * Register every action. The runtime calls this export after it loads the manifest.
   *
   * :param actions: A registry facade with register(definition).
   */
  static registerActions(actions) {
    actions.register(SiteActions.workbenchStateAction());
    actions.register(SiteActions.listFindingsAction());
    actions.register(SiteActions.probeSiteAction());
    actions.register(SiteActions.compareSitesAction());
    actions.register(SiteActions.selectTopologyNodeAction());
    actions.register(SiteActions.exportPatchBundleAction());
    actions.register(SiteActions.clearSavedProbesAction());
  }

  static workbenchStateAction() {
    return {
      name: "get_workbench_state",
      description:
        "Read the workbench's current state: active target, conformance status and check counts, active tab, saved probe list and stateVersion. Call it before answering about what is on screen, and again in each turn that needs it because the visitor can change the page.",
      effect: "read",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      execute: SiteActions.getWorkbenchState,
    };
  }

  static getWorkbenchState() {
    const info = getAppState();
    if (!info.available) {
      return {
        available: false,
        stateVersion: info.stateVersion,
        reason: "The AgentRoot workbench has not finished loading in this page.",
      };
    }
    return {
      available: true,
      stateVersion: info.stateVersion,
      activeTarget: info.activeTarget,
      activeTab: info.activeTab,
      view: info.view,
      reportCount: info.reportCount,
      selected: info.selected,
      savedProbes: info.savedProbes,
      conformance: info.conformance,
      counts: info.counts,
      compare: info.compare,
      inspector: info.inspector,
      topology: info.topology,
      partnerLinks: [
        { name: "Runglab Trust", url: "https://agentic.runglab.dev/" },
        { name: "Agent Atlas", url: "https://agent-atlas-phi.vercel.app/" },
      ],
    };
  }

  static listFindingsAction() {
    return {
      name: "list_findings",
      description:
        "List the findings for the active report with their remediation codes. Use severity to filter (all, error, warn or info) and limit to bound the list. Call website_get_workbench_state first when you need to know which report is active. Reads only; changes nothing.",
      effect: "read",
      inputSchema: {
        type: "object",
        properties: {
          severity: {
            type: "string",
            enum: ["all", "error", "warn", "info"],
            description: "Which severities to return. Defaults to all.",
          },
          limit: {
            type: "integer",
            minimum: 1,
            maximum: MAX_LIST,
            description: "Maximum findings to return. Defaults to 25.",
          },
        },
        additionalProperties: false,
      },
      execute: SiteActions.listFindings,
    };
  }

  static listFindings(args = {}) {
    const ctrl = controller();
    if (!ctrl) return { ok: false, reason: "The AgentRoot workbench is not loaded in this page." };
    const report = activeReport(ctrl);
    if (!report) return { ok: false, reason: "There is no active report. Probe a site or open a saved probe first." };

    const severity = args.severity || "all";
    const limit = Math.min(MAX_LIST, Math.max(1, Number(args.limit) || 25));
    const all = Array.isArray(report.findings) ? report.findings : [];
    const filtered = severity === "all" ? all : all.filter((finding) => finding?.severity === severity);
    const codes = findingCodes(report);
    const host = ctrl.state?.fix?.host || "cloudflare-pages";
    let patches = [];
    try {
      patches = generatePatches({
        report,
        findingCodes: codes,
        host,
        targetOrigin: patchTarget(report),
      });
    } catch (error) {
      patches = [];
    }
    const remediation = codes.map((code) => {
      const matching = patches.filter((patch) => patch.code === code);
      return {
        code,
        artifacts: unique(matching.map((patch) => patch.filename)),
        titles: unique(matching.map((patch) => patch.title)),
        guidance: matching.map((patch) => ({
          filename: patch.filename,
          title: patch.title || patch.artifact || "",
          reason: patch.reason || "",
          snippet: String(patch.content || "").trim().slice(0, 600),
        })),
      };
    });

    return {
      ok: true,
      ...reportBrief(report),
      total: filtered.length,
      returned: Math.min(limit, filtered.length),
      severity,
      findings: filtered.slice(0, limit).map((finding) => ({
        code: finding?.code || "",
        severity: finding?.severity || "",
        path: finding?.path || "",
        title: finding?.title || "",
        detail: finding?.detail || "",
        fixable: finding?.fixable === true,
      })),
      remediation,
      host,
    };
  }

  static probeSiteAction() {
    return {
      name: "probe_site",
      description:
        "Probe a target URL and save the new report. Reads the site's manifest, network, action bridge, links, MCP and well-known documents, then returns conformance and finding counts. The site must allow CORS on its discovery files. Call it only when the visitor asks to probe or check a site.",
      effect: "write",
      inputSchema: {
        type: "object",
        required: ["url"],
        properties: {
          url: {
            type: "string",
            minLength: 1,
            maxLength: 2048,
            description: "The site URL to probe, such as https://example.com or https://example.com/docs.",
          },
          tabAfter: {
            type: "string",
            enum: TABS,
            description: "Which report tab to show after the probe. Defaults to topology.",
          },
        },
        additionalProperties: false,
      },
      execute: SiteActions.probeSite,
    };
  }

  static async probeSite(args = {}) {
    const ctrl = controller();
    if (!ctrl || typeof ctrl.probeSite !== "function") {
      return { ok: false, reason: "The AgentRoot workbench is not loaded in this page." };
    }
    const normalized = normalizeTargetUrl(args.url);
    if (!normalized.ok) return { ok: false, reason: normalized.reason, field: "url" };
    const before = new Set((ctrl.state?.reports || []).map((report) => report.id));
    await ctrl.probeSite(normalized.url, { tabAfter: TABS.includes(args.tabAfter) ? args.tabAfter : "topology" });
    const report = activeReport(ctrl);
    if (!report || before.has(report.id)) {
      return { ok: false, reason: `The probe for ${normalized.url} did not return a new report.` };
    }
    // Show the new report in front of the visitor instead of leaving whatever was rendered.
    if (typeof ctrl.revealReport === "function") ctrl.revealReport(report.id);
    else {
      ctrl.state.view = "report";
      ctrl.state.selectedId = report.id;
    }
    bumpStateVersion();
    return { ok: true, ...reportBrief(report), view: "report", tab: ctrl.state?.tab || "topology" };
  }

  static compareSitesAction() {
    return {
      name: "compare_sites",
      description:
        "Compare two saved probe URLs (or report IDs) and open the Compare view. If a URL is not saved yet, probe it first. Returns the two report summaries and the Compare view's state. Writes only the view and compare selection.",
      effect: "write",
      inputSchema: {
        type: "object",
        required: ["left", "right"],
        properties: {
          left: {
            type: "string",
            minLength: 1,
            maxLength: 2048,
            description: "The left report's saved URL, target URL or id.",
          },
          right: {
            type: "string",
            minLength: 1,
            maxLength: 2048,
            description: "The right report's saved URL, target URL or id.",
          },
          probeMissing: {
            type: "boolean",
            description: "Probe a URL that is not saved yet. Defaults to true.",
          },
        },
        additionalProperties: false,
      },
      execute: SiteActions.compareSites,
    };
  }

  static async compareSites(args = {}) {
    const ctrl = controller();
    if (!ctrl) return { ok: false, reason: "The AgentRoot workbench is not loaded in this page." };
    const probeMissing = args.probeMissing !== false;
    const left = await resolveReport(ctrl, args.left, probeMissing);
    if (left.error) return { ok: false, reason: left.error, field: "left" };
    const right = await resolveReport(ctrl, args.right, probeMissing);
    if (right.error) return { ok: false, reason: right.error, field: "right" };
    if (left.report.id === right.report.id) {
      return { ok: false, reason: "Both sides point at the same report. Choose two different reports." };
    }
    if (!ctrl.state.compare) ctrl.state.compare = { leftId: "", rightId: "" };
    ctrl.state.compare.leftId = left.report.id;
    ctrl.state.compare.rightId = right.report.id;
    if (typeof ctrl.openCompare === "function") ctrl.openCompare();
    else ctrl.state.view = "compare";
    bumpStateVersion();
    return {
      ok: true,
      view: "compare",
      left: { ...reportBrief(left.report), probed: left.probed },
      right: { ...reportBrief(right.report), probed: right.probed },
      next: "Read the Compare view on the page for the field, agent, action, peer and finding differences.",
    };
  }

  static selectTopologyNodeAction() {
    return {
      name: "select_topology_node",
      description:
        "Select and inspect one node in the Topology view by its node ID, such as front:agentroot_architect, specialist:remediation_engineer, action:list_findings, peer:https://example.com or mcp:https://example.com/mcp. Opens the Topology tab and the node inspector. Reads only the report; changes the view.",
      effect: "write",
      inputSchema: {
        type: "object",
        required: ["nodeId"],
        properties: {
          nodeId: {
            type: "string",
            minLength: 1,
            maxLength: 512,
            description: "The exact node ID from the topology graph.",
          },
        },
        additionalProperties: false,
      },
      execute: SiteActions.selectTopologyNode,
    };
  }

  static selectTopologyNode(args = {}) {
    const ctrl = controller();
    if (!ctrl) return { ok: false, reason: "The AgentRoot workbench is not loaded in this page." };
    const report = activeReport(ctrl);
    if (!report) return { ok: false, reason: "There is no active report. Probe a site or open a saved probe first." };
    let graph = { nodes: [] };
    try {
      graph = buildTopologyGraph(report);
    } catch (error) {
      return { ok: false, reason: `The topology could not be built: ${String(error?.message || error)}` };
    }
    const wanted = String(args.nodeId || "");
    const node = graph.nodes.find((item) => item.id === wanted);
    if (!node) {
      return {
        ok: false,
        reason: `No topology node "${wanted}" in the active report.`,
        field: "nodeId",
        available: graph.nodes.slice(0, 40).map((item) => item.id),
      };
    }
    if (typeof ctrl.showTopology === "function") ctrl.showTopology();
    else ctrl.state.tab = "topology";
    if (typeof ctrl.selectTopologyNode === "function") {
      // The controller switches to the report view, the topology tab and the open inspector.
      ctrl.selectTopologyNode(node);
    } else {
      ctrl.state.view = "report";
      if (typeof ctrl.openNode === "function") ctrl.openNode(node);
      else ctrl.state.inspector = { open: true, kind: "node", findingKey: "", nodeId: node.id };
    }
    bumpStateVersion();
    return {
      ok: true,
      node: {
        id: node.id,
        kind: node.kind,
        label: node.label,
        subtitle: node.subtitle || "",
        riskTier: node.riskTier || "",
      },
      view: "report",
      tab: "topology",
      inspectorOpen: true,
    };
  }

  static exportPatchBundleAction() {
    return {
      name: "export_patch_bundle",
      description:
        "Copy the remediation patch bundle for the active report to the clipboard, or download it when download is true. Covers _headers, vercel.json, .nojekyll and manifest guidance for the chosen host. This cannot be undone as a site change, so it needs the visitor's confirmation. Call website_get_workbench_state first and name the host the visitor chose.",
      effect: "irreversible",
      inputSchema: {
        type: "object",
        properties: {
          host: {
            type: "string",
            enum: FIX_HOSTS,
            description: "Deployment host for the generated files. Defaults to the Fixes tab's host.",
          },
          findingCodes: {
            type: "array",
            maxItems: 20,
            items: { type: "string", minLength: 1, maxLength: 64 },
            description: "Optional remediation codes to include. Defaults to every fixable finding in the active report.",
          },
          download: {
            type: "boolean",
            description: "Download a text bundle instead of copying it. Defaults to false.",
          },
        },
        additionalProperties: false,
      },
      check: checkExportPatchBundle,
      confirmation: {
        title: "Copy this remediation bundle?",
        sentence: "AgentRoot will put the generated patch files on your clipboard, or download them when you chose that.",
        confirm: "Copy the bundle",
        decline: "Don't copy",
      },
      execute: SiteActions.exportPatchBundle,
    };
  }

  static async exportPatchBundle(args = {}) {
    const prepared = prepareExport(args);
    if (!prepared.ok) return prepared;
    const bundle = bundleText(prepared);
    let copied = false;
    let downloaded = false;
    if (args.download === true && typeof prepared.ctrl.downloadText === "function") {
      prepared.ctrl.downloadText("agentroot-patches.txt", bundle);
      downloaded = true;
    } else if (typeof prepared.ctrl.copyText === "function") {
      await prepared.ctrl.copyText(bundle, "Patch bundle copied");
      copied = true;
    }
    // Land the visitor on the Fixes tab so the generated bundle is visible in place.
    if (typeof prepared.ctrl.showFixes === "function") prepared.ctrl.showFixes();
    else {
      prepared.ctrl.state.view = "report";
      prepared.ctrl.state.tab = "fixes";
    }
    bumpStateVersion();
    return {
      ok: true,
      target: prepared.target,
      host: prepared.host,
      codes: prepared.codes,
      patchCount: prepared.patches.length,
      files: prepared.files,
      copied,
      downloaded,
      message: downloaded
        ? `Downloaded agentroot-patches.txt with ${prepared.patches.length} patches.`
        : copied
          ? `Copied ${prepared.patches.length} patches for ${prepared.files.join(", ")}.`
          : "The patch bundle was generated but this page has no clipboard or download helper.",
      bundle: copied || downloaded ? undefined : bundle,
    };
  }

  static clearSavedProbesAction() {
    return {
      name: "clear_saved_probes",
      description:
        "Clear every saved probe from this browser's AgentRoot history. This cannot be undone, so it needs the visitor's confirmation. Read website_get_workbench_state first to tell the visitor how many probes will be removed.",
      effect: "irreversible",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      check: checkClearSavedProbes,
      confirmation: {
        title: "Clear all saved probes?",
        sentence: "This removes every saved probe report from this browser. The sites themselves are not changed.",
        confirm: "Clear saved probes",
        decline: "Keep my probes",
      },
      execute: SiteActions.clearSavedProbes,
    };
  }

  static clearSavedProbes() {
    const check = checkClearSavedProbes();
    if (!check.ok) return check;
    const ctrl = controller();
    clearHistory();
    if (ctrl) {
      if (Array.isArray(ctrl.state?.reports)) ctrl.state.reports = [];
      if (ctrl.state) {
        ctrl.state.selectedId = null;
        ctrl.state.view = "report";
        ctrl.state.inspector = { open: false, kind: "report", findingKey: "", nodeId: "" };
        ctrl.state.compare = { leftId: "", rightId: "" };
        ctrl.state.probe = { status: "idle", target: "", error: "", invalid: false };
      }
    }
    bumpStateVersion();
    if (typeof window !== "undefined" && typeof window.location?.reload === "function") {
      window.setTimeout(() => window.location.reload(), 800);
    }
    return {
      ok: true,
      cleared: check.count,
      targets: check.targets,
      message: `Cleared ${check.count} saved probe${check.count === 1 ? "" : "s"}. Reloading the workbench.`,
    };
  }
}

/**
 * Read-only preview for site.js's confirmation dialog. Returns the details to show,
 * or {refusal} when the site's own check rejects the call; no dialog opens then.
 *
 * :param action: The action name.
 * :param args: The arguments the runtime is about to run.
 * :return: Details by label, {refusal: reason}, or {}.
 */
export function previewIrreversible(action, args = {}) {
  if (action === "export_patch_bundle") {
    const check = checkExportPatchBundle(args);
    if (!check.ok) return { refusal: check.reason };
    return {
      Target: check.target,
      Host: check.host,
      Files: check.files.join(", "),
      Patches: check.patchCount,
      "Remediation codes": check.codes.join(", "),
    };
  }
  if (action === "clear_saved_probes") {
    const check = checkClearSavedProbes();
    if (!check.ok) return { refusal: check.reason };
    return {
      "Saved probes": check.count,
      Targets: check.targets.slice(0, 6).join(", ") + (check.targets.length > 6 ? ", …" : ""),
      Effect: "Removes the saved probe history from this browser. Sites are unchanged.",
    };
  }
  return {};
}

// Read-only checks, exported for tests and for site.js if it needs to pre-check.
export { checkClearSavedProbes, checkExportPatchBundle };

// The runtime calls the module's registerActions export.
export const registerActions = SiteActions.registerActions;
