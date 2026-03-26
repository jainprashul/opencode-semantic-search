import type { SemanticStore } from "../store/sqlite";

const ROUTING_STATE_KEY = "routing_recent";
const MAX_ROUTING_EVENTS = 25;

export interface RoutingOutcome {
  at: string;
  route: "semantic" | "ripgrep";
  reason: string;
  patternPreview: string;
  results?: number;
  providerHealthy?: boolean;
  indexedChunks?: number;
}

function safeParse(value: string | null): RoutingOutcome[] {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item) => {
      return Boolean(item) && typeof item === "object";
    }) as RoutingOutcome[];
  } catch {
    return [];
  }
}

export function getRecentRoutingOutcomes(store: SemanticStore): RoutingOutcome[] {
  return safeParse(store.getSyncState(ROUTING_STATE_KEY));
}

export function appendRoutingOutcome(store: SemanticStore, outcome: RoutingOutcome): void {
  const current = safeParse(store.getSyncState(ROUTING_STATE_KEY));
  const next = [outcome, ...current].slice(0, MAX_ROUTING_EVENTS);
  store.setSyncState(ROUTING_STATE_KEY, JSON.stringify(next));
}
