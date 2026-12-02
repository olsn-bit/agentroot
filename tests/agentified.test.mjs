// Stage 2 checks: the discovery manifest, the generated network, the public bridge
// reads and the seven local actions must agree and import cleanly in Node.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const manifest = JSON.parse(
  await readFile(new URL("../agent-manifest.json", import.meta.url), "utf8"),
);
const network = JSON.parse(
  await readFile(new URL("../agentroot.network.json", import.meta.url), "utf8"),
);
const bridgeManifest = JSON.parse(
  await readFile(new URL("../bridge/agent-manifest.json", import.meta.url), "utf8"),
);
const { registerActions: registerBridgeActions } = await import("../bridge/bridge-actions.js");
const {
  registerActions: registerSiteActions,
  checkClearSavedProbes,
  checkExportPatchBundle,
  previewIrreversible,
} = await import("../site-actions.js");

const PARTNERS = [
  "https://agentic.runglab.dev/runglab_trust_peer",
  "https://agent-atlas-phi.vercel.app/agent_atlas",
];
const PEER_ORIGINS = ["https://agentic.runglab.dev", "https://agent-atlas-phi.vercel.app"];
const ACTION_NAMES = [
  "get_workbench_state",
  "list_findings",
  "probe_site",
  "compare_sites",
  "select_topology_node",
  "export_patch_bundle",
  "clear_saved_probes",
];

function collect(definitions) {
  const actions = [];
  definitions.register({ register: (definition) => actions.push(definition) });
  return actions;
}

test("manifest declares the agentroot network and both verified peers", () => {
  assert.equal(manifest.networks[0].name, "agentroot");
  assert.equal(manifest.networks[0].front_man, "agentroot_architect");
  assert.equal(manifest.networks[0].hocon, "./agentroot.network.json");
  assert.deepEqual(manifest.allowed_peers, PEER_ORIGINS);
  assert.equal(manifest.peer_policy.mode, "closed");
  assert.equal(manifest.demo_mode, undefined);
  assert.equal(manifest.networks[0].demo_mode, undefined);
  assert.equal(manifest.actions.module, "./site-actions.js");
  assert.equal(manifest.actions.bridge, "./bridge/action-bridge.html");
  assert.deepEqual(manifest.actions.agentTools, ACTION_NAMES);
});

test("generated network keeps the model, CRUSE, both peers and no demo mode", () => {
  assert.equal(network.llm_config.model_name, "alibaba/qwen3.8-flash");
  assert.deepEqual(network.cruse, { version: 1 });
  assert.equal(network.demo_mode, undefined);
  assert.deepEqual(network.link_labels, {
    [PARTNERS[0]]: "Runglab Trust",
    [PARTNERS[1]]: "Agent Atlas",
  });

  const front = network.tools.find((agent) => agent.name === "agentroot_architect");
  const specialist = network.tools.find((agent) => agent.name === "remediation_engineer");
  assert.ok(front, "front agent is missing");
  assert.ok(specialist, "specialist is missing");
  assert.ok(front.tools.includes("remediation_engineer"));
  for (const partner of PARTNERS) assert.ok(front.tools.includes(partner), partner);
  assert.match(front.instructions, /runglab_trust_peer/);
  assert.match(front.instructions, /agent_atlas/);
});

test("generated bridge manifest names the shared read module", () => {
  assert.equal(bridgeManifest.networks[0].name, "agentroot");
  assert.equal(bridgeManifest.actions.version, 1);
  assert.equal(bridgeManifest.actions.module, "./bridge-actions.js");
});

test("bridge module exports two DOM-free public reads", async () => {
  assert.equal(typeof globalThis.document, "undefined");
  const actions = collect({ register: registerBridgeActions });
  assert.deepEqual(
    actions.map((action) => action.name).sort(),
    ["get_patch_templates", "inspect_public_site"],
  );
  for (const action of actions) {
    assert.equal(action.effect, "read");
    assert.equal(action.availability, "bridge");
    assert.deepEqual(action.callerOrigins, ["*"]);
    assert.equal(typeof action.execute, "function");
  }

  const inspect = actions.find((action) => action.name === "inspect_public_site");
  const invalid = await inspect.execute({ url: "not a URL" });
  assert.equal(invalid.ok, false);
  assert.match(invalid.reason, /URL/i);

  const templates = actions.find((action) => action.name === "get_patch_templates");
  const result = templates.execute({ host: "vercel", targetOrigin: "https://agentroot.example" });
  assert.equal(result.ok, true);
  assert.equal(result.host, "vercel");
  assert.deepEqual(result.recommended, ["vercel.json"]);
  for (const name of ["_headers", "vercel.json", ".nojekyll"]) {
    assert.ok(result.templates[name], `${name} template is missing`);
    assert.equal(result.templates[name].validated, true, `${name} is not validated`);
    assert.deepEqual(result.templates[name].validationErrors, []);
  }
  assert.match(result.templates._headers.content, /Access-Control-Allow-Origin: \*/);
  assert.match(result.templates._headers.content, /frame-ancestors \*/);
  assert.doesNotThrow(() => JSON.parse(result.templates["vercel.json"].content));
  assert.equal(result.templates[".nojekyll"].content, "");
});

test("site-actions exports all seven actions with the right effects", () => {
  const actions = collect({ register: registerSiteActions });
  assert.deepEqual(actions.map((action) => action.name), ACTION_NAMES);
  const effects = Object.fromEntries(actions.map((action) => [action.name, action.effect]));
  assert.deepEqual(effects, {
    get_workbench_state: "read",
    list_findings: "read",
    probe_site: "write",
    compare_sites: "write",
    select_topology_node: "write",
    export_patch_bundle: "irreversible",
    clear_saved_probes: "irreversible",
  });
  for (const action of actions) {
    assert.equal(action.availability, undefined, `${action.name} is not local-only`);
    assert.equal(action.inputSchema.type, "object");
    assert.equal(action.inputSchema.additionalProperties, false);
    assert.equal(typeof action.execute, "function");
  }
  for (const name of ["export_patch_bundle", "clear_saved_probes"]) {
    const action = actions.find((item) => item.name === name);
    assert.equal(typeof action.check, "function", `${name} has no read-only check`);
    assert.equal(typeof action.confirmation.title, "string");
    assert.equal(typeof action.confirmation.confirm, "string");
  }
});

test("irreversible pre-checks refuse safely without a page", () => {
  assert.equal(checkExportPatchBundle({}).ok, false);
  assert.equal(checkClearSavedProbes().ok, false);
  assert.equal(previewIrreversible("export_patch_bundle", {}).refusal.length > 0, true);
  assert.equal(previewIrreversible("clear_saved_probes", {}).refusal.length > 0, true);
  assert.deepEqual(previewIrreversible("get_workbench_state", {}), {});
});
