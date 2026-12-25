import { projectAccess, projectBlastRadius, projectContext, projectCoverage } from "./project.js";
import type { EventStore } from "./store.js";
import type { RunSnapshot } from "./types.js";

export function snapshotRun(store: EventStore, runId: string): RunSnapshot | undefined {
  const run = store.getRun(runId);
  if (!run) return undefined;
  const events = store.getEvents(runId);
  const scope = store.getScope(runId);
  const live = run.status === "live";
  const coverage = projectCoverage(run, events, scope, live);
  return {
    run,
    events,
    context: projectContext(run, events),
    access: projectAccess(run, events),
    blast_radius: projectBlastRadius(run, events, coverage),
    coverage,
    declared_scope: scope ?? null,
    live,
  };
}
