// patch-gen.mjs — minimal, copy-pasteable fixes for AgentRoot findings.
// Pure string generation: no host APIs, no network, no dependencies.

import { inferActionEffect } from "./probe-engine.mjs";

const CORS_HEADER_BLOCKS = [
  { path: "/agent-manifest.json", headers: ["Access-Control-Allow-Origin: *", "Cache-Control: public, max-age=60"] },
  { path: "/*.network.json", headers: ["Access-Control-Allow-Origin: *", "Cache-Control: public, max-age=60"] },
  { path: "/links.json", headers: ["Access-Control-Allow-Origin: *"] },
  { path: "/agent-mcp.json", headers: ["Access-Control-Allow-Origin: *"] },
  { path: "/.well-known/*", headers: ["Access-Control-Allow-Origin: *"] },
];

const BRIDGE_HEADER_BLOCKS = [
  {
    path: "/bridge/action-bridge.html",
    headers: [
      "! X-Frame-Options",
      "Content-Security-Policy: default-src 'self'; script-src 'self'; connect-src 'self' https:; frame-ancestors *",
    ],
  },
];

const CORS_VERCEL_HEADERS = [
  {
    source: "/agent-manifest.json",
    headers: [
      { key: "Access-Control-Allow-Origin", value: "*" },
      { key: "Cache-Control", value: "public, max-age=60" },
    ],
  },
  {
    source: "/*.network.json",
    headers: [
      { key: "Access-Control-Allow-Origin", value: "*" },
      { key: "Cache-Control", value: "public, max-age=60" },
    ],
  },
  { source: "/links.json", headers: [{ key: "Access-Control-Allow-Origin", value: "*" }] },
  { source: "/agent-mcp.json", headers: [{ key: "Access-Control-Allow-Origin", value: "*" }] },
  { source: "/.well-known/(.*)", headers: [{ key: "Access-Control-Allow-Origin", value: "*" }] },
];

const BRIDGE_VERCEL_HEADERS = [
  {
    source: "/bridge/action-bridge.html",
    headers: [
      {
        key: "Content-Security-Policy",
        value: "default-src 'self'; script-src 'self'; connect-src 'self' https:; frame-ancestors *",
      },
    ],
  },
];

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function toArray(value) {
  return Array.isArray(value) ? value : [];
}

function asString(value) {
  return typeof value === "string" ? value : "";
}

function clone(value) {
  return typeof structuredClone === "function" ? structuredClone(value) : JSON.parse(JSON.stringify(value));
}

function unique(values) {
  return [...new Set(values.filter(Boolean))];
}

function slug(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function originOf(value) {
  if (typeof value !== "string" || !value.trim()) return "";
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "";
    return parsed.origin;
  } catch {
    return "";
  }
}

function canonicalCode(code) {
  const normalized = String(code || "").trim().toUpperCase();
  if (normalized === "CORS_MISSING") return "MANIFEST_CORS_BLOCKED";
  return normalized;
}

function targetOriginOf(value) {
  const origin = originOf(value);
  return origin || "https://example.pages.dev";
}

function manifestOf(report) {
  const manifest = report?.artifacts?.manifest;
  return isObject(manifest) ? clone(manifest) : null;
}

function starterManifest(targetOrigin) {
  return {
    protocol_name: "nsdeploy",
    brand: { name: new URL(targetOrigin).hostname },
    networks: [],
  };
}

function remotePeerOrigins(report) {
  const origins = [];
  for (const ref of toArray(report?.validation?.externals)) {
    const url = typeof ref === "string" ? ref : isObject(ref) ? asString(ref.url) : "";
    origins.push(originOf(url));
  }
  const network = isObject(report?.artifacts?.network) ? report.artifacts.network : null;
  for (const spec of toArray(network?.tools)) {
    for (const ref of toArray(spec?.tools)) {
      if (typeof ref !== "string" || !/^https?:\/\//i.test(ref)) continue;
      origins.push(originOf(ref));
    }
  }
  return unique(origins).sort();
}

function validateManifest(manifest) {
  const errors = [];
  if (!isObject(manifest)) {
    return { errors: ["Manifest must be a JSON object."] };
  }
  try {
    JSON.stringify(manifest);
  } catch {
    errors.push("Manifest is not JSON-serializable.");
  }
  if (!Array.isArray(manifest.networks)) {
    errors.push("Manifest must publish a networks array.");
  } else {
    for (const network of manifest.networks) {
      if (!isObject(network)) {
        errors.push("Each networks entry must be an object.");
        continue;
      }
      if (!asString(network.name)) errors.push("Each networks entry needs a name.");
      if (network.hocon !== undefined && !asString(network.hocon)) {
        errors.push("networks[].hocon must be a string when present.");
      }
    }
  }
  if (manifest.protocol_name !== undefined && !asString(manifest.protocol_name)) {
    errors.push("protocol_name must be a string.");
  }
  if (manifest.allowed_peers !== undefined && !Array.isArray(manifest.allowed_peers)) {
    errors.push("allowed_peers must be an array.");
  }
  if (manifest.demo_mode !== undefined && typeof manifest.demo_mode !== "boolean") {
    errors.push("demo_mode must be a boolean.");
  }
  if (manifest.actions !== undefined) {
    if (!isObject(manifest.actions)) errors.push("actions must be an object.");
    else {
      if (manifest.actions.bridge !== undefined && !asString(manifest.actions.bridge)) {
        errors.push("actions.bridge must be a string.");
      }
      if (manifest.actions.agentTools !== undefined && !Array.isArray(manifest.actions.agentTools)) {
        errors.push("actions.agentTools must be an array.");
      }
    }
  }
  if (manifest.peer_policy !== undefined) {
    if (!isObject(manifest.peer_policy)) errors.push("peer_policy must be an object.");
    else if (manifest.peer_policy.mode !== undefined && !asString(manifest.peer_policy.mode)) {
      errors.push("peer_policy.mode must be a string.");
    }
  }
  if (manifest.llm_router !== undefined) {
    if (!isObject(manifest.llm_router)) errors.push("llm_router must be an object.");
    else if (manifest.llm_router.base_url !== undefined) {
      try {
        const parsed = new URL(asString(manifest.llm_router.base_url));
        if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
          errors.push("llm_router.base_url must be an http(s) URL.");
        }
      } catch {
        errors.push("llm_router.base_url must be a valid URL.");
      }
    }
  }
  return { errors };
}

function manifestPatch(code, title, reason, report, targetOrigin, mutate) {
  const manifest = manifestOf(report) || starterManifest(targetOrigin);
  mutate(manifest);
  const { errors } = validateManifest(manifest);
  return {
    id: `${code.toLowerCase()}-agent-manifest`,
    artifact: "agent-manifest.json",
    filename: "agent-manifest.json",
    title,
    reason,
    code,
    content: JSON.stringify(manifest, null, 2) + "\n",
    validated: errors.length === 0,
    validationErrors: errors,
  };
}

function headersContent(blocks) {
  return blocks
    .map((block) => `${block.path}\n${block.headers.map((header) => `  ${header}`).join("\n")}`)
    .join("\n\n") + "\n";
}

function validateHeaders(content) {
  const errors = [];
  const lines = String(content).split(/\r?\n/);
  let inBlock = false;
  for (const raw of lines) {
    if (!raw.trim()) continue;
    const indented = /^\s/.test(raw);
    const line = raw.trim();
    if (!indented) {
      inBlock = true;
      if (!line.startsWith("/")) errors.push(`Block path must start with "/": ${line}`);
      continue;
    }
    if (!inBlock) {
      errors.push(`Header outside a block: ${line}`);
      continue;
    }
    if (line.startsWith("!")) {
      if (!/^!\s*[A-Za-z0-9-]+$/.test(line)) errors.push(`Invalid removal directive: ${line}`);
      continue;
    }
    if (!/^[A-Za-z0-9-]+:\s*.+$/.test(line)) errors.push(`Invalid header line: ${line}`);
  }
  if (!inBlock) errors.push("_headers has no path blocks.");
  return errors;
}

function createHeadersPatch(code, title, reason, blocks) {
  const content = headersContent(blocks);
  const errors = validateHeaders(content);
  return {
    id: `${code.toLowerCase()}-headers`,
    artifact: "_headers",
    filename: "_headers",
    title,
    reason,
    code,
    content,
    validated: errors.length === 0,
    validationErrors: errors,
  };
}

function validateVercel(content) {
  const errors = [];
  let parsed;
  try {
    parsed = JSON.parse(content);
  } catch (error) {
    return [`vercel.json is not valid JSON: ${String(error.message || error)}`];
  }
  if (!isObject(parsed) || !Array.isArray(parsed.headers)) {
    return ["vercel.json needs a headers array."];
  }
  for (const entry of parsed.headers) {
    if (!isObject(entry) || !asString(entry.source)) errors.push("Each header rule needs a source.");
    if (!Array.isArray(entry?.headers)) errors.push("Each header rule needs a headers array.");
    else {
      for (const header of entry.headers) {
        if (!isObject(header) || !asString(header.key) || !asString(header.value)) {
          errors.push("Each Vercel header needs a key and value.");
        }
      }
    }
  }
  return errors;
}

function createVercelPatch(code, title, reason, headers) {
  const content = JSON.stringify({ headers }, null, 2) + "\n";
  const errors = validateVercel(content);
  return {
    id: `${code.toLowerCase()}-vercel-json`,
    artifact: "vercel.json",
    filename: "vercel.json",
    title,
    reason,
    code,
    content,
    validated: errors.length === 0,
    validationErrors: errors,
  };
}

function createNoJekyllPatch(code) {
  return {
    id: `${code.toLowerCase()}-nojekyll`,
    artifact: ".nojekyll",
    filename: ".nojekyll",
    title: "Commit .nojekyll",
    reason: "GitHub Pages needs .nojekyll so underscore paths are served, but it cannot set response headers. Copy the generated _headers or vercel.json to a host that can.",
    code,
    content: "",
    validated: true,
    validationErrors: [],
  };
}

function hoconGuidance(code, report, targetOrigin) {
  const networkName = asString(report?.networkName) || "network_name";
  const errors = toArray(report?.validation?.errors);
  const network = isObject(report?.artifacts?.network) ? report.artifacts.network : null;
  const agents = unique(toArray(network?.tools).map((spec) => asString(spec?.name)).filter(Boolean));
  const lines = [
    `# AgentRoot patch guidance — ${code}`,
    `# Target: ${asString(report?.origin) || targetOrigin}`,
    "# Publish this file, or the equivalent JSON, from the site root.",
    "# AgentRoot does not execute site code; review each change before shipping.",
  ];
  if (errors.length) {
    lines.push("#", "# Validation errors to fix:");
    for (const error of errors) lines.push(`# - ${error}`);
  }
  lines.push(
    "#",
    `# Required shape for network "${networkName}":`,
    "# - tools must be a non-empty array of agents.",
    "# - every listed tool must exist, or be a remote agent / MCP URL.",
    "# - exactly one front-man agent should carry instructions.",
    "",
    `${slug(networkName).replace(/-/g, "_") || "network_name"} {`,
    `  name = "${networkName}"`,
    "  tools = [",
  );
  for (const agent of agents) {
    lines.push(`    { name = "${agent}" }`);
  }
  lines.push("  ]", "}", "");
  return {
    id: `${code.toLowerCase()}-hocon`,
    artifact: "hocon",
    filename: `${slug(networkName) || "network"}.hocon`,
    title: "Rebuild the published network",
    reason: "A valid HOCON network keeps the manifest's networks[].hocon entry resolvable and validation-clean.",
    code,
    content: lines.join("\n"),
    validated: false,
    validationErrors: [],
  };
}

function fixRouterUrl(value) {
  try {
    const parsed = new URL(value);
    if (parsed.pathname.replace(/\/+$/, "") === "/v1") {
      parsed.pathname = "/api/v1";
      return parsed.href.replace(/\/+$/, "");
    }
    return parsed.href.replace(/\/+$/, "");
  } catch {
    return String(value || "").replace(/\/v1\/?$/, "/api/v1");
  }
}

function restrictWildcardWrites(manifest, targetOrigin) {
  let changed = false;
  const visit = (value) => {
    if (Array.isArray(value)) {
      value.forEach(visit);
      return;
    }
    if (!isObject(value)) return;
    let effect = "";
    if (value.effect === "write" || value.effect === "irreversible") effect = value.effect;
    else if (value.effect === undefined && asString(value.name)
      && inferActionEffect(asString(value.name), asString(value.description)) !== "read") {
      effect = "write";
    }
    const origins = value.callerOrigins ?? value.caller_origins;
    if (effect && Array.isArray(origins) && origins.includes("*")) {
      if (value.callerOrigins !== undefined) value.callerOrigins = [targetOrigin];
      if (value.caller_origins !== undefined) value.caller_origins = [targetOrigin];
      changed = true;
    }
    for (const key of Object.keys(value)) visit(value[key]);
  };
  visit(manifest);

  if (isObject(manifest.actions)) {
    for (const key of ["callerOrigins", "caller_origins"]) {
      if (Array.isArray(manifest.actions[key]) && manifest.actions[key].includes("*")) {
        manifest.actions[key] = [targetOrigin];
        changed = true;
      }
    }
    if (!changed) {
      manifest.actions.callerOrigins = [targetOrigin];
      changed = true;
    }
  }
  return changed;
}

function headerFixesForHost(code, title, reason, host, report, targetOrigin, combined) {
  if (host === "vercel") {
    const headers = combined
      ? [...CORS_VERCEL_HEADERS, ...BRIDGE_VERCEL_HEADERS]
      : code === "MANIFEST_CORS_BLOCKED"
        ? CORS_VERCEL_HEADERS
        : BRIDGE_VERCEL_HEADERS;
    return [createVercelPatch(code, title, reason, headers)];
  }
  if (host === "github-pages") {
    return [createNoJekyllPatch(code), hoconGuidance(code, report, targetOrigin)];
  }
  const blocks = combined
    ? [...CORS_HEADER_BLOCKS, ...BRIDGE_HEADER_BLOCKS]
    : code === "MANIFEST_CORS_BLOCKED"
      ? CORS_HEADER_BLOCKS
      : BRIDGE_HEADER_BLOCKS;
  return [createHeadersPatch(code, title, reason, blocks)];
}

/**
 * Generate copy-pasteable patches for a set of finding codes (or every code in
 * a report). Unknown codes are ignored rather than producing placeholder noise.
 */
export function generatePatches({
  report = null,
  findingCodes = [],
  host = "cloudflare-pages",
  targetOrigin = "https://example.pages.dev",
} = {}) {
  const deploymentOrigin = targetOriginOf(targetOrigin);
  const hostName = asString(host).toLowerCase() || "cloudflare-pages";
  const requested = toArray(findingCodes).length
    ? toArray(findingCodes)
    : toArray(report?.findings).map((finding) => finding?.code);
  const codeEntries = [];
  const seenCodes = new Set();
  for (const raw of requested) {
    const canonical = canonicalCode(raw);
    if (!canonical || seenCodes.has(canonical)) continue;
    seenCodes.add(canonical);
    codeEntries.push({ code: canonical, source: String(raw || "").trim().toUpperCase() || canonical });
  }

  const combinedHeaders =
    seenCodes.has("MANIFEST_CORS_BLOCKED") && seenCodes.has("BRIDGE_FRAME_BLOCKED");
  const patches = [];
  for (const { code, source } of codeEntries) {
    const firstPatch = patches.length;
    if (code === "MANIFEST_CORS_BLOCKED") {
      patches.push(
        ...headerFixesForHost(
          code,
          "Allow cross-origin manifest reads",
          "Agents run on another origin and cannot read the discovery files without CORS headers.",
          hostName,
          report,
          deploymentOrigin,
          combinedHeaders,
        ),
      );
    } else if (code === "BRIDGE_FRAME_BLOCKED") {
      patches.push(
        ...headerFixesForHost(
          code,
          "Allow the action bridge to be framed",
          "The bridge must load in a hidden frame for cross-origin reads. Remove X-Frame-Options and allow frame-ancestors.",
          hostName,
          report,
          deploymentOrigin,
          combinedHeaders,
        ),
      );
    } else if (code === "PEER_POLICY_OPEN") {
      patches.push(
        manifestPatch(
          code,
          "Close the peer policy",
          "Only declared peers should be callable. Keep the allowlist and switch the policy to closed.",
          report,
          deploymentOrigin,
          (manifest) => {
            manifest.peer_policy = { ...(isObject(manifest.peer_policy) ? manifest.peer_policy : {}), mode: "closed" };
            const allowed = unique([
              ...toArray(manifest.allowed_peers).filter((item) => typeof item === "string"),
              ...remotePeerOrigins(report),
            ]).sort();
            manifest.allowed_peers = allowed;
          },
        ),
      );
    } else if (code === "ALLOWED_PEERS_DRIFT") {
      patches.push(
        manifestPatch(
          code,
          "Match allowed_peers to published tools",
          "Every remote tool origin must be listed, and every listed peer should be reachable from a published tool.",
          report,
          deploymentOrigin,
          (manifest) => {
            manifest.allowed_peers = remotePeerOrigins(report);
          },
        ),
      );
    } else if (code === "LLM_ROUTER_V1_PATH") {
      patches.push(
        manifestPatch(
          code,
          "Fix the Otari router path",
          "Otari's OpenAI-compatible router lives at /api/v1, not /v1.",
          report,
          deploymentOrigin,
          (manifest) => {
            const router = isObject(manifest.llm_router) ? manifest.llm_router : { base_url: "" };
            router.base_url = fixRouterUrl(asString(router.base_url));
            manifest.llm_router = router;
          },
        ),
      );
    } else if (code === "MANIFEST_SUBPATH_ONLY") {
      patches.push(
        manifestPatch(
          code,
          "Publish the manifest at the site root",
          "Many agents only probe /agent-manifest.json. Keep this copy at the origin root.",
          report,
          deploymentOrigin,
          () => {},
        ),
      );
    } else if (code === "MANIFEST_NOT_FOUND") {
      patches.push(
        manifestPatch(
          code,
          "Publish an agent manifest",
          "Create the discovery file at /agent-manifest.json and point networks[].hocon at the published network.",
          report,
          deploymentOrigin,
          () => {},
        ),
      );
    } else if (code === "MANIFEST_INVALID_JSON") {
      patches.push(hoconGuidance(code, report, deploymentOrigin));
    } else if (code === "DEMO_MODE_ENABLED") {
      patches.push(
        manifestPatch(
          code,
          "Turn off demo mode",
          "demo_mode bypasses production guardrails and must be false for a public site.",
          report,
          deploymentOrigin,
          (manifest) => {
            manifest.demo_mode = false;
          },
        ),
      );
    } else if (code === "BRIDGE_MISSING") {
      patches.push(
        manifestPatch(
          code,
          "Declare the action bridge",
          "Partners can only read shared actions when actions.bridge points at the bridge document.",
          report,
          deploymentOrigin,
          (manifest) => {
            manifest.actions = isObject(manifest.actions) ? manifest.actions : {};
            manifest.actions.version = manifest.actions.version || 1;
            manifest.actions.bridge = "/bridge/action-bridge.html";
          },
        ),
      );
    } else if (code === "BRIDGE_WILDCARD_WRITE") {
      patches.push(
        manifestPatch(
          code,
          "Restrict wildcard bridge writes",
          "Write and irreversible actions must never be shared with caller origin \"*\". Restrict them to the publishing origin.",
          report,
          deploymentOrigin,
          (manifest) => {
            restrictWildcardWrites(manifest, deploymentOrigin);
          },
        ),
      );
    } else if (["NETWORK_NOT_FOUND", "NETWORK_INVALID", "VALIDATE_NETWORK_ERROR"].includes(code)) {
      patches.push(hoconGuidance(code, report, deploymentOrigin));
    }
    if (source !== code) {
      for (let index = firstPatch; index < patches.length; index += 1) patches[index].code = source;
    }
  }

  const seen = new Set();
  return patches.filter((patch) => {
    const key = `${patch.code}:${patch.artifact}:${patch.filename}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
