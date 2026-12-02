// format.mjs — pure presentation helpers shared by every view.

const ACRONYMS = new Map([
  ["mcp", "MCP"],
  ["url", "URL"],
  ["urls", "URLs"],
  ["api", "API"],
  ["id", "ID"],
  ["ids", "IDs"],
  ["llm", "LLM"],
  ["kpi", "KPI"],
  ["http", "HTTP"],
  ["https", "HTTPS"],
  ["json", "JSON"],
  ["ui", "UI"],
  ["ai", "AI"],
  ["cors", "CORS"],
  ["sly", "Sly"],
  ["hocon", "HOCON"],
  ["nsdeploy", "NSDeploy"],
]);

export function humanize(value) {
  const text = String(value ?? "")
    .replace(/^website_/i, "")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .trim();
  if (!text) return "Untitled";
  return text
    .split(/\s+/)
    .map((word) => {
      const lower = word.toLowerCase();
      if (ACRONYMS.has(lower)) return ACRONYMS.get(lower);
      return lower.charAt(0).toUpperCase() + lower.slice(1);
    })
    .join(" ");
}

export function plural(count, singular, pluralWord = `${singular}s`) {
  return `${count} ${count === 1 ? singular : pluralWord}`;
}

export function truncate(value, max = 32) {
  const text = String(value ?? "");
  if (text.length <= max) return text;
  return `${text.slice(0, Math.max(1, max - 1))}…`;
}

const relativeFormatter = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });

export function relativeTime(isoValue) {
  const parsed = Date.parse(String(isoValue || ""));
  if (!Number.isFinite(parsed)) return "Unknown time";
  const deltaSeconds = Math.round((parsed - Date.now()) / 1000);
  const abs = Math.abs(deltaSeconds);
  if (abs < 45) return "just now";
  if (abs < 3600) return relativeFormatter.format(Math.round(deltaSeconds / 60), "minute");
  if (abs < 86400) return relativeFormatter.format(Math.round(deltaSeconds / 3600), "hour");
  if (abs < 86400 * 30) return relativeFormatter.format(Math.round(deltaSeconds / 86400), "day");
  if (abs < 86400 * 365) return relativeFormatter.format(Math.round(deltaSeconds / (86400 * 30)), "month");
  return relativeFormatter.format(Math.round(deltaSeconds / (86400 * 365)), "year");
}

const timestampFormatter = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

export function formatTimestamp(isoValue) {
  const parsed = Date.parse(String(isoValue || ""));
  if (!Number.isFinite(parsed)) return "Unknown";
  return timestampFormatter.format(parsed);
}

export function hostOf(url) {
  const value = String(url || "");
  if (value.startsWith("offline://")) return "offline bundle";
  try {
    const parsed = new URL(value);
    const path = parsed.pathname.replace(/\/+$/, "");
    return path && path !== "/" ? `${parsed.host}${path}` : parsed.host;
  } catch {
    return value || "Unknown target";
  }
}

export function reportLabel(report) {
  if (!report) return "No report";
  if (report.offline || report.origin === "offline") return "Offline bundle";
  return String(report.origin || report.manifestUrl || report.networkName || "Unlabeled report");
}

export function reportOptionLabel(report) {
  if (!report) return "No report";
  return `${reportLabel(report)} · ${relativeTime(report.timestamp)}`;
}

export function findingKey(finding) {
  return `${finding?.code || ""}|${finding?.path || ""}|${finding?.detail || ""}`;
}

export function severityKind(severity) {
  if (severity === "error") return "danger";
  if (severity === "warn" || severity === "warning") return "warning";
  return "info";
}

export function severityLabel(severity) {
  if (severity === "error") return "Error";
  if (severity === "warn" || severity === "warning") return "Warning";
  return "Note";
}

export function conformanceKind(status) {
  if (status === "pass") return "success";
  if (status === "warn") return "warning";
  if (status === "fail") return "danger";
  return "neutral";
}

export function conformanceLabel(status) {
  if (status === "pass") return "Conformant";
  if (status === "warn") return "Needs review";
  if (status === "fail") return "Non-conformant";
  return "Not evaluated";
}

export function checkKind(status) {
  if (status === "pass") return "success";
  if (status === "fail") return "danger";
  return "neutral";
}

export function checkLabel(status) {
  if (status === "pass") return "Pass";
  if (status === "fail") return "Fail";
  return "Skipped";
}

export function effectKind(effect) {
  if (effect === "read") return "info";
  if (effect === "write") return "warning";
  if (effect === "irreversible") return "danger";
  return "neutral";
}

export function effectLabel(effect) {
  if (effect === "read") return "Read";
  if (effect === "write") return "Write";
  if (effect === "irreversible") return "Irreversible";
  return "Unknown";
}

export function formatValue(value) {
  if (value === null || value === undefined) return "—";
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number") return String(value);
  if (typeof value === "string") return value === "" ? "(empty)" : value;
  if (Array.isArray(value)) {
    if (value.length === 0) return "[]";
    if (value.every((item) => typeof item !== "object" || item === null)) {
      return value.map((item) => String(item)).join(", ");
    }
    return JSON.stringify(value);
  }
  try {
    return JSON.stringify(value);
  } catch (error) {
    return String(value);
  }
}

export function statusCounts(report) {
  const findings = Array.isArray(report?.findings) ? report.findings : [];
  return {
    errors: findings.filter((finding) => finding.severity === "error").length,
    warnings: findings.filter((finding) => finding.severity === "warn").length,
    notes: findings.filter((finding) => finding.severity === "info").length,
  };
}

export function reportStatus(report) {
  const status = report?.kpis?.conformance?.status || "warn";
  return { kind: conformanceKind(status), label: conformanceLabel(status) };
}

const HEALTH_CATEGORIES = [
  {
    id: "discovery",
    label: "Discovery",
    checks: ["manifest-fetch", "manifest-json", "manifest-root", "network-fetch", "network-validate", "front-man"],
    findings: new Set([
      "MANIFEST_NOT_FOUND",
      "MANIFEST_INVALID_JSON",
      "MANIFEST_SUBPATH_ONLY",
      "NETWORK_NOT_FOUND",
      "NETWORK_INVALID",
      "VALIDATE_NETWORK_ERROR",
      "FETCH_UNAVAILABLE",
      "TARGET_INVALID",
      "PROBE_ABORTED",
    ]),
  },
  {
    id: "headers",
    label: "Headers/CORS",
    checks: ["manifest-cors"],
    findings: new Set(["MANIFEST_CORS_BLOCKED"]),
  },
  {
    id: "actions",
    label: "Actions",
    checks: ["bridge"],
    findings: new Set([
      "BRIDGE_MISSING",
      "BRIDGE_FRAME_BLOCKED",
      "BRIDGE_WILDCARD_WRITE",
      "LLM_ROUTER_V1_PATH",
      "DEMO_MODE_ENABLED",
    ]),
  },
  {
    id: "federation",
    label: "Federation",
    checks: ["peer-policy"],
    findings: new Set(["PEER_POLICY_OPEN", "ALLOWED_PEERS_DRIFT"]),
  },
];

function findingPenalty(findings, codes) {
  let penalty = 0;
  for (const finding of findings) {
    if (!codes.has(finding?.code)) continue;
    if (finding.severity === "error") penalty += 10;
    else if (finding.severity === "warn") penalty += 4;
    else penalty += 1;
  }
  return Math.min(40, penalty);
}

/**
 * A 0-100 health score from evaluated checks plus a bounded finding penalty.
 */
export function reportHealth(report) {
  const checks = report?.checks || {};
  const passed = Number(checks.passed) || 0;
  const failed = Number(checks.failed) || 0;
  const evaluated = passed + failed;
  const checkScore = evaluated > 0 ? (passed / evaluated) * 100 : 100;
  const findings = Array.isArray(report?.findings) ? report.findings : [];
  const errors = findings.filter((finding) => finding.severity === "error").length;
  const warnings = findings.filter((finding) => finding.severity === "warn").length;
  const notes = findings.filter((finding) => finding.severity === "info").length;
  const penalty = Math.min(20, errors * 3 + warnings + Math.floor(notes * 0.25));
  return Math.max(0, Math.min(100, Math.round(checkScore - penalty)));
}

export function healthTone(score) {
  if (score >= 85) return "success";
  if (score >= 60) return "warning";
  return "danger";
}

/**
 * Four category meters derived from the probe's checks and findings.
 */
export function reportHealthCategories(report) {
  const items = Array.isArray(report?.checks?.items) ? report.checks.items : [];
  const byId = new Map(items.map((item) => [item.id, item]));
  const findings = Array.isArray(report?.findings) ? report.findings : [];

  return HEALTH_CATEGORIES.map((category) => {
    const matched = category.checks.map((id) => byId.get(id)).filter(Boolean);
    const evaluated = matched.filter((item) => item.status !== "skip");
    const passed = evaluated.filter((item) => item.status === "pass").length;
    const failed = evaluated.filter((item) => item.status === "fail").length;
    const base = evaluated.length > 0 ? (passed / evaluated.length) * 100 : 100;
    const score = Math.max(0, Math.min(100, Math.round(base - findingPenalty(findings, category.findings))));
    return {
      id: category.id,
      label: category.label,
      score,
      passed,
      failed,
      skipped: category.checks.length - evaluated.length,
      total: category.checks.length,
    };
  });
}
