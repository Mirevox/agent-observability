import {
  NODE_LIMIT,
  type BlastRadius,
  type CoverageView,
  type DeclaredScope,
  type GraphEdge,
  type GraphNode,
  type GraphView,
  type ObserveEvent,
  type RunRecord,
} from "./types.js";

export function projectContext(run: RunRecord, events: ObserveEvent[]): GraphView {
  const nodes: GraphNode[] = [
    {
      id: "chat",
      label: run.chat_label || "This chat",
      kind: "chat",
      claim: run.simulated ? "simulated" : "observed",
      simulated: run.simulated,
    },
  ];
  const edges: GraphEdge[] = [];
  const injections = events.filter((event) => event.type === "context.injected");

  for (const event of injections) {
    const id = String(event.injection_id ?? event.event_id);
    const gap = event.claim === "gap" || !event.locator;
    nodes.push({
      id,
      label: String(event.locator_display ?? event.locator ?? "unnamed piece"),
      kind: String(event.piece_kind ?? "other"),
      platform: String(event.platform ?? "unknown"),
      claim: event.claim,
      simulated: event.simulated === true,
      gap,
      event_id: event.event_id,
      locator: event.locator ? String(event.locator) : undefined,
      token_est: typeof event.token_est === "number" ? event.token_est : undefined,
    });
    edges.push({
      id: `e_${id}`,
      from: "chat",
      to: id,
      label: gap ? "gap" : "window_present",
      claim: event.claim,
      simulated: event.simulated === true,
      event_id: event.event_id,
    });
  }

  return maybeCollapse("context", nodes, edges);
}

export function projectAccess(run: RunRecord, events: ObserveEvent[]): GraphView {
  const nodes: GraphNode[] = [
    {
      id: "chat",
      label: run.chat_label || "This chat",
      kind: "chat",
      claim: run.simulated ? "simulated" : "observed",
      simulated: run.simulated,
    },
  ];
  const edges: GraphEdge[] = [];
  const nodeIds = new Set(["chat"]);
  const byAccess = new Map<string, ObserveEvent[]>();

  for (const event of events) {
    if (
      event.type !== "access.attempted" &&
      event.type !== "access.completed" &&
      event.type !== "access.failed"
    ) {
      continue;
    }
    const accessId = String(event.access_id ?? event.event_id);
    const list = byAccess.get(accessId) ?? [];
    list.push(event);
    byAccess.set(accessId, list);
  }

  const deviations = events.filter((event) => event.type === "scope.deviation");

  for (const [accessId, list] of byAccess) {
    const latest = list[list.length - 1]!;
    const attempted = list.find((item) => item.type === "access.attempted");
    const done = list.find(
      (item) => item.type === "access.completed" || item.type === "access.failed",
    );
    const tool = String(latest.tool_name ?? "tool");
    const target = String(latest.target_display ?? latest.target_locator ?? tool);
    const nodeId = `svc_${target}`;
    if (!nodeIds.has(nodeId)) {
      nodeIds.add(nodeId);
      nodes.push({
        id: nodeId,
        label: target,
        kind: String(latest.target_kind ?? "unknown"),
        platform: String(latest.db_system ?? latest.mcp_server ?? latest.target_kind ?? ""),
        claim: latest.claim,
        simulated: latest.simulated === true,
        event_id: latest.event_id,
        locator: latest.target_locator ? String(latest.target_locator) : undefined,
      });
    }
    const related = deviations.find((dev) =>
      list.some((item) => item.event_id === dev.compared_event_id),
    );
    const action = String(latest.action ?? "access");
    const time = latest.occurred_at.slice(11, 19);
    edges.push({
      id: `acc_${accessId}`,
      from: "chat",
      to: nodeId,
      label: `${action} · ${time}`,
      claim: latest.claim,
      simulated: latest.simulated === true,
      in_flight: Boolean(attempted) && !done,
      deviation_kind: related ? String(related.kind) : undefined,
      event_id: (done ?? attempted ?? latest).event_id,
    });
  }

  return maybeCollapse("access", nodes, edges);
}

function maybeCollapse(
  mode: "context" | "access",
  nodes: GraphNode[],
  edges: GraphEdge[],
): GraphView {
  if (nodes.length <= NODE_LIMIT) {
    return { mode, collapsed: false, nodes, edges };
  }
  const chat = nodes.find((node) => node.id === "chat")!;
  const groups = new Map<string, GraphNode[]>();
  for (const node of nodes) {
    if (node.id === "chat") continue;
    const key = node.platform || node.kind || "other";
    const list = groups.get(key) ?? [];
    list.push(node);
    groups.set(key, list);
  }
  const collapsedNodes: GraphNode[] = [chat];
  const collapsedEdges: GraphEdge[] = [];
  for (const [key, members] of groups) {
    const id = `group_${key}`;
    collapsedNodes.push({
      id,
      label: `${key} (${members.length})`,
      kind: "collapsed",
      platform: key,
      claim: members.some((item) => item.simulated) ? "simulated" : "observed",
      simulated: members.some((item) => item.simulated),
      collapsed: true,
    });
    collapsedEdges.push({
      id: `e_${id}`,
      from: "chat",
      to: id,
      label: `${members.length} items`,
      claim: members.some((item) => item.simulated) ? "simulated" : "observed",
      simulated: members.some((item) => item.simulated),
    });
  }
  return {
    mode,
    collapsed: true,
    collapse_note: `This run passed ${NODE_LIMIT} nodes, so the graph is grouped by platform.`,
    nodes: collapsedNodes,
    edges: collapsedEdges,
  };
}

export function projectBlastRadius(
  run: RunRecord,
  events: ObserveEvent[],
  coverage: CoverageView,
): BlastRadius {
  const access = events.filter(
    (event) =>
      event.type === "access.completed" ||
      event.type === "access.failed" ||
      event.type === "access.attempted",
  );
  const systems = new Set<string>();
  const platforms = new Set<string>();
  const mutations: string[] = [];
  let highest = "none";
  const unknown: string[] = [];
  let simulatedProd = false;
  const rank: Record<string, number> = {
    none: 0,
    unknown: 1,
    local: 2,
    dev: 3,
    staging: 4,
    prod: 5,
  };

  for (const event of access) {
    const display = String(event.target_display ?? event.tool_name ?? "");
    if (display) systems.add(display);
    const env = String(event.environment ?? "unknown");
    if (env === "unknown") {
      const label = display || String(event.target_locator ?? "unknown target");
      if (!unknown.includes(label)) unknown.push(label);
    } else if ((rank[env] ?? 0) > (rank[highest] ?? 0)) {
      highest = env;
    }
    if (env === "prod" && (event.simulated === true || event.environment_claim === "simulated")) {
      simulatedProd = true;
    }
    if (event.mutates === true && event.type !== "access.attempted") {
      mutations.push(`${event.tool_name} ${event.action} ${event.target_display ?? ""}`.trim());
    }
  }

  for (const event of events) {
    if (event.type === "context.injected" && event.platform) {
      platforms.add(String(event.platform));
    }
  }

  const open = events
    .filter((event) => event.type === "scope.deviation" && event.severity !== "info")
    .map((event) => ({
      kind: String(event.kind),
      severity: String(event.severity),
      explanation: String(event.explanation),
      simulated: event.simulated === true,
    }));

  return {
    systems_touched: [...systems],
    highest_environment: highest,
    unknown_environments: unknown,
    simulated_prod: simulatedProd,
    mutations: { count: mutations.length, items: mutations },
    context_platforms: [...platforms],
    open_deviations: open,
    coverage_percent: coveragePercent(events),
    gap_count: coverage.gaps.length,
    simulated: run.simulated,
  };
}

export function projectCoverage(
  run: RunRecord,
  events: ObserveEvent[],
  scope: DeclaredScope | undefined,
  live: boolean,
): CoverageView {
  const modelCalls = events.filter((event) => event.type === "model.call").length;
  const injections = events.filter((event) => event.type === "context.injected");
  const access = events.filter((event) => String(event.type).startsWith("access."));
  const seenTools = new Set(
    access.map((event) => String(event.tool_name ?? "")).filter(Boolean),
  );
  const declaredNever = (scope?.allowed_tools ?? []).filter((tool) => !seenTools.has(tool));
  const gaps: string[] = [];
  for (const event of events) {
    if (event.claim === "gap" || event.type === "access.gap") {
      gaps.push(String(event.source_ref ?? event.type));
    }
  }
  if (injections.some((event) => !event.locator)) gaps.push("injection_without_locator");

  const notes = [
    run.simulated
      ? "Items on this run are simulated. They are not live files, mail, databases, or tool calls."
      : "This run is driven by received events.",
  ];
  if (!scope) notes.push("No declared scope is loaded for this chat.");
  if (live && run.simulated) notes.push("Simulation is active.");
  notes.push(
    "A vendor chat that never emits events would show gaps here unless traffic passed a gateway you control.",
  );

  return {
    otlp_spans_seen: events.filter((event) => event.ingest_path === "otlp").length,
    native_events_seen: events.filter((event) => event.ingest_path === "mirevox_event").length,
    router_hooks_seen: events.filter((event) => event.ingest_path === "router_hook").length,
    simulator_events_seen: events.filter(
      (event) => event.ingest_path === "simulator" || event.ingest_path === "fixture",
    ).length,
    model_calls: modelCalls,
    injections_with_locator: injections.filter((event) => Boolean(event.locator)).length,
    injections_without_locator: injections.filter((event) => !event.locator).length,
    access_events: access.length,
    black_box_hops: [
      "hosted Foundry / CoWork-style UI: no export",
      "consumer chat with no gateway: black box",
    ],
    notes,
    simulation_active: live && run.simulated,
    declared_tools_never_observed: run.status === "live" ? [] : declaredNever,
    gaps,
  };
}

function coveragePercent(events: ObserveEvent[]): number {
  const calls = events.filter((event) => event.type === "model.call");
  if (calls.length === 0) return 0;
  let covered = 0;
  for (const call of calls) {
    const span = call.span_id;
    const hit = events.some((event) => {
      if (event.type === "context.injected") {
        return !span || event.model_call_span_id === span || !event.model_call_span_id;
      }
      return String(event.type).startsWith("access.");
    });
    if (hit) covered += 1;
  }
  return Math.round((covered / calls.length) * 100);
}
