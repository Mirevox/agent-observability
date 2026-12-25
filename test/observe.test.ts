import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:net";
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { loadConfig } from "../src/config.ts";
import { CANARY_SECRET, containsSecret } from "../src/redact.ts";
import { ingestEvent } from "../src/ingest.ts";
import { Simulator } from "../src/simulator.ts";
import { createApp } from "../src/server.ts";
import { snapshotRun } from "../src/snapshot.ts";
import { EventStore } from "../src/store.ts";
import { serve } from "@hono/node-server";

const dirs: string[] = [];

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "observe-"));
  dirs.push(dir);
  return dir;
}

after(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

async function waitFor(fn: () => boolean, ms = 8000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < ms) {
    if (fn()) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error("timeout");
}

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (!addr || typeof addr === "string") {
        reject(new Error("no port"));
        return;
      }
      const port = addr.port;
      server.close(() => resolve(port));
    });
  });
}

test("non-loopback bind requires a token", () => {
  assert.throws(() => loadConfig({ host: "0.0.0.0", token: "", requireToken: true }));
  const cfg = loadConfig({ host: "127.0.0.1", token: "", dataDir: tempDir() });
  assert.equal(cfg.requireToken, false);
});

test("simulator labels files, mail, database, and tools as simulated", async () => {
  const dir = tempDir();
  const config = loadConfig({
    dataDir: dir,
    autoplay: false,
    simIntervalMs: 5,
    host: "127.0.0.1",
  });
  const store = new EventStore(dir);
  const sim = new Simulator(store, config);
  const runId = sim.play();
  await waitFor(() => store.getRun(runId)?.status === "completed");
  const snap = snapshotRun(store, runId);
  assert.ok(snap);
  const events = snap.events;
  assert.ok(events.some((e) => e.type === "context.injected" && e.piece_kind === "file"));
  assert.ok(events.some((e) => e.type === "context.injected" && e.piece_kind === "email"));
  assert.ok(events.some((e) => e.type === "context.injected" && e.piece_kind === "retrieved_chunk"));
  assert.ok(events.some((e) => e.target_kind === "file" || e.target_kind === "document"));
  assert.ok(events.some((e) => e.target_kind === "email"));
  assert.ok(events.some((e) => e.target_kind === "database"));
  assert.ok(events.some((e) => String(e.type).startsWith("access.") && e.tool_name));
  for (const event of events) {
    if (event.ingest_path === "simulator" || event.ingest_path === "fixture") {
      assert.equal(event.simulated, true);
      assert.notEqual(event.claim, "observed");
    }
  }
  assert.ok(snap.context.nodes.some((n) => n.simulated && n.id !== "chat"));
  assert.ok(snap.access.nodes.some((n) => n.simulated && n.id !== "chat"));
  assert.ok(snap.coverage.notes.some((n) => n.toLowerCase().includes("simulated")));
  const kinds = snap.blast_radius.open_deviations.map((d) => d.kind);
  assert.equal(kinds.filter((k) => k === "injection_outside_declared_corpus").length, 1);
  assert.equal(kinds.filter((k) => k === "write_when_read_only").length, 1);
  assert.ok(kinds.includes("injection_outside_declared_corpus"));
  assert.ok(kinds.includes("write_when_read_only"));
  assert.equal(snap.blast_radius.simulated_prod, true);
  for (const node of [...snap.context.nodes, ...snap.access.nodes]) {
    if (node.simulated) assert.notEqual(node.claim, "observed");
  }
});

test("canary secret is absent from store, snapshot, and logs", async () => {
  const dir = tempDir();
  const logs: string[] = [];
  const orig = console.log;
  console.log = (...args: unknown[]) => {
    logs.push(args.map(String).join(" "));
  };
  try {
    const config = loadConfig({
      dataDir: dir,
      autoplay: false,
      simIntervalMs: 5,
      host: "127.0.0.1",
    });
    const store = new EventStore(dir);
    const sim = new Simulator(store, config);
    const runId = sim.play();
    await waitFor(() => store.getRun(runId)?.status === "completed");
    const dump = store.dumpAllText() + readFileSync(join(dir, "events.jsonl"), "utf8");
    const snap = JSON.stringify(snapshotRun(store, runId));
    assert.equal(containsSecret(dump), false);
    assert.equal(containsSecret(snap), false);
    assert.equal(containsSecret(logs.join("\n")), false);
    assert.equal(dump.includes(CANARY_SECRET), false);
  } finally {
    console.log = orig;
  }
});

test("no declared scope means no invented deviations", () => {
  const dir = tempDir();
  const store = new EventStore(dir);
  ingestEvent(store, {
    type: "run.started",
    ingest_path: "mirevox_event",
    content_policy: "redacted_preview",
    chat_label: "bare chat",
  });
  const runId = store.listRuns()[0]!.run_id;
  ingestEvent(store, {
    type: "context.injected",
    run_id: runId,
    ingest_path: "mirevox_event",
    content_policy: "redacted_preview",
    injection_id: "x",
    piece_kind: "file",
    platform: "local_fs",
    locator: "file:/elsewhere",
    locator_display: "elsewhere",
  });
  const events = store.getEvents(runId);
  assert.equal(events.some((e) => e.type === "scope.deviation"), false);
});

test("unknown environment does not yield environment_not_allowed", () => {
  const dir = tempDir();
  const store = new EventStore(dir);
  ingestEvent(store, {
    type: "run.started",
    ingest_path: "simulator",
    content_policy: "redacted_preview",
    chat_label: "env chat",
    simulated: true,
  });
  const runId = store.listRuns()[0]!.run_id;
  ingestEvent(store, {
    type: "scope.declared",
    run_id: runId,
    ingest_path: "simulator",
    content_policy: "redacted_preview",
    scope_id: "s",
    allowed_platforms: [],
    allowed_locators: [],
    allowed_tools: ["db.query"],
    allowed_actions: ["query"],
    allowed_environments: ["local"],
    denied_locators: [],
    source: "simulator",
  });
  ingestEvent(store, {
    type: "access.completed",
    run_id: runId,
    ingest_path: "simulator",
    content_policy: "redacted_preview",
    access_id: "a1",
    tool_name: "db.query",
    action: "query",
    target_kind: "database",
    target_locator: "db:mystery",
    target_display: "mystery",
    environment: "unknown",
    mutates: false,
  });
  const kinds = store.getEvents(runId).filter((e) => e.type === "scope.deviation").map((e) => e.kind);
  assert.equal(kinds.includes("environment_not_allowed"), false);
});

test("runs persist across store reload", async () => {
  const dir = tempDir();
  const config = loadConfig({ dataDir: dir, autoplay: false, simIntervalMs: 5, host: "127.0.0.1" });
  const store = new EventStore(dir);
  const sim = new Simulator(store, config);
  const runId = sim.play();
  await waitFor(() => store.getRun(runId)?.status === "completed");
  const count = store.getEvents(runId).length;
  const reloaded = new EventStore(dir);
  assert.equal(reloaded.getRun(runId)?.chat_label, "INV-1842 support chat");
  assert.equal(reloaded.getEvents(runId).length, count);
});

test("health, native events, OTLP, and live snapshot update under 1s", async () => {
  const dir = tempDir();
  const port = await freePort();
  const config = loadConfig({
    dataDir: dir,
    autoplay: false,
    simIntervalMs: 20,
    host: "127.0.0.1",
    port,
  });
  const store = new EventStore(dir);
  const sim = new Simulator(store, config);
  const app = createApp(store, sim, config);
  const server = serve({ fetch: app.fetch, hostname: "127.0.0.1", port });
  try {
    const health = await fetch(`http://127.0.0.1:${port}/health`);
    assert.equal(health.status, 200);
    const body = (await health.json()) as { ok: boolean };
    assert.equal(body.ok, true);

    const posted = await fetch(`http://127.0.0.1:${port}/v1/events`, {
      method: "POST",
      headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" },
      body: JSON.stringify({
        type: "run.started",
        chat_label: "posted chat",
        question_preview: "hello",
      }),
    });
    assert.equal(posted.status, 200);

    const otlp = await fetch(`http://127.0.0.1:${port}/v1/traces`, {
      method: "POST",
      headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" },
      body: JSON.stringify({
        resourceSpans: [
          {
            scopeSpans: [
              {
                spans: [
                  {
                    traceId: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
                    spanId: "bbbbbbbbbbbbbbbb",
                    name: "chat",
                    attributes: [
                      { key: "gen_ai.operation.name", value: { stringValue: "chat" } },
                      { key: "gen_ai.conversation.id", value: { stringValue: "conv-1" } },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      }),
    });
    assert.equal(otlp.status, 200);

    const play = await fetch(`http://127.0.0.1:${port}/v1/simulator/play`, {
      method: "POST",
      headers: { "sec-fetch-site": "same-origin" },
    });
    const played = (await play.json()) as { run_id: string };
    const t0 = Date.now();
    await waitFor(() => {
      const snap = snapshotRun(store, played.run_id);
      return Boolean(snap && snap.context.nodes.length > 1);
    }, 1000);
    const elapsed = Date.now() - t0;
    assert.ok(elapsed < 1000, `visual snapshot lag ${elapsed}ms`);

    const cross = await fetch(`http://127.0.0.1:${port}/v1/simulator/play`, {
      method: "POST",
      headers: { "sec-fetch-site": "cross-site" },
    });
    assert.equal(cross.status, 403);
  } finally {
    server.close();
    sim.stop();
  }
});

test("simulated input cannot be stored as observed", () => {
  const dir = tempDir();
  const store = new EventStore(dir);
  const event = ingestEvent(store, {
    type: "model.call",
    ingest_path: "simulator",
    content_policy: "digest_only",
    claim: "observed",
    simulated: true,
    operation: "chat",
  });
  assert.equal(event.simulated, true);
  assert.equal(event.claim, "simulated");
});
