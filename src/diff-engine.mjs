// diff-engine.mjs — deterministic comparison of two ProbeReports.
// Pure data in, pure data out: no DOM, no fetch, no timestamps.

const TIER_RANK = { read: 0, write: 1, irreversible: 2 };
const SECURITY_PATHS = new Set([
  "llm_router.base_url",
  "peer_policy.mode",
  "allowed_peers",
  "demo_mode",
  "actions.bridge",
  "actions.agentTools",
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

function getPath(value, path) {
  let current = value;
  for (const segment of path.split(".")) {
    if (current === null || current === undefined) return { exists: false, value: undefined };
    if (Array.isArray(current)) {
      const index = Number(segment);
      if (!Number.isInteger(index) || index < 0 || index >= current.length) {
        return { exists: false, value: undefined };
      }
      current = current[index];
    } else if (isObject(current)) {
      if (!Object.prototype.hasOwnProperty.call(current, segment)) {
        return { exists: false, value: undefined };
      }
      current = current[segment];
    } else {
      return { exists: false, value: undefined };
    }
  }
  return { exists: true, value: current };
}

function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (isObject(value)) {
    const out = {};
    for (const key of Object.keys(value).sort()) out[key] = stable(value[key]);
    return out;
  }
  return value;
}

function sameValue(left, right) {
  return JSON.stringify(stable(left)) === JSON.stringify(stable(right));
}

function reportLabel(report) {
  const origin = asString(report?.origin);
  if (origin) return origin;
  const manifestUrl = asString(report?.manifestUrl);
  if (manifestUrl) return manifestUrl;
  return asString(report?.networkName) || "Unlabeled report";
}

function normalizeOrigin(value) {
  if (typeof value !== "string" || !value.trim()) return "";
  try {
    const url = new URL(value);
    if (url.protocol !== "http:" && url.protocol !== "https:") return "";
    return url.origin;
  } catch {
    return value.replace(/\/+$/, "");
  }
}

function refUrl(ref) {
  if (typeof ref === "string") return ref;
  if (isObject(ref)) return asString(ref.url);
  return "";
}

function agentMap(report) {
  const network = isObject(report?.artifacts?.network) ? report.artifacts.network : null;
  const map = new Map();
  const networkModel = asString(network?.llm_config?.model_name);
  for (const spec of toArray(network?.tools)) {
    if (!isObject(spec) || !asString(spec.name)) continue;
    map.set(asString(spec.name), {
      name: asString(spec.name),
      tools: toArray(spec.tools).map(refUrl).filter(Boolean).sort(),
      model: asString(spec.llm_config?.model_name) || networkModel,
    });
  }
  return map;
}

function actionEffects(report) {
  return isObject(report?.actionEffects) ? report.actionEffects : {};
}

function peerSet(report) {
  const manifest = isObject(report?.artifacts?.manifest) ? report.artifacts.manifest : null;
  const allowed = new Set(
    toArray(manifest?.allowed_peers).map(normalizeOrigin).filter(Boolean),
  );
  const observed = new Set(
    toArray(report?.validation?.externals).map((ref) => normalizeOrigin(refUrl(ref))).filter(Boolean),
  );
  return { allowed, observed };
}

function manifestSection(leftReport, rightReport) {
  const paths = [
    "protocol_name",
    "brand.name",
    "networks.0.name",
    "networks.0.hocon",
    "llm_router.base_url",
    "llm_router.byok_router",
    "llm_router.mock",
    "llm_router.publisher_funded",
    "peer_policy.mode",
    "allowed_peers",
    "actions.bridge",
    "actions.agentTools",
    "demo_mode",
  ];
  const leftManifest = isObject(leftReport?.artifacts?.manifest) ? leftReport.artifacts.manifest : null;
  const rightManifest = isObject(rightReport?.artifacts?.manifest) ? rightReport.artifacts.manifest : null;

  const rows = [];
  for (const path of paths) {
    const left = getPath(leftManifest, path);
    const right = getPath(rightManifest, path);
    if (!left.exists && !right.exists) continue;

    let status;
    if (!left.exists) status = "added";
    else if (!right.exists) status = "removed";
    else if (!sameValue(left.value, right.value)) status = "changed";
    else status = "same";

    const severity =
      status === "same" ? "info" : SECURITY_PATHS.has(path) ? "error" : "warn";
    rows.push({
      path,
      status,
      left: left.exists ? left.value : null,
      right: right.exists ? right.value : null,
      severity,
    });
  }
  return rows;
}

function agentsSection(leftReport, rightReport) {
  const left = agentMap(leftReport);
  const right = agentMap(rightReport);
  const names = [...new Set([...left.keys(), ...right.keys()])].sort();
  return names.map((name) => {
    const leftAgent = left.get(name);
    const rightAgent = right.get(name);
    const leftTools = leftAgent?.tools || [];
    const rightTools = rightAgent?.tools || [];
    const modelChanged = !!leftAgent && !!rightAgent && leftAgent.model !== rightAgent.model;
    let status;
    if (!leftAgent) status = "added";
    else if (!rightAgent) status = "removed";
    else if (modelChanged || !sameValue(leftTools, rightTools)) status = "changed";
    else status = "same";
    return { name, status, leftTools, rightTools, modelChanged };
  });
}

function actionsSection(leftReport, rightReport) {
  const left = actionEffects(leftReport);
  const right = actionEffects(rightReport);
  const names = [...new Set([...Object.keys(left), ...Object.keys(right)])].sort();
  return names.map((name) => {
    const leftEffect = left[name] || null;
    const rightEffect = right[name] || null;
    let status;
    if (!leftEffect) status = "added";
    else if (!rightEffect) status = "removed";
    else if (leftEffect !== rightEffect) status = "changed";
    else status = "same";
    const leftRank = TIER_RANK[leftEffect || "read"] ?? 0;
    const rightRank = rightEffect ? TIER_RANK[rightEffect] ?? 0 : -1;
    const escalated = !!rightEffect && rightRank > leftRank;
    return { name, status, leftEffect, rightEffect, escalated };
  });
}

function peersSection(leftReport, rightReport) {
  const left = peerSet(leftReport);
  const right = peerSet(rightReport);
  const origins = [
    ...new Set([...left.allowed, ...left.observed, ...right.allowed, ...right.observed]),
  ].sort();
  return origins.map((origin) => {
    const inLeft = left.allowed.has(origin) || left.observed.has(origin);
    const inRight = right.allowed.has(origin) || right.observed.has(origin);
    const inLeftAllowed = left.allowed.has(origin);
    const inRightAllowed = right.allowed.has(origin);
    let status;
    if (!inLeft && inRight) status = "added";
    else if (inLeft && !inRight) status = "removed";
    else if (inLeftAllowed !== inRightAllowed) status = "changed";
    else status = "same";
    return { origin, status, inLeftAllowed, inRightAllowed };
  });
}

function findingKey(finding) {
  return `${finding?.code || ""}|${finding?.path || ""}|${finding?.detail || ""}`;
}

function slimFinding(finding) {
  return {
    code: asString(finding?.code),
    severity: asString(finding?.severity) || "info",
    path: asString(finding?.path),
    title: asString(finding?.title),
    detail: asString(finding?.detail),
  };
}

function findingsSection(leftReport, rightReport) {
  const left = new Map(toArray(leftReport?.findings).map((finding) => [findingKey(finding), slimFinding(finding)]));
  const right = new Map(toArray(rightReport?.findings).map((finding) => [findingKey(finding), slimFinding(finding)]));

  const resolved = [...left.entries()]
    .filter(([key]) => !right.has(key))
    .map(([, finding]) => finding)
    .sort((a, b) => findingKey(a).localeCompare(findingKey(b)));
  const introduced = [...right.entries()]
    .filter(([key]) => !left.has(key))
    .map(([, finding]) => finding)
    .sort((a, b) => findingKey(a).localeCompare(findingKey(b)));
  const persistent = [...left.entries()]
    .filter(([key]) => right.has(key))
    .map(([, finding]) => finding)
    .sort((a, b) => findingKey(a).localeCompare(findingKey(b)));

  return { resolved, introduced, persistent };
}

/**
 * Compare two ProbeReports. `mode` is passed through for the UI's label
 * ("sites" for two live probes, "reports" for pasted JSON).
 */
export function computeSiteDiff(leftReport, rightReport, { mode = "sites" } = {}) {
  const left = isObject(leftReport) ? leftReport : {};
  const right = isObject(rightReport) ? rightReport : {};

  const manifest = manifestSection(left, right);
  const agents = agentsSection(left, right);
  const actions = actionsSection(left, right);
  const peers = peersSection(left, right);
  const findings = findingsSection(left, right);

  const count = (rows, status) => rows.filter((row) => row.status === status).length;
  const added =
    count(manifest, "added") + count(agents, "added") + count(actions, "added") + count(peers, "added");
  const removed =
    count(manifest, "removed") + count(agents, "removed") + count(actions, "removed") + count(peers, "removed");
  const changed =
    count(manifest, "changed") + count(agents, "changed") + count(actions, "changed") + count(peers, "changed");
  const riskEscalations = actions.filter((action) => action.escalated).length;
  const peerChanges = peers.filter((peer) => peer.status !== "same").length;

  return {
    mode,
    leftLabel: reportLabel(left),
    rightLabel: reportLabel(right),
    summary: { added, removed, changed, riskEscalations, peerChanges },
    sections: { manifest, agents, actions, peers, findings },
  };
}
