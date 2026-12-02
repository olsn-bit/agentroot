import { useEffect, useMemo, useState } from "react";
import { Braces, Code2, Copy, Play, Terminal } from "lucide-react";
import { Card, EmptyState, StatusTag } from "@/components/Primitives";
import { cn } from "@/lib/utils";
import { useWorkbench } from "@/store";
import { effectLabel } from "@engine/ui/format.mjs";

type CodeTab = "fetch" | "curl" | "mcp";
type EndpointKind = "http" | "mcp" | "bridge";

interface Endpoint {
  kind: EndpointKind;
  url: string;
}

interface ActionEntry {
  name: string;
  description: string;
  effect: string;
  schema: unknown;
}

interface RunState {
  status: "idle" | "running" | "done" | "error";
  label: string;
  output: string;
  elapsed: number;
}

const BRIDGE_PROTOCOL = "nsdeploy-actions-v1";
const RISK_RANK: Record<string, number> = { read: 0, write: 1, irreversible: 2 };
const CODE_TABS: { id: CodeTab; label: string; icon: typeof Code2 }[] = [
  { id: "fetch", label: "fetch()", icon: Code2 },
  { id: "curl", label: "curl", icon: Terminal },
  { id: "mcp", label: "MCP JSON-RPC", icon: Braces },
];

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function arr(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function str(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function normalizeEffect(value: unknown): string {
  const effect = str(value, "read").toLowerCase();
  return effect === "write" || effect === "irreversible" ? effect : "read";
}

function loadActions(report: unknown): ActionEntry[] {
  const root = record(report);
  const artifacts = record(root.artifacts);
  const manifest = record(artifacts.manifest ?? root.manifest);
  const manifestActions = record(manifest.actions);
  const effects = record(root.actionEffects);
  const byName = new Map<string, ActionEntry>();

  const absorb = (raw: unknown) => {
    const tool = record(raw);
    const name = str(tool.name);
    if (!name) return;
    byName.set(name, {
      name,
      description: str(tool.description, "Published website action."),
      effect: normalizeEffect(tool.effect ?? effects[name]),
      schema: tool.parameters ?? tool.inputSchema ?? null,
    });
  };

  arr(manifestActions.agentTools).forEach(absorb);
  arr(root.actions).forEach(absorb);
  for (const [name, effect] of Object.entries(effects)) {
    if (byName.has(name)) continue;
    byName.set(name, {
      name,
      description: "Published in the action catalogue.",
      effect: normalizeEffect(effect),
      schema: null,
    });
  }

  return [...byName.values()].sort((left, right) => {
    const delta = (RISK_RANK[left.effect] ?? 3) - (RISK_RANK[right.effect] ?? 3);
    return delta !== 0 ? delta : left.name.localeCompare(right.name);
  });
}

function isHtmlUrl(value: string) {
  try {
    return /\.html?$/i.test(new URL(value).pathname);
  } catch {
    return /\.html?([?#]|$)/i.test(value);
  }
}

function absoluteUrl(value: unknown, base: string) {
  const raw = str(value);
  if (!raw) return "";
  try {
    return new URL(raw, base).href;
  } catch {
    return "";
  }
}

function resolveEndpoint(report: unknown, entry: ActionEntry | null): Endpoint | null {
  const root = record(report);
  const origin = str(root.origin);
  const base = /^https?:\/\//i.test(origin) ? origin : str(root.manifestUrl);
  if (!base) return null;
  const manifest = record(record(root.artifacts).manifest ?? root.manifest);
  const actions = record(manifest.actions);
  const tool = entry
    ? arr(actions.agentTools)
        .map(record)
        .find((item) => str(item.name) === entry.name) ?? {}
    : {};
  const candidates = [
    tool.endpoint,
    tool.url,
    tool.path,
    actions.endpoint,
    actions.httpEndpoint,
    actions.mcpEndpoint,
    actions.mcp_endpoint,
    record(manifest.agent_mcp).endpoint,
    record(manifest.agent_mcp).url,
    record(root.artifacts).mcp,
  ];

  for (const candidate of candidates) {
    const url = absoluteUrl(candidate, base);
    if (!url || isHtmlUrl(url)) continue;
    const path = (() => {
      try {
        return new URL(url).pathname.toLowerCase();
      } catch {
        return url.toLowerCase();
      }
    })();
    return { kind: /(^|\/)mcp(\/|$)/.test(path) ? "mcp" : "http", url };
  }

  const bridge =
    absoluteUrl(actions.bridge, base) ||
    [tool.endpoint, tool.url, tool.path].map((value) => absoluteUrl(value, base)).find((url) => url && isHtmlUrl(url)) ||
    "";
  return bridge ? { kind: "bridge", url: bridge } : null;
}

function exampleValue(schema: unknown, depth = 0): unknown {
  if (depth > 5) return null;
  const node = record(schema);
  if (schema === null || typeof schema !== "object") return null;
  if (node.example !== undefined) return node.example;
  if (node.default !== undefined) return node.default;
  const enumValues = arr(node.enum);
  if (enumValues.length) return enumValues[0];
  const type = Array.isArray(node.type) ? node.type[0] : node.type;
  if (type === "object" || node.properties) {
    const result: Record<string, unknown> = {};
    for (const [key, property] of Object.entries(record(node.properties))) {
      result[key] = exampleValue(property, depth + 1);
    }
    return result;
  }
  if (type === "array") return [];
  if (type === "number" || type === "integer") return 0;
  if (type === "boolean") return false;
  if (type === "string") return node.format === "uri" ? "https://example.com" : "";
  return null;
}

function parsePayload(text: string): { ok: boolean; value: Record<string, unknown>; error: string } {
  try {
    const value: unknown = JSON.parse(text || "{}");
    if (value === null || typeof value !== "object" || Array.isArray(value)) {
      return { ok: false, value: {}, error: "Payload must be a JSON object." };
    }
    return { ok: true, value: value as Record<string, unknown>, error: "" };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, value: {}, error: `Payload is not valid JSON: ${message}` };
  }
}

function shellQuote(value: string) {
  return `'${value.replace(/'/g, "'\\''")}'`;
}

function fetchSnippet(endpoint: Endpoint | null, action: string, args: Record<string, unknown>) {
  if (endpoint?.kind === "bridge") {
    return `// ${endpoint.url} is an HTML action bridge: it speaks postMessage,
// so never POST a JSON body to this URL.
const bridgeUrl = ${JSON.stringify(endpoint.url)};
const bridgeOrigin = new URL(bridgeUrl).origin;
const frame = document.createElement("iframe");
frame.hidden = true;
frame.src = bridgeUrl;
document.body.append(frame);

const channel = new MessageChannel();
const ready = new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error("Action bridge did not connect.")), 10000);
  window.addEventListener("message", function onReady(event) {
    if (event.source !== frame.contentWindow || event.origin !== bridgeOrigin) return;
    if (event.data?.protocol !== "${BRIDGE_PROTOCOL}" || event.data?.type !== "ready") return;
    clearTimeout(timer);
    window.removeEventListener("message", onReady);
    frame.contentWindow.postMessage(
      { protocol: "${BRIDGE_PROTOCOL}", type: "connect" },
      bridgeOrigin,
      [channel.port2]
    );
    resolve();
  });
});
await ready;

const args = ${JSON.stringify(args, null, 2).replace(/\n/g, "\n    ")};
const result = await new Promise((resolve, reject) => {
  channel.port1.onmessage = ({ data }) => (data.ok ? resolve(data.value) : reject(new Error(data.error)));
  channel.port1.postMessage({
    id: 1,
    type: "execute",
    name: ${JSON.stringify(action)},
    args,
    requestId: crypto.randomUUID()
  });
});
frame.remove();
console.log(result);`;
  }

  if (endpoint?.kind === "mcp") {
    const request = { jsonrpc: "2.0", id: "agentroot-1", method: "tools/call", params: { name: action, arguments: args } };
    return `const endpoint = ${JSON.stringify(endpoint.url)};
const res = await fetch(endpoint, {
  method: "POST",
  headers: { "content-type": "application/json", accept: "application/json" },
  body: JSON.stringify(${JSON.stringify(request, null, 2).replace(/\n/g, "\n  ")})
});
const text = await res.text();
console.log(res.status, text);`;
  }

  const url = endpoint?.url || "https://your-site.example/.well-known/agent-actions";
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(args)) {
    query.set(key, typeof value === "string" ? value : JSON.stringify(value));
  }
  return `const endpoint = new URL(${JSON.stringify(url)});
endpoint.search = new URLSearchParams(${JSON.stringify(Object.fromEntries(query), null, 2)});

const res = await fetch(endpoint, {
  headers: { accept: "application/json" }
});
const text = await res.text();
console.log(res.status, text);`;
}

function curlSnippet(endpoint: Endpoint | null, action: string, args: Record<string, unknown>) {
  if (endpoint?.kind === "bridge") {
    return `# ${endpoint.url} is an HTML action bridge, not a JSON HTTP endpoint.
# It speaks window.postMessage, so curl cannot execute its actions.
# Check that the bridge is reachable and frameable instead:
curl -I ${shellQuote(endpoint.url)}
# Use the fetch() tab for the postMessage handshake.`;
  }
  if (endpoint?.kind === "mcp") {
    const request = { jsonrpc: "2.0", id: "agentroot-1", method: "tools/call", params: { name: action, arguments: args } };
    return `curl -X POST ${shellQuote(endpoint.url)} \\
  -H 'content-type: application/json' \\
  -H 'accept: application/json' \\
  --data ${shellQuote(JSON.stringify(request))}`;
  }
  const url = endpoint?.url || "https://your-site.example/.well-known/agent-actions";
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(args)) {
    query.set(key, typeof value === "string" ? value : JSON.stringify(value));
  }
  const target = `${url}${query.toString() ? `?${query.toString()}` : ""}`;
  return `curl -H 'accept: application/json' ${shellQuote(target)}`;
}

function mcpSnippet(endpoint: Endpoint | null, action: string, args: Record<string, unknown>) {
  const request = { jsonrpc: "2.0", id: "agentroot-1", method: "tools/call", params: { name: action, arguments: args } };
  if (endpoint?.kind === "bridge") {
    return JSON.stringify(
      {
        transport: "postMessage",
        protocol: BRIDGE_PROTOCOL,
        bridge: endpoint.url,
        request: { type: "execute", name: action, args, requestId: "agentroot-1" },
        mcp: request,
      },
      null,
      2,
    );
  }
  return JSON.stringify(request, null, 2);
}

function effectTone(effect: string) {
  if (effect === "irreversible") return "fail" as const;
  if (effect === "write") return "warn" as const;
  return "neutral" as const;
}

export function PlaygroundTab({ report }: { report: unknown }) {
  const copyText = useWorkbench((state) => state.copyText);
  const actions = useMemo(() => loadActions(report), [report]);
  const [selectedName, setSelectedName] = useState("");
  const [payload, setPayload] = useState("{}");
  const [codeTab, setCodeTab] = useState<CodeTab>("fetch");
  const [run, setRun] = useState<RunState>({ status: "idle", label: "", output: "", elapsed: 0 });

  const current = actions.find((entry) => entry.name === selectedName) || actions[0] || null;
  const currentName = current?.name || "";
  const endpoint = useMemo(() => resolveEndpoint(report, current), [report, current]);
  const parsed = useMemo(() => parsePayload(payload), [payload]);
  const effect = current?.effect ?? "read";

  useEffect(() => {
    setPayload(JSON.stringify(exampleValue(current?.schema) ?? {}, null, 2));
    setRun({ status: "idle", label: "", output: "", elapsed: 0 });
  }, [current]);

  if (actions.length === 0) {
    return (
      <EmptyState
        title="No actions to play with"
        description="The manifest lists no website actions, so there is no payload or code to generate."
      />
    );
  }

  const snippet =
    codeTab === "curl"
      ? curlSnippet(endpoint, currentName, parsed.value)
      : codeTab === "mcp"
        ? mcpSnippet(endpoint, currentName, parsed.value)
        : fetchSnippet(endpoint, currentName, parsed.value);

  async function executeReadOnly() {
    if (!current || !endpoint || endpoint.kind === "bridge" || effect !== "read" || !parsed.ok || run.status === "running") {
      return;
    }
    setRun({ status: "running", label: "Running read-only test…", output: "", elapsed: 0 });
    const started = performance.now();
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 12_000);
    try {
      let requestUrl = endpoint.url;
      let method = "GET";
      let body: string | undefined;
      const headers: Record<string, string> = { accept: "application/json" };

      if (endpoint.kind === "mcp") {
        method = "POST";
        headers["content-type"] = "application/json";
        body = JSON.stringify({
          jsonrpc: "2.0",
          id: "agentroot-1",
          method: "tools/call",
          params: { name: currentName, arguments: parsed.value },
        });
      } else {
        const url = new URL(endpoint.url);
        for (const [key, value] of Object.entries(parsed.value)) {
          url.searchParams.set(key, typeof value === "string" ? value : JSON.stringify(value));
        }
        requestUrl = url.href;
      }

      const response = await fetch(requestUrl, { method, headers, body, signal: controller.signal });
      const text = await response.text();
      let pretty = text;
      try {
        pretty = JSON.stringify(JSON.parse(text), null, 2);
      } catch {
        pretty = text;
      }
      if (pretty.length > 12_000) pretty = `${pretty.slice(0, 12_000)}\n…`;
      setRun({
        status: response.ok ? "done" : "error",
        label: `${method} · HTTP ${response.status}`,
        output: pretty || "(empty response)",
        elapsed: Math.round(performance.now() - started),
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setRun({
        status: "error",
        label: `Read-only test failed after ${Math.round(performance.now() - started)} ms`,
        output: message || "The endpoint could not be reached.",
        elapsed: Math.round(performance.now() - started),
      });
    } finally {
      window.clearTimeout(timer);
    }
  }

  function previewBridge() {
    setRun({
      status: "done",
      label: "Bridge payload preview — nothing was fetched",
      output: JSON.stringify({ bridge: endpoint?.url || "", action: currentName, arguments: parsed.value }, null, 2),
      elapsed: 0,
    });
  }

  const canRun = effect === "read" && parsed.ok && Boolean(endpoint) && endpoint?.kind !== "bridge";

  return (
    <div className="grid gap-4 lg:grid-cols-[260px_minmax(0,1fr)]">
      <div className="flex flex-wrap items-baseline justify-between gap-1 px-0.5 lg:col-span-2">
        <h2 className="text-[0.8125rem] font-medium text-[var(--ink)]">Action playground</h2>
        <p className="text-[0.75rem] text-[var(--muted)]">
          Pick a discovered action, edit its payload, then copy fetch, curl or MCP JSON-RPC.
        </p>
      </div>
      <Card className="p-2">
        <p className="px-2 pb-2 pt-1 text-[0.75rem] font-semibold uppercase tracking-[0.08em] text-[var(--muted)]">
          Discovered actions
        </p>
        <div className="max-h-[320px] space-y-0.5 overflow-auto lg:max-h-[calc(100vh-260px)]">
          {actions.map((entry) => {
            const active = entry.name === currentName;
            return (
              <button
                key={entry.name}
                type="button"
                onClick={() => setSelectedName(entry.name)}
                aria-pressed={active}
                className={cn(
                  "flex w-full items-center justify-between gap-2 rounded-[var(--radius-control)] border px-2 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ink)]/40",
                  active
                    ? "border-[var(--border)] bg-[var(--surface-subtle)]"
                    : "border-transparent hover:bg-[var(--surface-subtle)]",
                )}
              >
                <span className="min-w-0">
                  <span className="block truncate font-mono text-xs font-medium text-[var(--ink)]">{entry.name}</span>
                  <span className="block truncate text-[0.75rem] text-[var(--muted)]">{entry.description}</span>
                </span>
                <span className="shrink-0 text-[0.6875rem] uppercase tracking-wide text-[var(--muted)]">
                  {effectLabel(entry.effect)}
                </span>
              </button>
            );
          })}
        </div>
      </Card>

      <div className="min-w-0 space-y-4">
        <Card className="space-y-4 p-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-mono text-sm font-semibold text-[var(--ink)]">{currentName}</h2>
                <StatusTag kind={effectTone(effect)} label={effectLabel(effect)} />
                {endpoint ? (
                  <span
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[0.6875rem] font-medium",
                      endpoint.kind === "bridge"
                        ? "border-[var(--border)] text-[var(--ink-2)]"
                        : "border-[var(--border)] text-[var(--muted)]",
                    )}
                  >
                    <span
                      aria-hidden="true"
                      className={cn(
                        "h-1.5 w-1.5 rounded-full",
                        endpoint.kind === "bridge" ? "bg-[var(--warn)]" : "hidden",
                      )}
                    />
                    {endpoint.kind === "bridge" ? "HTML postMessage bridge" : endpoint.kind === "mcp" ? "MCP endpoint" : "HTTP endpoint"}
                  </span>
                ) : (
                  <StatusTag kind="neutral" label="No public endpoint" />
                )}
              </div>
              <p className="mt-1 text-xs leading-5 text-[var(--ink-2)]">{current?.description}</p>
            </div>
            {endpoint ? (
              <p className="max-w-full break-all font-mono text-[0.75rem] text-[var(--muted)]" title={endpoint.url}>
                {endpoint.url}
              </p>
            ) : null}
          </div>

          <div>
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <label htmlFor="playground-payload" className="text-[0.75rem] font-medium text-[var(--ink-2)]">
                JSON payload
              </label>
              <span className="text-[0.6875rem] text-[var(--muted)]">Prefilled from the input schema</span>
            </div>
            <textarea
              id="playground-payload"
              value={payload}
              onChange={(event) => setPayload(event.target.value)}
              spellCheck={false}
              aria-invalid={!parsed.ok}
              className={cn(
                "min-h-[180px] w-full resize-y rounded-[var(--radius-card)] border bg-[var(--canvas)] p-3 font-mono text-xs leading-5 text-[var(--ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ink)]/40",
                parsed.ok ? "border-[var(--border)]" : "border-[var(--danger)]",
              )}
            />
            {!parsed.ok ? (
              <p role="alert" className="mt-1 text-[0.75rem] text-[var(--danger)]">
                {parsed.error}
              </p>
            ) : null}
          </div>

          <div className="rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface-subtle)]/40 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-[0.75rem] text-[var(--muted)]">
                <Code2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                <span>Read-only test runner</span>
              </div>
              <div className="flex items-center gap-2">
                {endpoint?.kind === "bridge" ? (
                  <button
                    type="button"
                    onClick={previewBridge}
                    className="inline-flex items-center gap-1.5 rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-[0.75rem] font-medium text-[var(--ink-2)] transition-colors hover:bg-[var(--surface-subtle)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ink)]/40"
                  >
                    Preview payload
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={executeReadOnly}
                    disabled={!canRun || run.status === "running"}
                    className="inline-flex items-center gap-1.5 rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-[0.75rem] font-medium text-[var(--ink-2)] transition-colors hover:bg-[var(--surface-subtle)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ink)]/40 disabled:opacity-45"
                  >
                    <Play className="h-3 w-3" strokeWidth={1.75} />
                    {run.status === "running" ? "Running…" : "Run read-only test"}
                  </button>
                )}
              </div>
            </div>
            <p className="mt-2 text-[0.75rem] leading-5 text-[var(--muted)]">
              {endpoint?.kind === "bridge"
                ? "This is an HTML action bridge. It runs actions in the site runtime over postMessage, so it is never POSTed to as a JSON API."
                : effect !== "read"
                  ? "Only read-only actions can be tested from the browser. Write and irreversible actions stay copy-only."
                  : endpoint
                    ? endpoint.kind === "mcp"
                      ? "Sends one read-only MCP tools/call. Nothing is written or changed."
                      : "Sends one read-only GET request with the edited payload. Nothing is written or changed."
                    : "No public bridge or endpoint URL was published, so the test runner stays disabled."}
            </p>
            {run.status !== "idle" ? (
              <div className="mt-3 space-y-2 border-t border-[var(--border)] pt-3">
                <div className="flex flex-wrap items-center gap-2 text-[0.75rem]">
                  {run.status === "done" ? (
                    <StatusTag kind="pass" label={run.label || "Done"} />
                  ) : run.status === "error" ? (
                    <StatusTag kind="fail" label={run.label || "Failed"} />
                  ) : (
                    <span className="text-[var(--muted)]">{run.label}</span>
                  )}
                  {run.elapsed ? <span className="font-mono tabular-nums text-[var(--muted)]">{run.elapsed} ms</span> : null}
                </div>
                {run.output ? (
                  <pre className="max-h-64 overflow-auto rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface)] p-3 font-mono text-[0.75rem] leading-5 text-[var(--ink-2)]">
                    {run.output}
                  </pre>
                ) : null}
              </div>
            ) : null}
          </div>
        </Card>

        <Card className="overflow-hidden">
          <div className="flex flex-wrap items-center gap-2 border-b border-[var(--border)] px-3 py-2">
            <div className="inline-flex items-center gap-0.5 rounded-[var(--radius-card)] border border-[var(--border)] p-0.5" role="group" aria-label="Code format">
              {CODE_TABS.map((tab) => {
                const Icon = tab.icon;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    aria-pressed={codeTab === tab.id}
                    onClick={() => setCodeTab(tab.id)}
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded-[var(--radius-control)] px-2 py-1 text-[0.75rem] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ink)]/40",
                      codeTab === tab.id
                        ? "bg-[var(--accent)] text-[var(--accent-fg)]"
                        : "text-[var(--ink-2)] hover:bg-[var(--surface-subtle)]",
                    )}
                  >
                    <Icon className="h-3 w-3" strokeWidth={1.75} />
                    {tab.label}
                  </button>
                );
              })}
            </div>
            <span className="font-mono text-[0.6875rem] text-[var(--muted)]">
              {codeTab === "fetch" ? "fetch-example.js" : codeTab === "curl" ? "request.sh" : "mcp-request.json"}
            </span>
            <button
              type="button"
              onClick={() => copyText(snippet, "Copied code")}
              className="ml-auto inline-flex items-center gap-1.5 rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-[0.75rem] font-medium text-[var(--ink-2)] transition-colors hover:bg-[var(--surface-subtle)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ink)]/40"
            >
              <Copy className="h-3 w-3" strokeWidth={1.75} />
              Copy
            </button>
          </div>
          <pre className="overflow-x-auto p-3 font-mono text-xs leading-5 text-[var(--ink-2)]" tabIndex={0}>
            {snippet}
          </pre>
        </Card>
      </div>
    </div>
  );
}
