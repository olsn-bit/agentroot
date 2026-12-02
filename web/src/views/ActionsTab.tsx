import { Play } from "lucide-react";
import { Card, EmptyState, StatusTag } from "@/components/Primitives";
import { useWorkbench } from "@/store";
import { cn } from "@/lib/utils";
import { effectLabel } from "@engine/ui/format.mjs";

type Effect = "read" | "write" | "irreversible";

interface ActionEntry {
  name: string;
  effect: Effect;
  description: string;
  origins: string[];
  bridge: boolean;
}

const EFFECT_RANK: Record<Effect, number> = { read: 0, write: 1, irreversible: 2 };
const EFFECT_ORDER: Effect[] = ["read", "write", "irreversible"];

const testButton =
  "inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-[6px] border border-[var(--border)] bg-[var(--surface)] px-2 text-[0.75rem] font-medium text-[var(--ink-2)] transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ink)] focus-visible:ring-offset-1 focus-visible:ring-offset-[var(--surface)] sm:min-h-[30px]";

function normalizeEffect(value: unknown): Effect | null {
  return value === "read" || value === "write" || value === "irreversible" ? value : null;
}

function normalizeOrigins(value: unknown): string[] {
  if (typeof value === "string" && value.trim()) return [value.trim()];
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string" && item.trim().length > 0);
}

function definitionsOf(report: any): any[] {
  const manifest = report?.artifacts?.manifest;
  const actions = manifest?.actions;
  const definitions: any[] = [];

  if (Array.isArray(report?.actions)) definitions.push(...report.actions);
  if (actions && typeof actions === "object") {
    for (const key of ["agentTools", "catalog", "actions", "items", "tools"]) {
      if (Array.isArray(actions[key])) definitions.push(...actions[key]);
    }
  }
  for (const key of ["bridge_actions", "action_catalog", "actions_catalog"]) {
    if (Array.isArray(manifest?.[key])) definitions.push(...manifest[key]);
  }
  return definitions;
}

function actionEntries(report: any): ActionEntry[] {
  const manifest = report?.artifacts?.manifest;
  const actions = manifest?.actions;
  const effectMap =
    report?.actionEffects && typeof report.actionEffects === "object" ? report.actionEffects : {};
  const defaultOrigins = normalizeOrigins(
    actions?.callerOrigins ?? actions?.caller_origins ?? manifest?.bridge_caller_origins,
  );
  const bridge = Boolean(actions?.bridge);
  const byName = new Map<string, ActionEntry>();

  for (const definition of definitionsOf(report)) {
    if (typeof definition === "string") {
      if (!byName.has(definition)) {
        byName.set(definition, {
          name: definition,
          effect: normalizeEffect(effectMap[definition]) || "read",
          description: "",
          origins: defaultOrigins,
          bridge,
        });
      }
      continue;
    }
    if (!definition || typeof definition !== "object") continue;

    const name = String(
      definition.name || definition.id || definition.action || definition.tool || "",
    ).trim();
    if (!name) continue;

    const declaredOrigins = normalizeOrigins(
      definition.callerOrigins ??
        definition.caller_origins ??
        definition.allowedOrigins ??
        definition.allowed_origins ??
        definition.callers,
    );
    const previous = byName.get(name);
    byName.set(name, {
      name,
      effect:
        normalizeEffect(
          definition.effect ?? definition.risk ?? definition.riskTier ?? definition.risk_tier,
        ) ||
        normalizeEffect(effectMap[name]) ||
        previous?.effect ||
        "read",
      description: String(definition.description || previous?.description || "").trim(),
      origins: declaredOrigins.length > 0 ? declaredOrigins : previous?.origins || defaultOrigins,
      bridge,
    });
  }

  for (const [name, effect] of Object.entries(effectMap)) {
    if (byName.has(name)) continue;
    byName.set(name, {
      name,
      effect: normalizeEffect(effect) || "read",
      description: "",
      origins: defaultOrigins,
      bridge,
    });
  }

  return [...byName.values()].sort((left, right) => {
    const rank = EFFECT_RANK[left.effect] - EFFECT_RANK[right.effect];
    return rank !== 0 ? rank : left.name.localeCompare(right.name);
  });
}

function tagKind(effect: Effect): "pass" | "warn" | "fail" | "neutral" {
  if (effect === "irreversible") return "fail";
  if (effect === "write") return "warn";
  return "neutral";
}

export function ActionsTab({ report }: { report: any }) {
  const setTab = useWorkbench((s) => s.setTab);
  const actions = actionEntries(report);
  const counts = {
    read: actions.filter((action) => action.effect === "read").length,
    write: actions.filter((action) => action.effect === "write").length,
    irreversible: actions.filter((action) => action.effect === "irreversible").length,
  };
  const bridgeDeclared = Boolean(report?.artifacts?.manifest?.actions?.bridge);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-1 px-0.5">
        <h2 className="text-[0.8125rem] font-medium text-[var(--ink)]">Published actions</h2>
        <p className="text-[0.75rem] text-[var(--muted)]">
          <span className="tabular-nums text-[var(--ink-2)]">{counts.read}</span> read ·{" "}
          <span className="tabular-nums text-[var(--ink-2)]">{counts.write}</span> write ·{" "}
          <span className="tabular-nums text-[var(--ink-2)]">{counts.irreversible}</span>{" "}
          irreversible · {bridgeDeclared ? "bridge declared" : "no bridge"}
        </p>
      </div>

      {actions.length === 0 ? (
        <Card className="p-0">
          <div className="px-4 py-8">
            <EmptyState
              title="No actions are published"
              description="The manifest lists no website actions, so partner networks have nothing to call."
            />
          </div>
        </Card>
      ) : (
        <div className="flex flex-col gap-4">
          {EFFECT_ORDER.map((effect) => {
            const group = actions.filter((action) => action.effect === effect);
            if (group.length === 0) return null;
            return (
              <section key={effect} aria-label={`${effectLabel(effect)} actions`}>
                <h3 className="flex items-baseline gap-1.5 px-0.5 pb-1 text-[0.75rem] font-medium text-[var(--muted)]">
                  {effectLabel(effect)}
                  <span className="tabular-nums">{group.length}</span>
                </h3>
                <Card className="p-0">
                  <ul className="divide-y divide-[var(--border)]">
                    {group.map((action) => {
                      const publicAccess = action.origins.includes("*");
                      return (
                        <li
                          key={action.name}
                          className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-start sm:justify-between"
                        >
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-mono text-[0.78125rem] font-medium text-[var(--ink)]">
                                {action.name}
                              </span>
                              <StatusTag kind={tagKind(action.effect)} label={effectLabel(action.effect)} />
                              <span
                                className={cn(
                                  "inline-flex items-center gap-1 rounded-full border border-[var(--border)] px-2 py-0.5 text-[0.75rem] text-[var(--muted)]",
                                )}
                              >
                                {action.bridge
                                  ? publicAccess
                                    ? "Public bridge"
                                    : "Scoped bridge"
                                  : "No bridge"}
                              </span>
                            </div>
                            <p className="mt-1 text-[0.78125rem] leading-relaxed text-[var(--ink-2)]">
                              {action.description || "No description was published."}
                            </p>
                            {action.origins.length > 0 && (
                              <p
                                className="mt-1 truncate font-mono text-[0.75rem] text-[var(--muted)]"
                                title={action.origins.join(", ")}
                              >
                                {action.origins.join(", ")}
                              </p>
                            )}
                          </div>

                          <button
                            type="button"
                            onClick={() => setTab("playground")}
                            className={testButton}
                          >
                            <Play className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
                            Test in Playground
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </Card>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
