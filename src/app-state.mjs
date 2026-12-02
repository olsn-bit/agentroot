// app-state.mjs — the read-only bridge between the workbench controller and the
// agent actions. The page sets window.__agentroot at the end of boot(); actions
// read it through this module so they never reach into private closures.
//
// stateVersion is monotonic. It increases whenever the controller reports a new
// version, whenever the observable workbench shape changes, or when an action
// calls bumpStateVersion() after a change the signature cannot see.

import { buildTopologyGraph } from "./graph-layout.mjs";

let stateVersion = 0;
let lastSignature = "";
let lastController = null;

function controller() {
  const win = typeof window !== "undefined" ? window : null;
  if (win?.__agentroot) return win.__agentroot;
  return globalThis.__agentroot || null;
}

function selectedReportOf(ctrl) {
  if (!ctrl) return null;
  try {
    if (typeof ctrl.selectedReport === "function") return ctrl.selectedReport();
  } catch (error) {
    return null;
  }
  const reports = Array.isArray(ctrl.state?.reports) ? ctrl.state.reports : [];
  return reports.find((report) => report?.id === ctrl.state?.selectedId) || null;
}

function signatureOf(ctrl) {
  if (!ctrl) return "";
  const state = ctrl.state || {};
  const reports = Array.isArray(state.reports) ? state.reports : [];
  return JSON.stringify({
    selectedId: state.selectedId || "",
    view: state.view || "",
    tab: state.tab || "",
    probe: state.probe?.status || "",
    target: state.probe?.target || "",
    compare: [state.compare?.leftId || "", state.compare?.rightId || ""],
    inspector: [state.inspector?.open === true, state.inspector?.kind || "", state.inspector?.nodeId || ""],
    reports: reports.map((report) => [
      report?.id || "",
      report?.targetUrl || report?.origin || "",
      report?.timestamp || "",
      report?.demo === true,
    ]),
  });
}

function observeVersion(ctrl) {
  const reported = Number(ctrl?.stateVersion);
  if (Number.isInteger(reported) && reported > stateVersion) stateVersion = reported;
  if (ctrl && (!Number.isInteger(ctrl.stateVersion) || ctrl.stateVersion < stateVersion)) {
    ctrl.stateVersion = stateVersion;
  }
  return stateVersion;
}

// The topology is always rebuilt from the report that is selected right now. Nothing
// here reads the rendered graph, so a snapshot can never describe an older report's nodes.
function topologyOf(report) {
  const empty = { nodes: [], edges: 0 };
  if (!report) return empty;
  let graph = null;
  try {
    graph = buildTopologyGraph(report);
  } catch (error) {
    return empty;
  }
  const nodes = Array.isArray(graph?.nodes) ? graph.nodes : [];
  return {
    nodes: nodes.map((node) => ({
      id: node?.id || "",
      kind: node?.kind || "",
      riskTier: node?.riskTier || "",
      label: node?.label || "",
      subtitle: node?.subtitle || "",
    })),
    edges: Array.isArray(graph?.edges) ? graph.edges.length : 0,
  };
}

function reportSummary(report) {
  if (!report) return null;
  const findings = Array.isArray(report.findings) ? report.findings : [];
  return {
    id: report.id || "",
    label: report.targetUrl || report.origin || report.networkName || "Saved probe",
    targetUrl: report.targetUrl || report.origin || "",
    networkName: report.networkName || "",
    frontMan: report.frontMan || "",
    timestamp: report.timestamp || "",
    demo: report.demo === true,
    findings: {
      errors: findings.filter((finding) => finding?.severity === "error").length,
      warnings: findings.filter((finding) => finding?.severity === "warn").length,
      notes: findings.filter((finding) => finding?.severity === "info").length,
    },
  };
}

/**
 * Increase the shared version, and tell the page's controller about it.
 *
 * :return: The new, larger version.
 */
export function bumpStateVersion() {
  const ctrl = controller();
  stateVersion = observeVersion(ctrl) + 1;
  if (ctrl) ctrl.stateVersion = stateVersion;
  lastController = ctrl;
  lastSignature = signatureOf(ctrl);
  return stateVersion;
}

/**
 * Read a plain-JSON snapshot of the workbench.
 *
 * The snapshot never contains live arrays or DOM nodes. Calling it twice without a
 * visible change returns the same stateVersion; any change in the selected report,
 * the report list, the tab, the view, the compare pair or the inspector bumps it.
 *
 * :return: The snapshot, with available false when the workbench has not booted.
 */
export function getAppState() {
  const ctrl = controller();
  if (!ctrl) {
    return {
      available: false,
      stateVersion,
      activeTarget: "",
      activeTab: "",
      view: "",
      reportCount: 0,
      savedProbes: [],
      selected: null,
      topology: { nodes: [], edges: 0 },
      conformance: null,
      counts: { errors: 0, warnings: 0, notes: 0 },
      compare: { leftId: "", rightId: "" },
      inspector: { open: false, kind: "", nodeId: "" },
      fix: { host: "cloudflare-pages", origin: "" },
    };
  }

  const signature = signatureOf(ctrl);
  observeVersion(ctrl);
  if (signature !== lastSignature || ctrl !== lastController) {
    lastController = ctrl;
    lastSignature = signature;
    stateVersion += 1;
    ctrl.stateVersion = stateVersion;
  }

  const state = ctrl.state || {};
  const reports = Array.isArray(state.reports) ? state.reports : [];
  const report = selectedReportOf(ctrl);
  const conformance = report?.kpis?.conformance || null;
  const findings = Array.isArray(report?.findings) ? report.findings : [];

  return {
    available: true,
    stateVersion,
    activeTarget: report?.targetUrl || report?.origin || state.probe?.target || "",
    activeTab: state.tab || "",
    view: state.view || "",
    reportCount: reports.length,
    savedProbes: reports.map(reportSummary),
    selected: reportSummary(report),
    topology: topologyOf(report),
    conformance: conformance
      ? {
          status: conformance.status || "",
          passed: Number(conformance.passed) || 0,
          failed: Number(conformance.failed) || 0,
          skipped: Number(conformance.skipped) || 0,
          total: Number(conformance.total) || 0,
          corsHeaderOk: conformance.corsHeaderOk === true,
          validateErrors: Number(conformance.validateErrors) || 0,
        }
      : null,
    counts: {
      errors: findings.filter((finding) => finding?.severity === "error").length,
      warnings: findings.filter((finding) => finding?.severity === "warn").length,
      notes: findings.filter((finding) => finding?.severity === "info").length,
    },
    compare: {
      leftId: state.compare?.leftId || "",
      rightId: state.compare?.rightId || "",
    },
    inspector: {
      open: state.inspector?.open === true,
      kind: state.inspector?.kind || "",
      nodeId: state.inspector?.nodeId || "",
    },
    fix: {
      host: state.fix?.host || "cloudflare-pages",
      origin: state.fix?.origin || "",
    },
  };
}
