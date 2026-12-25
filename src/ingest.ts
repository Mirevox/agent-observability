import { newId, newRunId, nowIso } from "./ids.js";
import { digestOf, previewOf, sanitizeUnknown } from "./redact.js";
import { deviationsForEvent, inDeclaredScope } from "./scope.js";
import type { EventStore } from "./store.js";
import {
  SCHEMA_VERSION,
  type Claim,
  type ContentPolicy,
  type IngestPath,
  type ObserveEvent,
  type RunRecord,
} from "./types.js";

export interface IngestInput {
  type: string;
  ingest_path: IngestPath;
  content_policy: ContentPolicy;
  run_id?: string;
  trace_id?: string;
  conversation_id?: string;
  occurred_at?: string;
  simulated?: boolean;
  claim?: Claim;
  raw_body?: string;
  raw_args?: string;
  raw_result?: string;
  [key: string]: unknown;
}

export function applyClaimRules(input: IngestInput): { simulated: boolean; claim: Claim } {
  const simulatorPath = input.ingest_path === "simulator" || input.ingest_path === "fixture";
  if (input.type === "scope.declared") {
    return { simulated: simulatorPath || input.simulated === true, claim: "declared" };
  }
  if (input.type === "access.gap" || input.claim === "gap") {
    return { simulated: simulatorPath || input.simulated === true, claim: "gap" };
  }
  if (simulatorPath) {
    return { simulated: true, claim: "simulated" };
  }
  if (input.simulated === true) {
    return { simulated: true, claim: input.claim === "declared" ? "declared" : "simulated" };
  }
  const claim = input.claim && input.claim !== "simulated" ? input.claim : "observed";
  return { simulated: false, claim: claim === "observed" ? "observed" : claim };
}

export function ingestEvent(store: EventStore, input: IngestInput): ObserveEvent {
  const { simulated, claim } = applyClaimRules(input);
  if (simulated && claim === "observed") {
    throw new Error("Simulated events cannot be stored with claim=observed.");
  }

  let run = store.findRun({
    run_id: input.run_id,
    trace_id: input.trace_id,
    conversation_id: input.conversation_id,
  });

  if (!run) {
    const runId = input.run_id || newRunId();
    run = {
      run_id: runId,
      chat_label: String(input.chat_label ?? "Uncorrelated chat"),
      status: "live",
      simulated,
      started_at: input.occurred_at ?? nowIso(),
      question_preview: previewOf(
        typeof input.question_preview === "string" ? input.question_preview : undefined,
        input.content_policy,
      ),
      declared_scope_id:
        typeof input.declared_scope_id === "string" ? input.declared_scope_id : undefined,
      activity: typeof input.activity === "string" ? input.activity : undefined,
      placement: typeof input.placement === "string" ? input.placement : "unknown",
      trace_id: input.trace_id,
      conversation_id: input.conversation_id,
    };
    store.upsertRun(run);
  }

  const policy = input.content_policy;
  const body = typeof input.raw_body === "string" ? input.raw_body : undefined;
  const args = typeof input.raw_args === "string" ? input.raw_args : undefined;
  const result = typeof input.raw_result === "string" ? input.raw_result : undefined;

  const event: ObserveEvent = {
    event_id: typeof input.event_id === "string" ? input.event_id : newId("evt"),
    schema_version: SCHEMA_VERSION,
    occurred_at: input.occurred_at ?? nowIso(),
    ingested_at: nowIso(),
    run_id: run.run_id,
    type: input.type as ObserveEvent["type"],
    ingest_path: input.ingest_path,
    claim,
    simulated,
    content_policy: policy === "full" ? "redacted_preview" : policy,
  };

  copyOptional(event, input, [
    "trace_id",
    "span_id",
    "parent_span_id",
    "conversation_id",
    "agent_id",
    "agent_name",
    "provider",
    "model",
    "harness",
    "source_ref",
    "question_preview",
    "declared_scope_id",
    "activity",
    "placement",
    "chat_label",
    "status",
    "output_preview",
    "operation",
    "input_tokens",
    "output_tokens",
    "window_token_est",
    "compacted",
    "finish_reason",
    "injection_id",
    "model_call_span_id",
    "piece_kind",
    "platform",
    "locator",
    "locator_display",
    "data_source_id",
    "chunk_id",
    "repo_id",
    "commit_sha",
    "byte_length",
    "token_est",
    "rank",
    "score",
    "retrieval_query_digest",
    "access_id",
    "tool_name",
    "tool_type",
    "tool_call_id",
    "action",
    "target_kind",
    "target_locator",
    "target_display",
    "environment",
    "environment_claim",
    "mutates",
    "row_count",
    "byte_count",
    "mcp_server",
    "mcp_method",
    "http_host",
    "db_system",
    "db_name",
    "scope_id",
    "allowed_platforms",
    "allowed_locators",
    "allowed_tools",
    "allowed_actions",
    "allowed_environments",
    "denied_locators",
    "source",
    "deviation_id",
    "kind",
    "compared_event_id",
    "severity",
    "explanation",
    "otlp_spans_seen",
    "native_events_seen",
    "router_hooks_seen",
    "simulator_events_seen",
    "model_calls",
    "injections_with_locator",
    "injections_without_locator",
    "access_events",
    "black_box_hops",
    "notes",
  ]);

  if (typeof event.question_preview === "string") {
    event.question_preview = previewOf(event.question_preview, policy);
  }
  if (typeof event.output_preview === "string") {
    event.output_preview = previewOf(event.output_preview, policy);
  }

  if (body) {
    event.content_digest = digestOf(body);
    event.byte_length = Buffer.byteLength(body);
    const preview = previewOf(body, policy);
    if (preview) event.preview = preview;
    if (policy === "omitted") event.content_present = false;
    else event.content_present = policy !== "digest_only";
  } else if (typeof input.preview === "string") {
    event.preview = previewOf(input.preview, policy);
    event.content_present = Boolean(event.preview);
  } else if (input.content_digest) {
    event.content_digest = input.content_digest;
    event.content_present = false;
  }

  if (args) {
    event.args_digest = digestOf(args);
    const preview = previewOf(args, policy);
    if (preview) event.args_preview = preview;
  } else if (typeof input.args_preview === "string") {
    event.args_preview = previewOf(input.args_preview, policy);
  }

  if (result) {
    event.result_digest = digestOf(result);
    const preview = previewOf(result, policy);
    if (preview) event.result_preview = preview;
  } else if (typeof input.result_preview === "string") {
    event.result_preview = previewOf(input.result_preview, policy);
  }

  if (event.type === "access.attempted" || event.type === "access.completed" || event.type === "access.failed") {
    if (!event.environment) event.environment = "unknown";
    if (!event.environment_claim) {
      event.environment_claim = simulated ? "simulated" : "observed";
    }
  }

  const scope = store.getScope(run.run_id);
  if (event.type === "context.injected") {
    event.in_declared_scope = inDeclaredScope(
      scope,
      String(event.locator ?? ""),
      event.platform ? String(event.platform) : undefined,
    );
  }
  if (
    event.type === "access.attempted" ||
    event.type === "access.completed" ||
    event.type === "access.failed"
  ) {
    event.in_declared_scope = inDeclaredScope(
      scope,
      String(event.target_locator ?? ""),
      undefined,
    );
  }

  const preserved = sanitizeUnknown(input.raw ?? extraFields(input));
  if (preserved && typeof preserved === "object" && Object.keys(preserved as object).length) {
    event.raw = preserved as Record<string, unknown>;
  }

  store.append(event);
  updateRunFromEvent(store, run, event);

  if (event.type === "scope.declared") {
    store.setScope(run.run_id, {
      scope_id: String(event.scope_id ?? ""),
      allowed_platforms: asStringArray(event.allowed_platforms),
      allowed_locators: asStringArray(event.allowed_locators),
      allowed_tools: asStringArray(event.allowed_tools),
      allowed_actions: asStringArray(event.allowed_actions),
      allowed_environments: asStringArray(event.allowed_environments),
      denied_locators: asStringArray(event.denied_locators),
      source: (event.source as "simulator") ?? "simulator",
    });
  }

  const latestScope = store.getScope(run.run_id);
  const prior = store.getEvents(run.run_id);
  for (const deviation of deviationsForEvent(event, latestScope, prior)) {
    store.append(deviation);
  }

  return event;
}

function updateRunFromEvent(store: EventStore, run: RunRecord, event: ObserveEvent): void {
  const next = { ...run };
  if (event.simulated) next.simulated = true;
  if (typeof event.chat_label === "string") next.chat_label = event.chat_label;
  if (typeof event.question_preview === "string") next.question_preview = event.question_preview;
  if (typeof event.declared_scope_id === "string") next.declared_scope_id = event.declared_scope_id;
  if (typeof event.activity === "string") next.activity = event.activity;
  if (typeof event.placement === "string") next.placement = event.placement;
  if (event.trace_id) next.trace_id = event.trace_id;
  if (event.conversation_id) next.conversation_id = event.conversation_id;
  if (event.type === "run.ended") {
    next.status =
      event.status === "error" || event.status === "cancelled" || event.status === "unknown"
        ? event.status
        : "completed";
    next.ended_at = event.occurred_at;
    if (typeof event.output_preview === "string") next.output_preview = event.output_preview;
  }
  store.upsertRun(next);
}

function copyOptional(target: ObserveEvent, source: IngestInput, keys: string[]): void {
  for (const key of keys) {
    if (source[key] !== undefined) target[key] = source[key];
  }
}

function extraFields(input: IngestInput): Record<string, unknown> {
  const skip = new Set([
    "raw_body",
    "raw_args",
    "raw_result",
    "content_policy",
    "ingest_path",
  ]);
  const extra: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) {
    if (!skip.has(key)) extra[key] = value;
  }
  return extra;
}

function asStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.map(String) : [];
}
