import { loadDeclaredScope, type Config } from "./config.js";
import { demoFixture } from "./fixture.js";
import { newRunId } from "./ids.js";
import { ingestEvent } from "./ingest.js";
import { projectCoverage } from "./project.js";
import type { EventStore } from "./store.js";

export class Simulator {
  private timer: NodeJS.Timeout | undefined;
  private playing = false;
  currentRunId: string | undefined;

  constructor(
    private readonly store: EventStore,
    private readonly config: Config,
  ) {}

  get isPlaying(): boolean {
    return this.playing;
  }

  stop(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    this.playing = false;
  }

  play(): string {
    this.stop();
    const scope = loadDeclaredScope(this.config.scopeFile);
    const runId = newRunId();
    this.currentRunId = runId;
    this.playing = true;
    const beats = demoFixture(scope);
    let index = 0;

    const step = () => {
      if (!this.playing) return;
      const beat = beats[index];
      if (!beat) {
        this.emitCoverage(runId);
        this.playing = false;
        return;
      }
      ingestEvent(this.store, {
        ...beat.event,
        type: String(beat.event.type),
        run_id: runId,
        ingest_path: "simulator",
        content_policy: this.config.contentPolicy,
        simulated: true,
      });
      index += 1;
      if (index === 3 || index === 10 || index === beats.length) {
        this.emitCoverage(runId);
      }
      this.timer = setTimeout(step, beat.delay_ms ?? this.config.simIntervalMs);
    };

    step();
    return runId;
  }

  private emitCoverage(runId: string): void {
    const run = this.store.getRun(runId);
    if (!run) return;
    const events = this.store.getEvents(runId);
    const coverage = projectCoverage(run, events, this.store.getScope(runId), run.status === "live");
    ingestEvent(this.store, {
      type: "coverage.snapshot",
      run_id: runId,
      ingest_path: "simulator",
      content_policy: this.config.contentPolicy,
      simulated: true,
      ...coverage,
      notes: coverage.notes,
    });
  }
}
