/**
 * Single source of truth for product branding.
 * Change `name` (or `tagline`) here and it updates across the entire UI.
 */
export const BRAND = {
  name: "AgentRoot",
  mark: "AR",
  tagline: "Agent surface workbench",
  get title() {
    return `${this.name} — ${this.tagline}`;
  },
  get assistantTitle() {
    return `Ask ${this.name}`;
  },
  description:
    "AgentRoot probes a site's agent manifest, network, actions and peers. Inspect conformance, risk and topology, then generate verified patches.",
} as const;
