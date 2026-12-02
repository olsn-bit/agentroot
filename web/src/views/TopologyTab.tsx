import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { Download, Maximize2, Minus, Plus } from "lucide-react";
import { EmptyState } from "@/components/Primitives";
import { cn } from "@/lib/utils";
import { useWorkbench } from "@/store";
import { buildTopologyGraph } from "@engine/graph-layout.mjs";
import { effectLabel } from "@engine/ui/format.mjs";

interface TopologyNode {
  id: string;
  kind: string;
  riskTier: string;
  label: string;
  rawId: string;
  subtitle: string;
  column: number;
  row: number;
  x: number;
  y: number;
  width: number;
  height: number;
  meta?: {
    allowedPeer?: boolean;
    bridgeShared?: boolean;
    url?: string;
    model?: string;
    instructions?: string;
    parameters?: unknown;
    effect?: string;
  };
}

interface TopologyEdge {
  id: string;
  from: string;
  to: string;
  kind: string;
  riskTier: string;
  dashed?: boolean;
  dotted?: boolean;
}

interface TopologyColumn {
  id: string;
  index: number;
  label: string;
}

interface TopologyGraph {
  columns: TopologyColumn[];
  nodes: TopologyNode[];
  edges: TopologyEdge[];
  bounds: { width: number; height: number };
}

type FilterId = "all" | "agents" | "actions" | "peers" | "risks";

const MIN_ZOOM = 0.5;
const MAX_ZOOM = 2;
const ZOOM_STEP = 0.2;
const FIT_MIN_ZOOM = 0.85;
const DRAG_THRESHOLD = 4;
const TOP = 48;
const ROW_HEIGHT = 88;
const RIGHT_PADDING = 40;
const BOTTOM_PADDING = 24;

const FILTERS: { id: FilterId; label: string }[] = [
  { id: "all", label: "All" },
  { id: "agents", label: "Agents" },
  { id: "actions", label: "Actions" },
  { id: "peers", label: "Peers" },
  { id: "risks", label: "Risks" },
];

function clampZoom(value: number) {
  return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Math.round(value * 100) / 100));
}

function truncate(value: string, max: number) {
  if (value.length <= max) return value;
  return `${value.slice(0, Math.max(1, max - 1))}…`;
}

function badgeFor(node: TopologyNode) {
  if (node.kind === "front") return "FRONT";
  if (node.kind === "specialist") return "AGENT";
  if (node.kind === "peer") return "PEER";
  if (node.kind === "mcp") return "MCP";
  return effectLabel(node.riskTier).toUpperCase();
}

function subtitleFor(node: TopologyNode) {
  if (node.kind === "action") {
    return node.meta?.bridgeShared ? "Shared with any origin" : "Restricted to trusted callers";
  }
  if (node.kind === "peer" || node.kind === "mcp") return node.rawId;
  return node.subtitle || "";
}

function edgeStroke(edge: TopologyEdge) {
  if (edge.kind === "action") {
    if (edge.riskTier === "irreversible") return "stroke-[var(--danger)]";
    if (edge.riskTier === "write") return "stroke-[var(--warn)]";
    return "stroke-[var(--muted)]";
  }
  if (edge.kind === "delegate") return "stroke-[var(--ink-2)]";
  return "stroke-[var(--muted)]";
}

function edgeMarker(edge: TopologyEdge) {
  if (edge.kind === "action") return edge.riskTier === "irreversible" ? "irreversible" : edge.riskTier === "write" ? "write" : "read";
  return "neutral";
}

function markerFill(tone: string) {
  if (tone === "write") return "fill-[var(--warn)]";
  if (tone === "irreversible") return "fill-[var(--danger)]";
  if (tone === "neutral") return "fill-[var(--ink-2)]";
  return "fill-[var(--muted)]";
}

function dashArray(edge: TopologyEdge) {
  if (edge.dotted) return "1.5 4";
  if (edge.dashed) return "5 4";
  return undefined;
}

function nodeVisible(node: TopologyNode, filter: FilterId) {
  if (filter === "all") return true;
  if (filter === "agents") return node.kind === "front" || node.kind === "specialist";
  if (filter === "actions") return node.kind === "action";
  if (filter === "peers") return node.kind === "peer" || node.kind === "mcp";
  if (node.kind === "action") return node.riskTier === "write" || node.riskTier === "irreversible";
  if (node.kind === "peer" || node.kind === "mcp") return node.meta?.allowedPeer === false;
  return false;
}

function edgePath(from: TopologyNode, to: TopologyNode) {
  const sx = from.x + from.width;
  const sy = from.y + from.height / 2;
  const tx = to.x;
  const ty = to.y + to.height / 2;
  const dx = Math.max(26, Math.abs(tx - sx) / 2);
  return `M ${sx} ${sy} C ${sx + dx} ${sy}, ${tx - dx} ${ty}, ${tx} ${ty}`;
}

function escapeXml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function cssVar(name: string, fallback: string) {
  if (typeof window === "undefined") return fallback;
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return value || fallback;
}

function exportColors() {
  return {
    surface: cssVar("--surface", "Canvas"),
    surfaceSubtle: cssVar("--surface-subtle", "Canvas"),
    border: cssVar("--border", "GrayText"),
    ink: cssVar("--ink", "CanvasText"),
    ink2: cssVar("--ink-2", "CanvasText"),
    muted: cssVar("--muted", "GrayText"),
    warn: cssVar("--warn", "CanvasText"),
    danger: cssVar("--danger", "CanvasText"),
    font: getComputedStyle(document.body).fontFamily || "sans-serif",
  };
}

function buildSvgMarkup(graph: TopologyGraph, visible: Set<string>, focusedId: string) {
  const colors = exportColors();
  const width = Math.max(graph.bounds.width, 1230);
  const height = Math.max(graph.bounds.height, 260);
  const nodes = graph.nodes.filter((node) => visible.has(node.id));
  const byId = new Map(graph.nodes.map((node) => [node.id, node]));
  const edges = graph.edges.filter((edge) => visible.has(edge.from) && visible.has(edge.to));

  const strokeFor = (edge: TopologyEdge) => {
    if (edge.kind === "action") {
      if (edge.riskTier === "irreversible") return colors.danger;
      if (edge.riskTier === "write") return colors.warn;
      return colors.muted;
    }
    if (edge.kind === "delegate") return colors.ink2;
    return colors.muted;
  };
  const markerFor = (edge: TopologyEdge) => edgeMarker(edge);

  const defs = ["neutral", "read", "write", "irreversible"]
    .map((tone) => {
      const fill = tone === "write" ? colors.warn : tone === "irreversible" ? colors.danger : tone === "neutral" ? colors.ink2 : colors.muted;
      return `<marker id="export-arrow-${tone}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0 0 10 5 0 10Z" fill="${escapeXml(fill)}"/></marker>`;
    })
    .join("");

  const edgeMarkup = edges
    .map((edge) => {
      const from = byId.get(edge.from);
      const to = byId.get(edge.to);
      if (!from || !to) return "";
      const active = Boolean(focusedId) && (edge.from === focusedId || edge.to === focusedId);
      const dimmed = Boolean(focusedId) && !active;
      const dash = dashArray(edge);
      return `<path d="${edgePath(from, to)}" fill="none" stroke="${escapeXml(strokeFor(edge))}" stroke-width="${active ? 2 : 1.25}" stroke-opacity="${dimmed ? 0.18 : 0.75}"${dash ? ` stroke-dasharray="${dash}"` : ""} marker-end="url(#export-arrow-${markerFor(edge)})"/>`;
    })
    .join("");

  const nodeMarkup = nodes
    .map((node) => {
      const badge = badgeFor(node);
      const badgeWidth = Math.ceil(badge.length * 5.6 + 12);
      const labelMax = Math.max(8, Math.floor((node.width - 24 - badgeWidth - 8) / 6.6));
      const subMax = Math.max(6, Math.floor((node.width - 24) / 5.5));
      const label = escapeXml(truncate(node.label, labelMax));
      const subtitle = escapeXml(truncate(subtitleFor(node), subMax));
      const badgeX = node.x + node.width - 12 - badgeWidth;
      const selected = focusedId === node.id;
      const badgeColor =
        node.kind === "action"
          ? node.riskTier === "irreversible"
            ? colors.danger
            : node.riskTier === "write"
              ? colors.warn
              : colors.muted
          : colors.ink2;
      return [
        `<g>`,
        `<rect x="${node.x}" y="${node.y}" width="${node.width}" height="${node.height}" rx="10" fill="${escapeXml(colors.surface)}" stroke="${escapeXml(selected ? colors.ink : colors.border)}" stroke-width="${selected ? 2 : 1}"/>`,
        `<text x="${node.x + 12}" y="${node.y + 23}" font-family="${escapeXml(colors.font)}" font-size="12" font-weight="600" fill="${escapeXml(colors.ink)}">${label}</text>`,
        `<rect x="${badgeX}" y="${node.y + 12}" width="${badgeWidth}" height="16" rx="8" fill="${escapeXml(colors.surfaceSubtle)}"/>`,
        `<text x="${badgeX + badgeWidth / 2}" y="${node.y + 23}" text-anchor="middle" font-family="${escapeXml(colors.font)}" font-size="9" font-weight="600" letter-spacing="0.04em" fill="${escapeXml(badgeColor)}">${escapeXml(badge)}</text>`,
        `<text x="${node.x + 12}" y="${node.y + 42}" font-family="${escapeXml(colors.font)}" font-size="10" fill="${escapeXml(colors.muted)}">${subtitle}</text>`,
        `</g>`,
      ].join("");
    })
    .join("");

  const columnMarkup = graph.columns
    .map((column) => {
      const nodesInColumn = nodes.filter((node) => node.column === column.index);
      if (!nodesInColumn.length) return "";
      const x = nodesInColumn[0].x;
      const w = nodesInColumn[0].width;
      const label = escapeXml(`${column.label} · ${nodesInColumn.length}`.toUpperCase());
      return [
        `<text x="${x}" y="20" font-family="${escapeXml(colors.font)}" font-size="9.5" font-weight="600" letter-spacing="0.08em" fill="${escapeXml(colors.muted)}">${label}</text>`,
        `<line x1="${x}" x2="${x + w}" y1="30" y2="30" stroke="${escapeXml(colors.border)}" stroke-width="1"/>`,
      ].join("");
    })
    .join("");

  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
    `<rect width="${width}" height="${height}" fill="${escapeXml(colors.surface)}"/>`,
    `<defs>${defs}</defs>`,
    columnMarkup,
    edgeMarkup,
    nodeMarkup,
    `</svg>`,
  ].join("\n");
}

export function TopologyTab({ report }: { report: unknown }) {
  const inspector = useWorkbench((state) => state.inspector);
  const openNode = useWorkbench((state) => state.openNode);
  const downloadText = useWorkbench((state) => state.downloadText);

  const [zoom, setZoom] = useState(1);
  const [filter, setFilter] = useState<FilterId>("all");
  const [selectedId, setSelectedId] = useState("");
  const [hoveredId, setHoveredId] = useState("");
  const [dragging, setDragging] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ x: number; y: number; left: number; top: number } | null>(null);
  const draggedRef = useRef(false);

  useEffect(() => {
    function onPointerMove(event: PointerEvent) {
      const drag = dragRef.current;
      const element = scrollRef.current;
      if (!drag || !element) return;
      const dx = event.clientX - drag.x;
      const dy = event.clientY - drag.y;
      if (Math.hypot(dx, dy) > DRAG_THRESHOLD) draggedRef.current = true;
      element.scrollLeft = drag.left - dx;
      element.scrollTop = drag.top - dy;
    }
    function onPointerUp() {
      if (!dragRef.current) return;
      dragRef.current = null;
      setDragging(false);
    }
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerUp);
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerUp);
    };
  }, []);

  const graph = useMemo<TopologyGraph | null>(() => {
    try {
      const value = buildTopologyGraph(report) as TopologyGraph | null;
      return value && Array.isArray(value.nodes) ? value : null;
    } catch {
      return null;
    }
  }, [report]);

  useEffect(() => {
    if (inspector.open && inspector.kind === "node" && inspector.nodeId) {
      setSelectedId(inspector.nodeId);
    }
  }, [inspector.open, inspector.kind, inspector.nodeId]);

  const visible = useMemo(() => {
    const set = new Set<string>();
    if (!graph) return set;
    for (const node of graph.nodes) {
      if (nodeVisible(node, filter)) set.add(node.id);
    }
    return set;
  }, [graph, filter]);

  if (!graph || graph.nodes.length === 0) {
    return (
      <EmptyState
        title="No topology to draw"
        description="Publish a network file with agents, actions and peers, then re-probe to see how the surface is wired."
      />
    );
  }

  const baseWidth = Math.max(
    graph.bounds.width,
    ...graph.columns.map((column) => {
      const nodes = graph.nodes.filter((node) => node.column === column.index);
      return nodes.length ? nodes[0].x + nodes[0].width + 40 : 0;
    }),
  );
  const baseHeight = Math.max(graph.bounds.height, TOP + 4 * ROW_HEIGHT + BOTTOM_PADDING);
  const byId = new Map(graph.nodes.map((node) => [node.id, node]));
  const focusId = hoveredId || selectedId;

  function fitToViewport() {
    const element = scrollRef.current;
    if (!element) return;
    const available = element.clientWidth - 32;
    if (available > 0) setZoom(clampZoom(Math.max(FIT_MIN_ZOOM, available / baseWidth)));
  }

  function startDrag(event: ReactPointerEvent<HTMLDivElement>) {
    const element = scrollRef.current;
    if (!element || event.button !== 0) return;
    dragRef.current = {
      x: event.clientX,
      y: event.clientY,
      left: element.scrollLeft,
      top: element.scrollTop,
    };
    draggedRef.current = false;
    setDragging(true);
  }

  function selectNode(node: TopologyNode) {
    if (draggedRef.current) return;
    setSelectedId(node.id);
    openNode(node.id);
  }

  function exportSvg() {
    if (!graph) return;
    downloadText("agentroot-topology.svg", buildSvgMarkup(graph, visible, selectedId));
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="inline-flex items-center rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface)] p-0.5">
          <button
            type="button"
            aria-label="Zoom out"
            title="Zoom out"
            disabled={zoom <= MIN_ZOOM}
            onClick={() => setZoom((value) => clampZoom(value - ZOOM_STEP))}
            className="inline-flex h-8 w-8 items-center justify-center rounded-[var(--radius-control)] text-[var(--ink-2)] transition-colors hover:bg-[var(--surface-subtle)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ink)]/40 disabled:opacity-40"
          >
            <Minus className="h-4 w-4" strokeWidth={1.75} />
          </button>
          <span className="w-12 text-center font-mono text-[0.75rem] tabular-nums text-[var(--ink-2)]" aria-live="polite">
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            aria-label="Zoom in"
            title="Zoom in"
            disabled={zoom >= MAX_ZOOM}
            onClick={() => setZoom((value) => clampZoom(value + ZOOM_STEP))}
            className="inline-flex h-8 w-8 items-center justify-center rounded-[var(--radius-control)] text-[var(--ink-2)] transition-colors hover:bg-[var(--surface-subtle)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ink)]/40 disabled:opacity-40"
          >
            <Plus className="h-4 w-4" strokeWidth={1.75} />
          </button>
          <button
            type="button"
            onClick={fitToViewport}
            className="inline-flex h-8 items-center gap-1.5 rounded-[var(--radius-control)] px-2 text-[0.75rem] font-medium text-[var(--ink-2)] transition-colors hover:bg-[var(--surface-subtle)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ink)]/40"
          >
            <Maximize2 className="h-3.5 w-3.5" strokeWidth={1.75} />
            Fit
          </button>
        </div>

        <div className="inline-flex items-center gap-1" role="group" aria-label="Filter topology nodes">
          {FILTERS.map((item) => (
            <button
              key={item.id}
              type="button"
              aria-pressed={filter === item.id}
              onClick={() => setFilter(item.id)}
              className={cn(
                "rounded-full border px-2.5 py-1 text-[0.75rem] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ink)]/40",
                filter === item.id
                  ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-fg)]"
                  : "border-[var(--border)] bg-[var(--surface)] text-[var(--ink-2)] hover:bg-[var(--surface-subtle)]",
              )}
            >
              {item.label}
            </button>
          ))}
        </div>

        <span className="hidden text-[0.75rem] tabular-nums text-[var(--muted)] lg:inline">
          {graph.nodes.length} nodes · {graph.edges.length} links
        </span>

        <button
          type="button"
          onClick={exportSvg}
          className="ml-auto inline-flex h-8 items-center gap-1.5 rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface)] px-2.5 text-[0.75rem] font-medium text-[var(--ink-2)] transition-colors hover:bg-[var(--surface-subtle)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ink)]/40"
        >
          <Download className="h-3.5 w-3.5" strokeWidth={1.75} />
          Export SVG
        </button>
      </div>

      <div
        ref={scrollRef}
        onPointerDown={startDrag}
        className={cn(
          "overflow-auto rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface)] p-4 cursor-grab active:cursor-grabbing",
          dragging && "select-none",
        )}
      >
        <svg
          width={Math.round(baseWidth * zoom)}
          height={Math.round(baseHeight * zoom)}
          viewBox={`0 0 ${baseWidth} ${baseHeight}`}
          role="group"
          aria-label="Agent topology graph"
          className="block mx-auto"
        >
          <defs>
            {["neutral", "read", "write", "irreversible"].map((tone) => (
              <marker
                key={tone}
                id={`arrow-${tone}`}
                viewBox="0 0 10 10"
                refX={9}
                refY={5}
                markerWidth={6}
                markerHeight={6}
                orient="auto-start-reverse"
              >
                <path d="M0 0 10 5 0 10Z" className={markerFill(tone)} />
              </marker>
            ))}
          </defs>

          {graph.columns.map((column) => {
            const nodes = graph.nodes.filter((node) => node.column === column.index && visible.has(node.id));
            if (!nodes.length) return null;
            const x = nodes[0].x;
            const width = nodes[0].width;
            return (
              <g key={column.id}>
                <text
                  x={x}
                  y={20}
                  className="fill-[var(--muted)] text-[0.59375rem] font-semibold tracking-[0.08em]"
                >
                  {`${column.label} · ${nodes.length}`.toUpperCase()}
                </text>
                <line x1={x} x2={x + width} y1={30} y2={30} className="stroke-[var(--border)]" strokeWidth={1} />
              </g>
            );
          })}

          <g>
            {graph.edges.map((edge) => {
              const from = byId.get(edge.from);
              const to = byId.get(edge.to);
              if (!from || !to || !visible.has(edge.from) || !visible.has(edge.to)) return null;
              const active = Boolean(focusId) && (edge.from === focusId || edge.to === focusId);
              const dimmed = Boolean(focusId) && !active;
              return (
                <path
                  key={edge.id}
                  d={edgePath(from, to)}
                  fill="none"
                  strokeWidth={active ? 2 : 1.25}
                  strokeOpacity={dimmed ? 0.18 : 0.75}
                  strokeDasharray={dashArray(edge)}
                  markerEnd={`url(#arrow-${edgeMarker(edge)})`}
                  className={edgeStroke(edge)}
                />
              );
            })}
          </g>

          <g>
            {graph.nodes.map((node) => {
              if (!visible.has(node.id)) return null;
              const badge = badgeFor(node);
              const badgeWidth = Math.ceil(badge.length * 5.6 + 12);
              const labelMax = Math.max(8, Math.floor((node.width - 24 - badgeWidth - 8) / 6.6));
              const subMax = Math.max(6, Math.floor((node.width - 24) / 5.5));
              const badgeX = node.x + node.width - 12 - badgeWidth;
              const selected = selectedId === node.id;
              const highlighted = selected || hoveredId === node.id;
              const badgeClass =
                node.kind === "action"
                  ? node.riskTier === "irreversible"
                    ? "fill-[var(--danger)]"
                    : node.riskTier === "write"
                      ? "fill-[var(--warn)]"
                      : "fill-[var(--muted)]"
                  : "fill-[var(--ink-2)]";
              return (
                <g
                  key={node.id}
                  role="button"
                  tabIndex={0}
                  aria-label={`${node.kind}: ${node.label}. ${subtitleFor(node)}`}
                  aria-current={selected ? "true" : undefined}
                  onClick={() => selectNode(node)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      selectNode(node);
                    }
                  }}
                  onMouseEnter={() => setHoveredId(node.id)}
                  onMouseLeave={() => setHoveredId("")}
                  onFocus={() => setHoveredId(node.id)}
                  onBlur={() => setHoveredId("")}
                  className="cursor-pointer outline-none"
                >
                  <title>{`${node.label} — ${subtitleFor(node) || node.kind}`}</title>
                  <rect
                    x={node.x}
                    y={node.y}
                    width={node.width}
                    height={node.height}
                    rx={10}
                    strokeWidth={highlighted ? 2 : 1}
                    className={cn(
                      "fill-[var(--surface)] transition-colors",
                      highlighted ? "stroke-[var(--ink)]" : "stroke-[var(--border)]",
                    )}
                  />
                  <text
                    x={node.x + 12}
                    y={node.y + 23}
                    className="fill-[var(--ink)] text-[0.75rem] font-semibold"
                  >
                    {truncate(node.label, labelMax)}
                  </text>
                  <rect
                    x={badgeX}
                    y={node.y + 12}
                    width={badgeWidth}
                    height={16}
                    rx={8}
                    className="fill-[var(--surface-subtle)]"
                  />
                  <text
                    x={badgeX + badgeWidth / 2}
                    y={node.y + 23}
                    textAnchor="middle"
                    className={cn("text-[0.5625rem] font-semibold tracking-[0.04em]", badgeClass)}
                  >
                    {badge}
                  </text>
                  <text
                    x={node.x + 12}
                    y={node.y + 42}
                    className="fill-[var(--muted)] text-[0.6875rem]"
                  >
                    {truncate(subtitleFor(node), subMax)}
                  </text>
                </g>
              );
            })}
          </g>
        </svg>
      </div>

      <p className="text-[0.75rem] leading-5 text-[var(--muted)]">
        Drag to pan · Click a node to inspect it and highlight its links. Positions are deterministic: the same report always draws the
        same layout.
      </p>
    </div>
  );
}
