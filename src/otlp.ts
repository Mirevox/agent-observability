import type { IngestInput } from "./ingest.js";

/** Pinned to OpenTelemetry GenAI semantic conventions, Development / v0.1.0 (December 2026). */

type Attr = { key?: string; value?: { stringValue?: string; intValue?: string | number; boolValue?: boolean; doubleValue?: number } };

interface OtlpSpan {
  traceId?: string;
  spanId?: string;
  parentSpanId?: string;
  name?: string;
  startTimeUnixNano?: string;
  attributes?: Attr[];
}

export function mapOtlpTraces(body: unknown): IngestInput[] {
  const spans = collectSpans(body);
  const out: IngestInput[] = [];
  for (const span of spans) {
    const attrs = attrMap(span.attributes ?? []);
    const op = str(attrs["gen_ai.operation.name"]) ?? span.name ?? "";
    const trace_id = span.traceId;
    const span_id = span.spanId;
    const parent_span_id = span.parentSpanId;
    const conversation_id = str(attrs["gen_ai.conversation.id"]);
    const base = {
      ingest_path: "otlp" as const,
      content_policy: "redacted_preview" as const,
      simulated: false,
      claim: "observed" as const,
      trace_id,
      span_id,
      parent_span_id,
      conversation_id,
      provider: str(attrs["gen_ai.provider.name"]),
      model: str(attrs["gen_ai.request.model"]),
      source_ref: span.name,
      occurred_at: nanoToIso(span.startTimeUnixNano),
    };

    if (op.includes("execute_tool") || span.name?.includes("execute_tool")) {
      out.push({
        ...base,
        type: "access.completed",
        access_id: str(attrs["gen_ai.tool.call.id"]) ?? span_id ?? "otlp-tool",
        tool_name: str(attrs["gen_ai.tool.name"]) ?? "unknown_tool",
        tool_type: str(attrs["gen_ai.tool.type"]),
        tool_call_id: str(attrs["gen_ai.tool.call.id"]),
        action: "execute",
        target_kind: "unknown",
        target_locator: str(attrs["gen_ai.tool.name"]) ?? "unknown",
        target_display: str(attrs["gen_ai.tool.name"]) ?? "unknown tool",
        environment: "unknown",
        environment_claim: "observed",
        mutates: false,
      });
      continue;
    }

    if (op.includes("retrieval") || span.name?.includes("retrieval")) {
      const dataSource = str(attrs["gen_ai.data_source.id"]);
      out.push({
        ...base,
        type: "context.injected",
        injection_id: span_id ?? "otlp-retrieval",
        piece_kind: "retrieved_chunk",
        platform: "unknown",
        locator: dataSource ?? "",
        locator_display: dataSource ?? "retrieval happened; documents not exported",
        claim: dataSource ? "observed" : "gap",
      });
      continue;
    }

    if (
      op.includes("chat") ||
      op.includes("generate_content") ||
      span.name?.includes("chat")
    ) {
      out.push({
        ...base,
        type: "model.call",
        operation: op || "chat",
        input_tokens: num(attrs["gen_ai.usage.input_tokens"]),
        output_tokens: num(attrs["gen_ai.usage.output_tokens"]),
      });
    }
  }
  return out;
}

function collectSpans(body: unknown): OtlpSpan[] {
  if (!body || typeof body !== "object") return [];
  const root = body as { resourceSpans?: unknown[]; resource_spans?: unknown[] };
  const resources = root.resourceSpans ?? root.resource_spans ?? [];
  const spans: OtlpSpan[] = [];
  for (const resource of resources) {
    if (!resource || typeof resource !== "object") continue;
    const rec = resource as { scopeSpans?: unknown[]; scope_spans?: unknown[] };
    for (const scope of rec.scopeSpans ?? rec.scope_spans ?? []) {
      if (!scope || typeof scope !== "object") continue;
      const list = (scope as { spans?: OtlpSpan[] }).spans ?? [];
      spans.push(...list);
    }
  }
  return spans;
}

function attrMap(attrs: Attr[]): Record<string, Attr["value"]> {
  const out: Record<string, Attr["value"]> = {};
  for (const attr of attrs) {
    if (attr.key) out[attr.key] = attr.value;
  }
  return out;
}

function str(value: Attr["value"] | undefined): string | undefined {
  return value?.stringValue;
}

function num(value: Attr["value"] | undefined): number | undefined {
  if (!value) return undefined;
  if (value.intValue !== undefined) return Number(value.intValue);
  if (value.doubleValue !== undefined) return value.doubleValue;
  return undefined;
}

function nanoToIso(nano?: string): string | undefined {
  if (!nano) return undefined;
  const ms = Number(BigInt(nano) / 1000000n);
  if (!Number.isFinite(ms)) return undefined;
  return new Date(ms).toISOString();
}
