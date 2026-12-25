export const SCHEMA_VERSION = "mirevox.observe.v1" as const;
export const NODE_LIMIT = 200;
export const PREVIEW_MAX = 280;

export type IngestPath =
  | "simulator"
  | "otlp"
  | "mirevox_event"
  | "router_hook"
  | "fixture";

export type Claim = "simulated" | "observed" | "declared" | "inferred" | "gap";

export type ContentPolicy = "omitted" | "digest_only" | "redacted_preview" | "full";

export type EventType =
  | "run.started"
  | "run.ended"
  | "model.call"
  | "context.injected"
  | "access.attempted"
  | "access.completed"
  | "access.failed"
  | "access.gap"
  | "scope.declared"
  | "scope.deviation"
  | "coverage.snapshot";

export interface Envelope {
  event_id: string;
  schema_version: typeof SCHEMA_VERSION;
  occurred_at: string;
  ingested_at: string;
  run_id: string;
  type: EventType;
  trace_id?: string;
  span_id?: string;
  parent_span_id?: string;
  conversation_id?: string;
  agent_id?: string;
  agent_name?: string;
  provider?: string;
  model?: string;
  harness?: string;
  ingest_path: IngestPath;
  claim: Claim;
  simulated: boolean;
  content_policy: ContentPolicy;
  source_ref?: string;
  raw?: Record<string, unknown>;
}

export type ObserveEvent = Envelope & Record<string, unknown>;

export interface DeclaredScope {
  scope_id: string;
  allowed_platforms: string[];
  allowed_locators: string[];
  allowed_tools: string[];
  allowed_actions: string[];
  allowed_environments: string[];
  denied_locators: string[];
  source: "operator_config" | "harness" | "router" | "lineage" | "stage_gate" | "simulator";
}

export interface RunRecord {
  run_id: string;
  chat_label: string;
  status: "live" | "completed" | "error" | "cancelled" | "unknown";
  simulated: boolean;
  started_at: string;
  ended_at?: string;
  question_preview?: string;
  output_preview?: string;
  declared_scope_id?: string;
  activity?: string;
  placement?: string;
  trace_id?: string;
  conversation_id?: string;
}

export interface GraphNode {
  id: string;
  label: string;
  kind: string;
  platform?: string;
  claim: Claim;
  simulated: boolean;
  gap?: boolean;
  collapsed?: boolean;
  event_id?: string;
  locator?: string;
  token_est?: number;
}

export interface GraphEdge {
  id: string;
  from: string;
  to: string;
  label: string;
  claim: Claim;
  simulated: boolean;
  in_flight?: boolean;
  deviation_kind?: string;
  event_id?: string;
}

export interface GraphView {
  mode: "context" | "access";
  collapsed: boolean;
  collapse_note?: string;
  nodes: GraphNode[];
  edges: GraphEdge[];
}

export interface BlastRadius {
  systems_touched: string[];
  highest_environment: string;
  unknown_environments: string[];
  simulated_prod: boolean;
  mutations: { count: number; items: string[] };
  context_platforms: string[];
  open_deviations: { kind: string; severity: string; explanation: string; simulated: boolean }[];
  coverage_percent: number;
  gap_count: number;
  simulated: boolean;
}

export interface CoverageView {
  otlp_spans_seen: number;
  native_events_seen: number;
  router_hooks_seen: number;
  simulator_events_seen: number;
  model_calls: number;
  injections_with_locator: number;
  injections_without_locator: number;
  access_events: number;
  black_box_hops: string[];
  notes: string[];
  simulation_active: boolean;
  declared_tools_never_observed: string[];
  gaps: string[];
}

export interface RunSnapshot {
  run: RunRecord;
  events: ObserveEvent[];
  context: GraphView;
  access: GraphView;
  blast_radius: BlastRadius;
  coverage: CoverageView;
  declared_scope: DeclaredScope | null;
  live: boolean;
}
