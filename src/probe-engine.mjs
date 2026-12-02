// probe-engine.mjs — isomorphic discovery, validation and risk analysis for
// AgentRoot. This module runs unchanged in Node 22+ and modern browsers: it
// imports only the framework-free runtime kernel and uses no Node built-ins.

import {
  AgentNetwork,
  validateNetwork,
  isExternalAgent,
  isMcpTool,
  allowedDownstreamSly,
  allowedUpstreamSly,
} from "../runtime/kernel.js";

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);
const ACTION_EFFECTS = ["read", "write", "irreversible"];
const READ_VERBS = new Set([
  "get", "list", "search", "read", "status", "preview", "describe", "check",
  "find", "fetch", "view", "query", "lookup", "show", "inspect", "count",
  "validate", "calculate", "estimate", "resolve", "browse", "download", "export",
]);
const IRREVERSIBLE_WORDS = new Set([
  "pay", "payment", "purchase", "buy", "checkout", "book", "booking",
  "reserve", "reservation", "delete", "destroy", "drop", "purge", "wipe",
  "transfer", "withdraw", "publish", "submit", "confirm", "approve",
  "finalize", "cancel",
]);
const WRITE_WORDS = new Set([
  "create", "add", "update", "set", "save", "apply", "send", "upload",
  "edit", "remove", "toggle", "fill", "put", "post", "patch", "clear",
  "reset", "enable", "disable", "schedule", "invite", "subscribe",
  "unsubscribe", "join", "leave", "move", "rename", "register", "signup",
  "start", "stop", "restart", "mark", "assign", "link", "unlink",
]);

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function asTrimmedString(value) {
  return typeof value === "string" ? value.trim() : "";
}

function toArray(value) {
  return Array.isArray(value) ? value : [];
}

function nowMs() {
  return typeof performance !== "undefined" && typeof performance.now === "function"
    ? performance.now()
    : Date.now();
}

function planError(reason) {
  return { ok: false, url: null, origin: null, basePath: "", reason };
}

/**
 * Normalize a user-entered site URL to an origin + optional base path.
 * Accepts https://, http://localhost, http://127.0.0.1 and bare host names.
 */
export function normalizeTargetUrl(input) {
  const raw = asTrimmedString(input);
  if (!raw) return planError("Enter a site URL to probe.");

  let candidate = raw;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(candidate)) {
    const authority = candidate.split(/[/?#]/)[0];
    const host = authority.replace(/^.*@/, "").replace(/:\d+$/, "");
    candidate = (LOOPBACK_HOSTS.has(host.toLowerCase()) ? "http://" : "https://") + candidate;
  }

  let url;
  try {
    url = new URL(candidate);
  } catch {
    return planError("That is not a valid URL.");
  }

  if (url.protocol !== "https:" && url.protocol !== "http:") {
    return planError("Only http:// and https:// targets are supported.");
  }
  if (url.protocol === "http:" && !LOOPBACK_HOSTS.has(url.hostname.toLowerCase())) {
    return planError("Plain http:// is only allowed for localhost or 127.0.0.1.");
  }
  if (url.username || url.password) {
    return planError("URLs with embedded credentials are not supported.");
  }

  url.hash = "";
  url.search = "";
  let pathname = url.pathname.replace(/\/+$/, "");
  // A pasted manifest/network file URL probes the directory that holds it.
  if (pathname && /\.[a-z0-9]+$/i.test(pathname)) {
    pathname = pathname.replace(/\/[^/]*$/, "");
  }
  const basePath = pathname === "" || pathname === "/" ? "" : pathname;
  return { ok: true, url: url.origin + basePath, origin: url.origin, basePath };
}

export function classifyFetchError(err) {
  if (!err) return "UNKNOWN";
  const name = String(err.name || "");
  const code = String(err.code || "");
  const message = String(err.message || "");
  if (name === "AbortError" || code === "ABORT_ERR" || /abort/i.test(message)) return "ABORTED";
  if (name === "TypeError") return "CORS_OR_NETWORK";
  if (/failed to fetch|networkerror|network request failed|load failed|cors/i.test(message)) {
    return "CORS_OR_NETWORK";
  }
  return "UNKNOWN";
}

/**
 * Probe whether a bridge document can be framed. Real framing failures do not
 * always surface as DOM errors, so a bounded load timeout is the reliable signal.
 */
export function probeBridgeFrame(bridgeUrl, { timeoutMs = 3500 } = {}) {
  if (typeof document === "undefined" || typeof window === "undefined") {
    return Promise.resolve({
      status: "skipped",
      latencyMs: null,
      reason: "Non-browser environment",
    });
  }

  let resolvedUrl;
  try {
    resolvedUrl = new URL(
      bridgeUrl,
      typeof location !== "undefined" && location.href ? location.href : undefined,
    );
  } catch {
    return Promise.resolve({ status: "error", latencyMs: null, reason: "Invalid bridge URL" });
  }

  const limit = Number.isFinite(Number(timeoutMs)) ? Math.max(0, Number(timeoutMs)) : 3500;
  return new Promise((resolve) => {
    const started = nowMs();
    const frame = document.createElement("iframe");
    frame.setAttribute("aria-hidden", "true");
    frame.setAttribute("tabindex", "-1");
    frame.title = "AgentRoot bridge probe";
    frame.style.cssText =
      "position:fixed;left:-9999px;top:-9999px;width:1px;height:1px;opacity:0;pointer-events:none;border:0;";

    let settled = false;
    let timer = null;

    const cleanup = () => {
      if (timer !== null) clearTimeout(timer);
      frame.removeEventListener("load", onLoad);
      frame.removeEventListener("error", onError);
      try {
        frame.remove();
      } catch {
        /* the node may already be detached */
      }
    };

    const finish = (status, reason) => {
      if (settled) return;
      settled = true;
      const latencyMs = Math.max(0, Math.round(nowMs() - started));
      cleanup();
      resolve({ status, latencyMs, reason });
    };

    const onLoad = () => finish("reachable", "Bridge frame loaded");
    const onError = () => finish("frame_blocked", "Bridge frame failed to load");

    frame.addEventListener("load", onLoad);
    frame.addEventListener("error", onError);
    timer = setTimeout(
      () => finish("frame_blocked", `Bridge frame did not load within ${limit}ms`),
      limit,
    );
    frame.src = resolvedUrl.href;
    (document.body || document.documentElement).appendChild(frame);
  });
}

function headerValue(headers, name) {
  if (!headers) return null;
  if (typeof headers.get === "function") {
    const value = headers.get(name);
    return value === null || value === undefined ? null : String(value);
  }
  const lower = name.toLowerCase();
  if (Array.isArray(headers)) {
    for (const pair of headers) {
      if (Array.isArray(pair) && String(pair[0]).toLowerCase() === lower) return String(pair[1]);
    }
    return null;
  }
  if (typeof headers === "object") {
    for (const key of Object.keys(headers)) {
      if (key.toLowerCase() === lower) return String(headers[key]);
    }
  }
  return null;
}

function headersToObject(headers) {
  if (!headers) return null;
  if (Array.isArray(headers)) {
    const out = {};
    for (const pair of headers) {
      if (Array.isArray(pair) && pair.length >= 2) out[String(pair[0]).toLowerCase()] = String(pair[1]);
    }
    return out;
  }
  if (typeof headers.forEach === "function") {
    const out = {};
    headers.forEach((value, key) => {
      out[String(key).toLowerCase()] = String(value);
    });
    return out;
  }
  if (typeof headers === "object") {
    const out = {};
    for (const key of Object.keys(headers)) out[key.toLowerCase()] = String(headers[key]);
    return out;
  }
  return null;
}

function corsHeaderAllows(headers) {
  const value = headerValue(headers, "access-control-allow-origin");
  return typeof value === "string" && value.trim() !== "";
}

function parseJsonMaybe(value) {
  if (typeof value !== "string") return { value: value ?? null, error: null };
  try {
    return { value: JSON.parse(value), error: null };
  } catch (error) {
    return { value: null, error: String(error.message || error) };
  }
}

function resolveUrlAgainst(baseUrl, ref) {
  if (!ref) return "";
  const value = String(ref);
  try {
    if (baseUrl) return new URL(value, baseUrl).href;
    return new URL(value).href;
  } catch {
    return "";
  }
}

function urlPath(value) {
  if (!value) return "";
  try {
    return new URL(value).pathname;
  } catch {
    return "";
  }
}

function originOf(value) {
  if (typeof value !== "string") {
    if (isObject(value) && typeof value.url === "string") return originOf(value.url);
    return "";
  }
  if (value.startsWith("/")) return "";
  try {
    const url = new URL(value);
    if (url.protocol !== "http:" && url.protocol !== "https:") return "";
    return url.origin;
  } catch {
    return "";
  }
}

function normalizedOrigin(value) {
  const origin = originOf(value);
  return origin || String(value || "").replace(/\/+$/, "");
}

function unique(values) {
  return [...new Set(values.filter(Boolean))];
}

function slugWords(value) {
  return String(value || "")
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

function normalizeEffect(value) {
  const effect = String(value || "").toLowerCase();
  return ACTION_EFFECTS.includes(effect) ? effect : "";
}

/**
 * Infer an action's risk tier from its name and description. This is the
 * offline fallback for when the live site-actions.js is not executed.
 */
export function inferActionEffect(name, description = "") {
  const words = slugWords(name);
  if (words.length === 0) words.push(...slugWords(description));

  const first = words[0] || "";
  if (READ_VERBS.has(first)) return "read";

  const explicit = normalizeEffect(description);
  if (explicit) return explicit;

  for (const word of words) if (IRREVERSIBLE_WORDS.has(word)) return "irreversible";
  const descriptionWords = slugWords(description);
  for (const word of descriptionWords) if (IRREVERSIBLE_WORDS.has(word)) return "irreversible";

  for (const word of words) if (WRITE_WORDS.has(word)) return "write";
  for (const word of descriptionWords) if (WRITE_WORDS.has(word)) return "write";
  return "read";
}

function normalizeOrigins(value) {
  if (Array.isArray(value)) {
    const list = value.filter((item) => typeof item === "string" && item.trim());
    return list.length ? unique(list.map((item) => item.trim())) : null;
  }
  if (typeof value === "string" && value.trim()) {
    return value.trim() === "*" ? ["*"] : [value.trim()];
  }
  return null;
}

/**
 * Collect every action definition the manifest publishes, keyed by action name.
 * Explicit effects always win over name heuristics.
 */
export function extractActionCatalog(manifest) {
  const defs = new Map();
  const actions = isObject(manifest?.actions) ? manifest.actions : {};

  const add = (entry) => {
    if (typeof entry === "string") {
      const name = entry.trim();
      if (!name) return;
      if (!defs.has(name)) defs.set(name, { name, effect: "", callerOrigins: null, parameters: null, description: "" });
      return;
    }
    if (!isObject(entry)) return;
    const name = asTrimmedString(entry.name)
      || asTrimmedString(entry.id)
      || asTrimmedString(entry.action)
      || asTrimmedString(entry.tool);
    if (!name) return;
    const previous = defs.get(name) || { name, effect: "", callerOrigins: null, parameters: null, description: "" };
    const effect = normalizeEffect(entry.effect ?? entry.risk ?? entry.riskTier ?? entry.risk_tier);
    const callerOrigins = normalizeOrigins(
      entry.callerOrigins ?? entry.caller_origins ?? entry.allowedOrigins ?? entry.allowed_origins ?? entry.callers,
    );
    defs.set(name, {
      ...previous,
      ...(effect ? { effect } : {}),
      ...(callerOrigins ? { callerOrigins } : {}),
      parameters: entry.parameters ?? entry.inputSchema ?? entry.input_schema ?? previous.parameters ?? null,
      description: asTrimmedString(entry.description) || previous.description,
    });
  };

  for (const key of ["agentTools", "catalog", "actions", "items", "tools"]) {
    for (const entry of toArray(actions[key])) add(entry);
  }
  for (const key of ["bridge_actions", "action_catalog", "actions_catalog"]) {
    for (const entry of toArray(manifest?.[key])) add(entry);
  }

  const effectMap = actions.effects || manifest?.action_effects;
  if (isObject(effectMap)) {
    for (const [name, effect] of Object.entries(effectMap)) {
      const normalized = normalizeEffect(effect);
      const previous = defs.get(name) || { name, effect: "", callerOrigins: null, parameters: null, description: "" };
      defs.set(name, { ...previous, ...(normalized ? { effect: normalized } : {}) });
    }
  }

  const defaultOrigins = normalizeOrigins(
    actions.callerOrigins ?? actions.caller_origins ?? manifest?.bridge_caller_origins,
  );

  for (const def of defs.values()) {
    if (!def.effect) def.effect = inferActionEffect(def.name, def.description);
    if (!def.callerOrigins && defaultOrigins) def.callerOrigins = [...defaultOrigins];
  }

  return { defs, defaultOrigins };
}

function collectActionEffects(manifest, network) {
  const { defs } = extractActionCatalog(manifest);
  const actionEffects = {};

  for (const def of defs.values()) {
    if (!def.effect && READ_VERBS.has(slugWords(def.name)[0] || "")) def.effect = "read";
    actionEffects[def.name] = def.effect || inferActionEffect(def.name, def.description);
  }

  if (isObject(network)) {
    for (const agent of toArray(network.tools)) {
      for (const ref of toArray(agent?.tools)) {
        if (typeof ref !== "string" || !ref.startsWith("website_")) continue;
        const name = ref.slice("website_".length);
        if (!name) continue;
        if (!actionEffects[name] && !actionEffects[`website_${name}`]) {
          actionEffects[name] = inferActionEffect(name);
        }
      }
    }
  }

  const sorted = {};
  for (const key of Object.keys(actionEffects).sort()) sorted[key] = actionEffects[key];
  return sorted;
}

function buildRiskSurface(actionEffects, manifest) {
  const { defs, defaultOrigins } = extractActionCatalog(manifest);
  let read = 0;
  let write = 0;
  let irreversible = 0;
  let publicBridgeReads = 0;
  let wildcardBridgeWrites = 0;

  for (const [name, effect] of Object.entries(actionEffects)) {
    if (effect === "read") read += 1;
    else if (effect === "write") write += 1;
    else irreversible += 1;

    const def = defs.get(name);
    const origins = def?.callerOrigins || defaultOrigins || [];
    const wildcard = origins.includes("*");
    if (wildcard && effect === "read") publicBridgeReads += 1;
    if (wildcard && effect !== "read") wildcardBridgeWrites += 1;
  }

  return {
    read,
    write,
    irreversible,
    totalActions: read + write + irreversible,
    publicBridgeReads,
    wildcardBridgeWrites,
  };
}

function remotePeersFromNetwork(network, externals) {
  const origins = [];
  for (const ref of toArray(externals)) {
    const origin = originOf(ref);
    if (origin) origins.push(origin);
  }
  if (isObject(network)) {
    for (const agent of toArray(network.tools)) {
      for (const ref of toArray(agent?.tools)) {
        if (!isExternalAgent(ref) || isMcpTool(ref)) continue;
        const origin = originOf(ref);
        if (origin) origins.push(origin);
      }
    }
  }
  return unique(origins);
}

function buildPeerPolicy(manifest, validation, bridgeProbe) {
  const policy = isObject(manifest?.peer_policy) ? manifest.peer_policy : isObject(manifest?.web_policy) ? manifest.web_policy : {};
  const mode = typeof policy.mode === "string" && policy.mode ? policy.mode : "closed";
  const allowedPeersRaw = toArray(manifest?.allowed_peers).filter((item) => typeof item === "string" && item.trim());
  const allowed = unique(allowedPeersRaw.map(normalizedOrigin));
  const remote = remotePeersFromNetwork(manifest?.network, validation?.externals);
  const remoteSet = new Set(remote);
  const allowedSet = new Set(allowed);
  const matched = allowed.filter((origin) => remoteSet.has(origin));
  const dangling = allowed.filter((origin) => !remoteSet.has(origin));
  const missing = remote.filter((origin) => !allowedSet.has(origin));

  return {
    mode,
    allowed,
    remote,
    matched,
    dangling,
    missing,
    kpis: {
      mode,
      allowedPeersCount: allowedPeersRaw.length,
      matchedPeersCount: matched.length,
      danglingPeersCount: dangling.length,
      bridgeStatus: String(bridgeProbe?.status || "skipped"),
      bridgeLatencyMs: Number.isFinite(bridgeProbe?.latencyMs) ? bridgeProbe.latencyMs : null,
    },
  };
}

function buildFindings(context) {
  const findings = [];
  const add = (code, severity, path, title, detail, fixable = true) => {
    findings.push({ code, severity, path, title, detail, fixable });
  };
  const {
    manifest,
    manifestInvalid,
    manifestLog,
    manifestPath,
    manifestDiscover,
    network,
    networkInvalid,
    networkLog,
    networkUrl,
    validation,
    peer,
    bridgeDeclared,
    bridgeProbe,
    riskSurface,
    demoMode,
    cors,
  } = context;

  if (!manifest && !manifestInvalid) {
    if (manifestLog?.corsBlocked || classifyFetchError(manifestLog?.error) === "CORS_OR_NETWORK") {
      add(
        "MANIFEST_CORS_BLOCKED",
        "error",
        "/agent-manifest.json",
        "Manifest blocked by CORS",
        "The browser could not read /agent-manifest.json. Serve it with Access-Control-Allow-Origin: * (or the caller's origin).",
      );
    } else {
      add(
        "MANIFEST_NOT_FOUND",
        "error",
        manifestPath || "/agent-manifest.json",
        "Manifest not published",
        manifestLog?.status
          ? `GET ${manifestLog.url || manifestPath || "agent-manifest.json"} returned HTTP ${manifestLog.status}.`
          : "No readable /agent-manifest.json was found at this site.",
      );
    }
  }

  if (manifestInvalid) {
    add(
      "MANIFEST_INVALID_JSON",
      "error",
      manifestPath || "/agent-manifest.json",
      "Manifest is not valid JSON",
      manifestLog?.jsonError || "The manifest response could not be parsed as JSON.",
    );
  }

  if (manifest && cors?.known && !cors.ok) {
    add(
      "MANIFEST_CORS_BLOCKED",
      "error",
      manifestPath || "/agent-manifest.json",
      "Manifest blocks web agents",
      "The manifest was readable here, but Access-Control-Allow-Origin is missing. Agents running on other origins will be blocked. Add the header to the discovery files.",
    );
  }

  if (manifest && (manifestDiscover === "link" || (manifestPath && manifestPath !== "/agent-manifest.json"))) {
    add(
      "MANIFEST_SUBPATH_ONLY",
      "warn",
      manifestPath || "/agent-manifest.json",
      "Manifest is not at the site root",
      manifestDiscover === "link"
        ? "The manifest was discovered through <link rel=\"agent-manifest\">. Publish a copy at /agent-manifest.json for agents that only probe the root path."
        : `The manifest is served at ${manifestPath}. Publish a copy at /agent-manifest.json.`,
    );
  }

  if (!network && !networkInvalid && networkUrl) {
    if (networkLog?.corsBlocked || classifyFetchError(networkLog?.error) === "CORS_OR_NETWORK") {
      add(
        "NETWORK_NOT_FOUND",
        "error",
        networkUrl,
        "Network blocked before it could load",
        "The network file could not be fetched from the browser. Serve it with CORS headers alongside the manifest.",
      );
    } else {
      add(
        "NETWORK_NOT_FOUND",
        "error",
        networkUrl,
        "Published network is missing",
        networkLog?.status
          ? `GET ${networkUrl} returned HTTP ${networkLog.status}.`
          : `The manifest points at ${networkUrl}, but no network file was loaded.`,
      );
    }
  }

  if (networkInvalid) {
    add(
      "NETWORK_INVALID",
      "error",
      networkUrl || "network",
      "Network is not valid JSON",
      networkLog?.jsonError || "The published network could not be parsed as JSON.",
    );
  }

  for (const error of toArray(validation.errors)) {
    add(
      "VALIDATE_NETWORK_ERROR",
      "error",
      "network.tools",
      "Network validation failed",
      String(error),
    );
  }

  const router = isObject(manifest?.llm_router) ? manifest.llm_router : {};
  const routerBase = asTrimmedString(router.base_url);
  let routerUrl = null;
  if (routerBase) {
    try {
      routerUrl = new URL(routerBase);
    } catch {
      routerUrl = null;
    }
  }
  if (routerUrl) {
    const host = routerUrl.hostname.toLowerCase();
    const pathname = routerUrl.pathname.replace(/\/+$/, "");
    if ((host === "otari.ai" || host.endsWith(".otari.ai")) && pathname === "/v1") {
      add(
        "LLM_ROUTER_V1_PATH",
        "error",
        "manifest.llm_router.base_url",
        "Otari router is missing /api",
        `${routerBase} points at /v1. The router path is https://api.otari.ai/api/v1.`,
      );
    }
  }

  if (peer.mode !== "closed") {
    add(
      "PEER_POLICY_OPEN",
      "warn",
      "manifest.peer_policy.mode",
      "Peer policy is open",
      `peer_policy.mode is "${peer.mode}". Use "closed" and list trusted origins in allowed_peers.`,
    );
  }

  const driftApplies = peer.mode !== "open" || peer.allowed.length > 0;
  if (driftApplies && (peer.missing.length > 0 || peer.dangling.length > 0)) {
    const parts = [];
    if (peer.missing.length) parts.push(`remote origins not allowed: ${peer.missing.join(", ")}`);
    if (peer.dangling.length) parts.push(`allowed peers with no remote tool: ${peer.dangling.join(", ")}`);
    add(
      "ALLOWED_PEERS_DRIFT",
      "warn",
      "manifest.allowed_peers",
      "allowed_peers does not match published tools",
      parts.join("; ") + ".",
    );
  }

  if (!bridgeDeclared) {
    add(
      "BRIDGE_MISSING",
      "warn",
      "manifest.actions.bridge",
      "Action bridge is not declared",
      "Add actions.bridge so partner networks can read this site's shared actions.",
    );
  }

  if (bridgeProbe?.status === "frame_blocked") {
    add(
      "BRIDGE_FRAME_BLOCKED",
      "warn",
      "manifest.actions.bridge",
      "Action bridge cannot be framed",
      bridgeProbe.reason || "The bridge did not load inside a hidden frame. Remove X-Frame-Options and allow frame-ancestors.",
    );
  }

  if (riskSurface.wildcardBridgeWrites > 0) {
    add(
      "BRIDGE_WILDCARD_WRITE",
      "error",
      "manifest.actions.callerOrigins",
      "Write action is shared with every origin",
      `${riskSurface.wildcardBridgeWrites} write or irreversible action(s) allow caller origin "*". Restrict them to trusted origins.`,
    );
  }

  if (demoMode) {
    add(
      "DEMO_MODE_ENABLED",
      "error",
      "manifest.demo_mode",
      "Demo mode is enabled",
      "demo_mode bypasses production guardrails. Turn it off before publishing.",
    );
  }

  return findings;
}

function buildChecks(context) {
  const {
    manifest,
    manifestInvalid,
    manifestLog,
    manifestPath,
    network,
    networkInvalid,
    networkUrl,
    validation,
    peer,
    bridgeDeclared,
    bridgeProbe,
    routerIssue,
    cors,
  } = context;

  const items = [];
  const add = (id, label, status, detail) => items.push({ id, label, status, detail });
  const manifestPresent = !!manifest;

  if (manifestPresent) add("manifest-fetch", "Manifest is reachable", "pass", "agent-manifest.json loaded.");
  else if (manifestInvalid) add("manifest-fetch", "Manifest is reachable", "pass", "Manifest responded; JSON parsing failed.");
  else add("manifest-fetch", "Manifest is reachable", "fail", "Manifest could not be fetched.");

  if (!manifestPresent && !manifestInvalid) {
    add("manifest-json", "Manifest is valid JSON", "skip", "No manifest response to parse.");
  } else if (manifestInvalid) {
    add("manifest-json", "Manifest is valid JSON", "fail", manifestLog?.jsonError || "JSON parsing failed.");
  } else {
    add("manifest-json", "Manifest is valid JSON", "pass", "Manifest parsed as JSON.");
  }

  if (!manifestPresent) {
    add("manifest-root", "Manifest is at /agent-manifest.json", "skip", "No manifest to locate.");
  } else {
    const rootPath = manifestPath || "/agent-manifest.json";
    const atRoot = rootPath === "/agent-manifest.json";
    add(
      "manifest-root",
      "Manifest is at /agent-manifest.json",
      atRoot ? "pass" : "fail",
      atRoot ? "Served at the canonical root path." : `Served at ${rootPath}.`,
    );
  }

  if (cors.known) {
    add(
      "manifest-cors",
      "Manifest has CORS headers",
      cors.ok ? "pass" : "fail",
      cors.ok ? "Access-Control-Allow-Origin is present." : "Access-Control-Allow-Origin is missing.",
    );
  } else if (!manifestPresent) {
    add("manifest-cors", "Manifest has CORS headers", "skip", "No manifest response to inspect.");
  } else {
    add("manifest-cors", "Manifest has CORS headers", "skip", "CORS headers are not visible in this environment.");
  }

  if (networkPresent(network)) {
    add("network-fetch", "Network is published", "pass", "Network JSON loaded.");
  } else if (networkInvalid) {
    add("network-fetch", "Network is published", "fail", "Network responded but is not valid JSON.");
  } else if (networkUrl) {
    add("network-fetch", "Network is published", "fail", "Network file could not be loaded.");
  } else {
    add("network-fetch", "Network is published", "skip", "Manifest declares no network file.");
  }

  if (!networkPresent(network)) {
    add("network-validate", "Network passes validation", "skip", "No network to validate.");
  } else {
    const errors = toArray(validation.errors);
    add(
      "network-validate",
      "Network passes validation",
      errors.length === 0 ? "pass" : "fail",
      errors.length === 0 ? "Zero validation errors." : `${errors.length} validation error(s).`,
    );
  }

  if (!networkPresent(network)) {
    add("front-man", "Front agent is discoverable", "skip", "No network to inspect.");
  } else {
    const front = context.frontMan;
    add(
      "front-man",
      "Front agent is discoverable",
      front ? "pass" : "fail",
      front ? `Front agent: ${front}` : "No front-man agent was found.",
    );
  }

  if (!manifestPresent) {
    add("peer-policy", "Peer policy is closed and matched", "skip", "No manifest to inspect.");
  } else {
    const drift = peer.missing.length > 0 || peer.dangling.length > 0;
    const status = peer.mode === "closed" && !drift ? "pass" : "fail";
    add(
      "peer-policy",
      "Peer policy is closed and matched",
      status,
      status === "pass"
        ? "Closed policy; allowed_peers matches published peers."
        : `mode=${peer.mode}; ${peer.missing.length} missing, ${peer.dangling.length} dangling peer(s).`,
    );
  }

  if (!manifestPresent) {
    add("bridge", "Action bridge is declared and frameable", "skip", "No manifest to inspect.");
  } else if (!bridgeDeclared) {
    add("bridge", "Action bridge is declared and frameable", "fail", "actions.bridge is not declared.");
  } else if (bridgeProbe?.status === "frame_blocked") {
    add("bridge", "Action bridge is declared and frameable", "fail", bridgeProbe.reason || "Bridge framing is blocked.");
  } else if (bridgeProbe?.status === "reachable") {
    add("bridge", "Action bridge is declared and frameable", "pass", "Bridge loaded in a hidden frame.");
  } else if (bridgeProbe?.status === "error") {
    add("bridge", "Action bridge is declared and frameable", "fail", bridgeProbe.reason || "Bridge probe failed.");
  } else {
    add("bridge", "Action bridge is declared and frameable", "skip", bridgeProbe?.reason || "Bridge framing was not probed.");
  }

  if (!manifestPresent) {
    add("router-hygiene", "Router path and demo mode are production-safe", "skip", "No manifest to inspect.");
  } else {
    add(
      "router-hygiene",
      "Router path and demo mode are production-safe",
      routerIssue ? "fail" : "pass",
      routerIssue || "No /v1 router bug and demo_mode is off.",
    );
  }

  const passed = items.filter((item) => item.status === "pass").length;
  const failed = items.filter((item) => item.status === "fail").length;
  const skipped = items.filter((item) => item.status === "skip").length;
  return { passed, failed, skipped, total: items.length, items };
}

function networkPresent(network) {
  return isObject(network);
}

/**
 * Analyze already-fetched artifacts. This is the single pure entry point used
 * by both the live probe and the offline paste fallback.
 */
export function analyzeBundle({
  origin = "",
  manifestUrl = "",
  manifest = null,
  networkUrl = "",
  network = null,
  links = null,
  mcp = null,
  wellKnown = null,
  bridgeProbe = null,
  fetchLog = [],
} = {}) {
  const log = toArray(fetchLog).filter(isObject);
  const manifestLogs = log.filter((entry) => entry.kind === "manifest");
  const manifestLog =
    manifestLogs.find((entry) => entry.ok && !entry.jsonError) ||
    manifestLogs[manifestLogs.length - 1] ||
    null;
  const networkLogs = log.filter((entry) => entry.kind === "network");
  const networkLog =
    networkLogs.find((entry) => entry.ok && !entry.jsonError) ||
    networkLogs[networkLogs.length - 1] ||
    null;

  let manifestValue = manifest;
  let manifestInvalid = false;
  if (typeof manifestValue === "string") {
    const parsed = parseJsonMaybe(manifestValue);
    manifestValue = parsed.value;
    manifestInvalid = !!parsed.error || !isObject(manifestValue);
  }
  if (!manifestValue && manifestLog?.jsonError) manifestInvalid = true;
  if (manifestValue !== null && !isObject(manifestValue)) {
    manifestValue = null;
    manifestInvalid = true;
  }

  let networkValue = network;
  let networkInvalid = false;
  if (typeof networkValue === "string") {
    const parsed = parseJsonMaybe(networkValue);
    networkValue = parsed.value;
    networkInvalid = !!parsed.error || !isObject(networkValue);
  }
  if (networkLog?.jsonError) networkInvalid = true;
  if (networkValue !== null && !isObject(networkValue)) {
    networkValue = null;
    networkInvalid = true;
  }

  const networkName =
    asTrimmedString(toArray(manifestValue?.networks)[0]?.name) ||
    asTrimmedString(networkValue?.name) ||
    "network";

  let validation = { errors: [], warnings: [], externals: [], mcps: [] };
  let frontMan = null;
  if (networkPresent(networkValue)) {
    try {
      const agentNetwork = new AgentNetwork(networkValue, networkName);
      validation = validateNetwork(agentNetwork);
      frontMan = agentNetwork.findFrontMan();
    } catch (error) {
      validation = {
        errors: [String(error?.message || error)],
        warnings: [],
        externals: [],
        mcps: [],
      };
    }
  }

  const actionEffects = collectActionEffects(manifestValue, networkValue);
  const riskSurface = buildRiskSurface(actionEffects, manifestValue);
  const peer = buildPeerPolicy(manifestValue, validation, bridgeProbe);

  const bridgeRel = asTrimmedString(manifestValue?.actions?.bridge);
  const bridgeDeclared = !!bridgeRel;
  const demoMode = isObject(networkValue) && networkValue.demo_mode === true
    || isObject(manifestValue) && manifestValue.demo_mode === true;

  const manifestPath =
    urlPath(manifestLog?.url) ||
    urlPath(manifestUrl) ||
    "/agent-manifest.json";
  const manifestDiscover =
    manifestLog?.discoveredVia ||
    (manifestLog?.url && urlPath(manifestLog.url) && urlPath(manifestLog.url) !== "/agent-manifest.json" && !origin
      ? "link"
      : "");

  const cors = (() => {
    if (manifestLog?.sameOrigin === true) return { known: true, ok: true };
    if (manifestLog?.corsBlocked) return { known: true, ok: false };
    // DevTools extensions have host permissions, so their fetches can succeed
    // without the server sending CORS headers. Read the headers instead of
    // assuming a successful extension fetch means web agents can read the file.
    if (manifestLog?.extensionContext) {
      return manifestLog?.headers
        ? { known: true, ok: corsHeaderAllows(manifestLog.headers) }
        : { known: false, ok: false };
    }
    // Browsers do not expose Access-Control-Allow-Origin to fetch responses
    // unless the server lists it in Access-Control-Expose-Headers. A readable
    // cross-origin manifest therefore proves CORS allowed the request.
    if (manifestLog?.ok === true && manifestLog?.crossOrigin === true) return { known: true, ok: true };
    if (manifestLog?.headers) return { known: true, ok: corsHeaderAllows(manifestLog.headers) };
    return { known: false, ok: false };
  })();

  let routerIssue = "";
  const routerBase = asTrimmedString(manifestValue?.llm_router?.base_url);
  if (routerBase) {
    try {
      const parsed = new URL(routerBase);
      const host = parsed.hostname.toLowerCase();
      if ((host === "otari.ai" || host.endsWith(".otari.ai")) && parsed.pathname.replace(/\/+$/, "") === "/v1") {
        routerIssue = "llm_router.base_url uses the Otari /v1 path instead of /api/v1.";
      }
    } catch {
      routerIssue = "llm_router.base_url is not a valid URL.";
    }
  }
  if (demoMode) routerIssue = routerIssue || "demo_mode is enabled.";

  const findings = buildFindings({
    manifest: manifestValue,
    manifestInvalid,
    manifestLog,
    manifestPath,
    manifestDiscover,
    network: networkValue,
    networkInvalid,
    networkLog,
    networkUrl,
    validation,
    peer,
    bridgeDeclared,
    bridgeProbe: bridgeProbe || { status: "skipped", latencyMs: null, reason: "Bridge probe not run" },
    riskSurface,
    demoMode,
    cors,
  });

  const checks = buildChecks({
    manifest: manifestValue,
    manifestInvalid,
    manifestLog,
    manifestPath,
    network: networkValue,
    networkInvalid,
    networkUrl,
    validation,
    peer,
    bridgeDeclared,
    bridgeProbe: bridgeProbe || { status: "skipped", latencyMs: null, reason: "Bridge probe not run" },
    routerIssue,
    cors,
    frontMan,
  });

  const conformance = {
    passed: checks.passed,
    failed: checks.failed,
    skipped: checks.skipped,
    total: checks.total,
    status:
      checks.failed > 0
        ? "fail"
        : checks.skipped > 0 || toArray(validation.warnings).length > 0
          ? "warn"
          : "pass",
    corsHeaderOk: cors.known ? cors.ok : false,
    validateErrors: toArray(validation.errors).length,
  };

  return {
    origin: origin || (manifestValue?.origin ?? ""),
    manifestUrl: manifestLog?.url || manifestUrl || "",
    networkUrl: networkLog?.url || networkUrl || "",
    networkName,
    timestamp: new Date().toISOString(),
    artifacts: {
      manifest: manifestValue,
      network: networkValue,
      links,
      mcp,
      wellKnown,
    },
    validation,
    findings,
    checks,
    kpis: {
      conformance,
      riskSurface,
      peerPolicy: peer.kpis,
    },
    actionEffects,
    fetchLog: log,
    frontMan,
  };
}

function joinWithBase(origin, basePath, relative) {
  const base = (basePath || "").replace(/\/+$/, "");
  if (/^https?:\/\//i.test(relative)) return relative;
  if (String(relative).startsWith("/")) return origin + relative;
  return origin + (base ? `${base}/` : "/") + relative;
}

async function fetchJsonDocument(fetchImpl, url, kind, { signal, discoveredVia = "", optional = false } = {}) {
  const entry = { kind, url, method: "GET" };
  if (discoveredVia) entry.discoveredVia = discoveredVia;
  try {
    const response = await fetchImpl(url, { mode: "cors", signal, cache: "no-store" });
    entry.status = Number(response?.status) || 0;
    entry.ok = !!response?.ok;
    const headers = response?.headers;
    if (headers) {
      entry.headers = headersToObject(headers);
      const allowOrigin = headerValue(headers, "access-control-allow-origin");
      if (allowOrigin !== null) entry.accessControlAllowOrigin = allowOrigin;
    }
    if (typeof location !== "undefined" && location?.protocol === "chrome-extension:") {
      entry.extensionContext = true;
    }
    if (typeof location !== "undefined" && location?.origin === new URL(url).origin) {
      entry.sameOrigin = true;
    } else if (typeof location !== "undefined") {
      entry.crossOrigin = true;
    }

    let text = "";
    if (typeof response?.text === "function") text = await response.text();
    else if (typeof response?.json === "function") text = JSON.stringify(await response.json());
    entry.bytes = text.length;

    if (!entry.ok) return { value: null, entry };

    try {
      const value = JSON.parse(text);
      return { value, entry };
    } catch (error) {
      entry.jsonError = String(error?.message || error);
      return { value: null, entry, parseError: entry.jsonError };
    }
  } catch (error) {
    const classification = classifyFetchError(error);
    entry.error = String(error?.message || error);
    entry.aborted = classification === "ABORTED";
    entry.corsBlocked = classification === "CORS_OR_NETWORK";
    if (optional) entry.optional = true;
    return { value: null, entry, failure: classification };
  }
}

function invalidTargetReport(normalized) {
  const report = analyzeBundle({ fetchLog: [] });
  report.findings.unshift({
    code: "TARGET_INVALID",
    severity: "error",
    path: "target",
    title: "Invalid target URL",
    detail: normalized.reason,
    fixable: true,
  });
  return report;
}

/**
 * Probe a live site. Never throws: every failure becomes a structured report
 * with findings so the UI can always render something actionable.
 */
export async function probeTargetSite(
  inputUrl,
  { fetchImpl = globalThis.fetch, includeBridgeProbe = true, signal } = {},
) {
  const normalized = normalizeTargetUrl(inputUrl);
  if (!normalized.ok) return invalidTargetReport(normalized);

  if (typeof fetchImpl !== "function") {
    const report = analyzeBundle({
      origin: normalized.origin,
      manifestUrl: joinWithBase(normalized.origin, normalized.basePath, "agent-manifest.json"),
    });
    report.findings.unshift({
      code: "FETCH_UNAVAILABLE",
      severity: "error",
      path: "target",
      title: "No fetch implementation",
      detail: "This environment does not provide fetch.",
      fixable: false,
    });
    return report;
  }

  const fetchLog = [];
  const manifestAtBase = joinWithBase(normalized.origin, normalized.basePath, "agent-manifest.json");
  const manifestAtRoot = joinWithBase(normalized.origin, "", "agent-manifest.json");

  let manifestFetch = await fetchJsonDocument(fetchImpl, manifestAtBase, "manifest", { signal });
  fetchLog.push(manifestFetch.entry);

  // If a subpath site does not publish the manifest there, try the canonical root.
  if (!manifestFetch.value && normalized.basePath && !manifestFetch.entry.aborted) {
    const rootFetch = await fetchJsonDocument(fetchImpl, manifestAtRoot, "manifest", { signal });
    fetchLog.push(rootFetch.entry);
    if (rootFetch.value) manifestFetch = rootFetch;
  }

  // Same-origin browser fallback: follow <link rel="agent-manifest">.
  if (!manifestFetch.value && typeof document !== "undefined") {
    const link = document.querySelector('link[rel="agent-manifest"], link[rel="agent_manifest"]');
    if (link?.href) {
      const linkFetch = await fetchJsonDocument(fetchImpl, link.href, "manifest", {
        signal,
        discoveredVia: "link",
      });
      fetchLog.push(linkFetch.entry);
      if (linkFetch.value) manifestFetch = linkFetch;
    }
  }

  const manifest = isObject(manifestFetch.value) ? manifestFetch.value : null;
  const manifestBaseUrl = manifestFetch.entry.ok ? manifestFetch.entry.url : manifestAtBase;

  let networkUrl = "";
  const networkRel =
    asTrimmedString(toArray(manifest?.networks)[0]?.hocon) ||
    asTrimmedString(toArray(manifest?.networks)[0]?.network) ||
    asTrimmedString(toArray(manifest?.networks)[0]?.file) ||
    asTrimmedString(manifest?.network_url);
  if (manifest && networkRel) networkUrl = resolveUrlAgainst(manifestBaseUrl, networkRel);

  let networkFetch = { value: null, entry: null };
  if (networkUrl && !manifestFetch.entry.aborted) {
    networkFetch = await fetchJsonDocument(fetchImpl, networkUrl, "network", { signal });
    fetchLog.push(networkFetch.entry);
  }

  const assetRoot = manifest ? new URL(".", manifestBaseUrl).href : `${normalized.origin}${normalized.basePath || ""}/`;
  const optionalDoc = async (relative, kind) => {
    if (!manifest || manifestFetch.entry.aborted) return null;
    const url = resolveUrlAgainst(assetRoot, relative);
    if (!url) return null;
    const fetch = await fetchJsonDocument(fetchImpl, url, kind, { signal, optional: true });
    fetchLog.push(fetch.entry);
    return fetch.value;
  };

  const links = await optionalDoc("links.json", "links");
  const mcp = await optionalDoc("agent-mcp.json", "mcp");
  const protocolName = asTrimmedString(manifest?.protocol_name) || "nsdeploy";
  const wellKnown = await optionalDoc(`/.well-known/${protocolName}.json`, "well-known");

  const bridgeRel = asTrimmedString(manifest?.actions?.bridge);
  const bridgeUrl = bridgeRel ? resolveUrlAgainst(manifestBaseUrl, bridgeRel) : "";
  let bridgeProbe = { status: "skipped", latencyMs: null, reason: "No bridge declared" };
  if (!bridgeRel) {
    bridgeProbe = { status: "skipped", latencyMs: null, reason: "No bridge declared" };
  } else if (!includeBridgeProbe) {
    bridgeProbe = { status: "skipped", latencyMs: null, reason: "Bridge probe disabled" };
  } else {
    bridgeProbe = await probeBridgeFrame(bridgeUrl);
  }

  const report = analyzeBundle({
    origin: normalized.origin,
    manifestUrl: manifestFetch.entry.url || manifestAtBase,
    manifest,
    networkUrl,
    network: isObject(networkFetch.value) ? networkFetch.value : null,
    links,
    mcp,
    wellKnown,
    bridgeProbe,
    fetchLog,
  });

  const aborted = fetchLog.some((entry) => entry.aborted === true);
  if (aborted) {
    report.findings.unshift({
      code: "PROBE_ABORTED",
      severity: "info",
      path: "target",
      title: "Probe cancelled",
      detail: "The probe was aborted before every artifact could be read.",
      fixable: false,
    });
  }

  return report;
}

/**
 * Offline fallback for sites that block CORS probing: analyze pasted JSON.
 */
export function parseOfflineBundle(rawManifestText, rawNetworkText = "") {
  const fetchLog = [];
  let manifest = null;
  let manifestInvalid = false;
  const manifestEntry = {
    kind: "manifest",
    url: "offline://agent-manifest.json",
    method: "offline",
    ok: false,
  };

  try {
    const parsed = JSON.parse(String(rawManifestText || ""));
    if (!isObject(parsed)) throw new Error("Manifest JSON must be an object.");
    manifest = parsed;
    manifestEntry.ok = true;
  } catch (error) {
    manifestInvalid = true;
    manifestEntry.jsonError = String(error?.message || error);
  }
  fetchLog.push(manifestEntry);

  let network = null;
  let networkUrl = "";
  if (asTrimmedString(rawNetworkText)) {
    const relative =
      asTrimmedString(toArray(manifest?.networks)[0]?.hocon) ||
      asTrimmedString(toArray(manifest?.networks)[0]?.network) ||
      "network.json";
    networkUrl = `offline://${relative.replace(/^\/+/, "")}`;
    const entry = { kind: "network", url: networkUrl, method: "offline", ok: false };
    try {
      const parsed = JSON.parse(String(rawNetworkText));
      if (!isObject(parsed)) throw new Error("Network JSON must be an object.");
      network = parsed;
      entry.ok = true;
    } catch (error) {
      entry.jsonError = String(error?.message || error);
      network = null;
    }
    fetchLog.push(entry);
  }

  return analyzeBundle({
    origin: "offline",
    manifestUrl: "offline://agent-manifest.json",
    manifest: manifestInvalid ? null : manifest,
    networkUrl,
    network,
    bridgeProbe: { status: "skipped", latencyMs: null, reason: "Offline bundle" },
    fetchLog,
  });
}

// Kept exported for graph rendering: trust boundaries for a local agent spec.
export function agentTrustBoundaries(agentSpec) {
  return {
    slyDownstream: allowedDownstreamSly(agentSpec),
    slyUpstream: allowedUpstreamSly(agentSpec),
  };
}
