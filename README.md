# AgentRoot

**A 100% static, zero-bundler developer workbench for the open agentic web.**
Probe a site's discovery files, agent network, action bridge and peer policy in
the browser or from CI, see exactly what is broken, and ship the fix.

AgentRoot is built for the [Cognizant agentic-web](https://github.com/cognizant-ai-labs/agentic-web)
surface: `agent-manifest.json`, the published HOCON/JSON network, the read-only
action bridge, MCP declarations and `allowed_peers`.

---

## What it does

### 1. Zero-key four-column topology map

Point AgentRoot at any site. It reads the manifest, network, links, MCP document,
well-known file and action bridge, then draws a deterministic SVG:

```
01 Front Agent  ->  02 Specialists  ->  03 Website Actions  ->  04 Federated Peers & MCP
```

No sign-in, no API key, no backend. Same report in, same coordinates out, so
frames diff cleanly. Read, write and irreversible actions are separated and
colour-coded with a colorblind-safe palette.

### 2. Side-by-side diff and one-click patches

Compare any two probes by manifest field, agent, action, peer and finding.
Risk escalations and peer drift are called out explicitly. Every finding maps
to a copy-paste patch for `_headers`, `vercel.json`, `agent-manifest.json` or
HOCON guidance, validated before you copy it.

### 3. Bidirectional Cognizant federation with two live peers

AgentRoot is itself an agentified site. The front agent delegates to a
remediation specialist and calls two verified outbound peers:

| Peer | Link label |
| --- | --- |
| `https://agentic.runglab.dev` | Runglab Trust |
| `https://agent-atlas-phi.vercel.app` | Agent Atlas |

Peers are declared in both directions, the peer policy is `closed`, and calls
happen only after the visitor agrees on the consent card. Nine actions are
exposed in total:

- **7 local actions** in `site-actions.js` — `get_workbench_state`, `list_findings`,
  `probe_site`, `compare_sites`, `select_topology_node`, `export_patch_bundle`,
  `clear_saved_probes`.
- **2 zero-DOM bridge reads** in `bridge/bridge-actions.js` — `inspect_public_site`
  and `get_patch_templates`. They run in a hidden frame, return read-only data
  and are the only actions callable with `callerOrigins: ["*"]`.

The hosted assistant defaults to the Otari router with `alibaba/qwen3.8-flash`.
Visitors can switch to their own provider key from **Settings** (BYOK); keys
stay in the browser.

### 4. Standalone CI CLI

`packages/agentroot-probe.mjs` is a dependency-free Node 20+ ES module. It
imports the same engines as the browser UI, so CI and the workbench can never
disagree about what "passing" means.

---

## Quickstart

### Serve the static workbench

No install and no build step. The app is made of ES modules and probes sites
with `fetch`, so it needs an HTTP origin — `file://` will not work.

```sh
# If your checkout includes the repo's serve_site.mjs helper:
node serve_site.mjs

# Any static server works; the always-available Python fallback:
python -m http.server 4173
```

Open <http://localhost:4173>. Use `?demo=1` to load a clean baseline and a
regressed build without probing the network.

### Probe from the CLI

```sh
# Human-readable conformance summary (exit 0 = no error findings)
node packages/agentroot-probe.mjs https://agentic.runglab.dev

# Machine-readable report
node packages/agentroot-probe.mjs https://agentic.runglab.dev --json > report.json

# Standalone four-column SVG (stdout, or a path)
node packages/agentroot-probe.mjs https://agentic.runglab.dev --svg topology.svg

# Compare two sites
node packages/agentroot-probe.mjs https://a.example --diff https://b.example

# Remediation patches generated from the report
node packages/agentroot-probe.mjs https://agentic.runglab.dev --patches
```

| Flag | Output |
| --- | --- |
| `<url>` | Pass/fail/skip counts, findings, action risk, peer policy |
| `--json` | Full `ProbeReport` as JSON |
| `--svg [file.svg]` | Standalone topology SVG; stdout when no path is given |
| `--diff <urlB>` | `computeSiteDiff` summary, or `{ left, right, diff }` with `--json` |
| `--patches` | Validated remediation patches (JSON array with `--json`) |
| `-h`, `--help` | Usage guide |

Exit codes: `0` no error findings, `1` one or more error findings, `2` invalid
CLI usage or invalid target URL. Use `--svg` and `--help` in CI without failing
a build on a site's findings.

### Deploy the static site

The repository root is the publish directory. There is no build command.

**Cloudflare Pages** — framework preset **None**, build command empty, output
directory `/`. `_headers` ships the CSP and CORS rules.

**Vercel** — import the repo, framework preset **Other**, build command empty,
output directory `.`. `vercel.json` ships the equivalent headers.

The same folder also works on GitHub Pages, Netlify or any bucket that can set
response headers. Keep `connect-src` and `frame-src` aligned with the targets
you allow.

---

## Security and compliance

- **Strict CSP + Trusted Types.** `_headers` and `vercel.json` enforce
  `default-src 'self'`, `script-src 'self'`, `require-trusted-types-for 'script'`
  and `trusted-types agentify-website agentroot-svg`. Only the bridge document
  is frameable, and only discovery files opt into CORS.
- **Zero backend.** No server, no database, no telemetry. Probe history and
  theme live in `localStorage`; nothing is uploaded.
- **Never runs site code.** AgentRoot fetches discovery JSON and frames the
  declared bridge. It does not evaluate manifests, networks or third-party
  scripts.
- **Read-only federation defaults.** The bridge exports two `read` actions with
  explicit schemas. Irreversible local actions require a confirmation
  pre-check before they can run.
- **Apache-2.0 runtime, unmodified.** The browser runtime comes from
  `cognizant-ai-labs/agentic-web` and is attributed in [`NOTICE`](NOTICE) with
  full terms in [`runtime/LICENSE.txt`](runtime/LICENSE.txt). AgentRoot itself
  is Apache-2.0 (see [`LICENSE`](LICENSE)).

---

## Repository layout

```
index.html                 workbench shell
styles/                    OKLCH tokens, layout and components
src/probe-engine.mjs       discovery, validation, findings, checks, risk
src/graph-layout.mjs       deterministic four-column topology layout
src/diff-engine.mjs        report-to-report comparison
src/patch-gen.mjs          host-aware remediation patches
src/ui/                    shell, views, SVG renderer and local store
packages/agentroot-probe.mjs  zero-dependency CI CLI
bridge/                    read-only action bridge (2 public reads)
site-actions.js            the 7 local workbench actions
agent-manifest.json        this site's discovery document
agentroot.network.json     published front agent, specialist and peers
tests/                     probe/diff, federation and CLI suites
_headers, vercel.json      strict CSP and CORS for static hosts
```

## Tests

```sh
node --test tests/probe-diff.test.mjs tests/agentified.test.mjs tests/cli.test.mjs
```

The suites cover discovery and validation, topology determinism, diffing,
patch generation, the federation manifest and bridge, CLI exit codes, and SVG
escaping.

## License

Apache License 2.0. See [`LICENSE`](LICENSE) and [`NOTICE`](NOTICE).
