import { mkdirSync, readFileSync, writeFileSync, appendFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import type { DeclaredScope, ObserveEvent, RunRecord } from "./types.js";

export class EventStore {
  readonly dir: string;
  readonly logPath: string;
  readonly indexPath: string;
  private runs = new Map<string, RunRecord>();
  private events = new Map<string, ObserveEvent[]>();
  private scopes = new Map<string, DeclaredScope>();
  private listeners = new Set<(event: ObserveEvent) => void>();

  constructor(dir: string) {
    this.dir = dir;
    this.logPath = join(dir, "events.jsonl");
    this.indexPath = join(dir, "runs.json");
    mkdirSync(dir, { recursive: true });
    this.reload();
  }

  reload(): void {
    this.runs.clear();
    this.events.clear();
    this.scopes.clear();
    if (existsSync(this.indexPath)) {
      const parsed = JSON.parse(readFileSync(this.indexPath, "utf8")) as {
        runs: RunRecord[];
        scopes: Record<string, DeclaredScope>;
      };
      for (const run of parsed.runs ?? []) this.runs.set(run.run_id, run);
      for (const [id, scope] of Object.entries(parsed.scopes ?? {})) {
        this.scopes.set(id, scope);
      }
    }
    if (!existsSync(this.logPath)) return;
    const lines = readFileSync(this.logPath, "utf8").split("\n");
    for (const line of lines) {
      if (!line.trim()) continue;
      const event = JSON.parse(line) as ObserveEvent;
      const list = this.events.get(event.run_id) ?? [];
      list.push(event);
      this.events.set(event.run_id, list);
      if (event.type === "scope.declared") {
        this.scopes.set(event.run_id, scopeFromEvent(event));
      }
    }
  }

  onEvent(listener: (event: ObserveEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  listRuns(): RunRecord[] {
    return [...this.runs.values()].sort((a, b) => b.started_at.localeCompare(a.started_at));
  }

  getRun(runId: string): RunRecord | undefined {
    return this.runs.get(runId);
  }

  getEvents(runId: string): ObserveEvent[] {
    return [...(this.events.get(runId) ?? [])];
  }

  getScope(runId: string): DeclaredScope | undefined {
    return this.scopes.get(runId);
  }

  findRun(opts: {
    run_id?: string;
    trace_id?: string;
    conversation_id?: string;
  }): RunRecord | undefined {
    if (opts.run_id && this.runs.has(opts.run_id)) return this.runs.get(opts.run_id);
    if (opts.trace_id) {
      for (const run of this.runs.values()) {
        if (run.trace_id && run.trace_id === opts.trace_id) return run;
      }
    }
    if (opts.conversation_id) {
      for (const run of this.runs.values()) {
        if (run.conversation_id && run.conversation_id === opts.conversation_id) return run;
      }
    }
    return undefined;
  }

  upsertRun(run: RunRecord): void {
    this.runs.set(run.run_id, run);
    this.persistIndex();
  }

  setScope(runId: string, scope: DeclaredScope): void {
    this.scopes.set(runId, scope);
    this.persistIndex();
  }

  append(event: ObserveEvent): void {
    const list = this.events.get(event.run_id) ?? [];
    list.push(event);
    this.events.set(event.run_id, list);
    appendFileSync(this.logPath, `${JSON.stringify(event)}\n`, "utf8");
    if (event.type === "scope.declared") {
      this.scopes.set(event.run_id, scopeFromEvent(event));
    }
    this.persistIndex();
    for (const listener of this.listeners) listener(event);
  }

  dumpAllText(): string {
    const events = [...this.events.values()].flat();
    return JSON.stringify({ runs: this.listRuns(), events, scopes: Object.fromEntries(this.scopes) });
  }

  private persistIndex(): void {
    writeFileSync(
      this.indexPath,
      JSON.stringify(
        {
          runs: this.listRuns(),
          scopes: Object.fromEntries(this.scopes),
        },
        null,
        2,
      ),
      "utf8",
    );
  }
}

function scopeFromEvent(event: ObserveEvent): DeclaredScope {
  return {
    scope_id: String(event.scope_id ?? ""),
    allowed_platforms: asStringArray(event.allowed_platforms),
    allowed_locators: asStringArray(event.allowed_locators),
    allowed_tools: asStringArray(event.allowed_tools),
    allowed_actions: asStringArray(event.allowed_actions),
    allowed_environments: asStringArray(event.allowed_environments),
    denied_locators: asStringArray(event.denied_locators),
    source: (event.source as DeclaredScope["source"]) ?? "simulator",
  };
}

function asStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.map(String) : [];
}
