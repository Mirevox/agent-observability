import { readFileSync, existsSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { serve } from "@hono/node-server";
import { Hono } from "hono";
import type { Config } from "./config.js";
import { ingestEvent, type IngestInput } from "./ingest.js";
import { logError, logInfo } from "./log.js";
import { mapOtlpTraces } from "./otlp.js";
import { snapshotRun } from "./snapshot.js";
import type { Simulator } from "./simulator.js";
import type { EventStore } from "./store.js";
import type { ContentPolicy, IngestPath, ObserveEvent } from "./types.js";

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".json": "application/json; charset=utf-8",
  ".ico": "image/x-icon",
};

export function createApp(store: EventStore, simulator: Simulator, config: Config): Hono {
  const app = new Hono();
  const publicDir = resolve("public");

  app.use("*", async (c, next) => {
    const method = c.req.method.toUpperCase();
    if (method !== "GET" && method !== "HEAD" && method !== "OPTIONS") {
      const site = c.req.header("sec-fetch-site");
      if (site && site !== "same-origin" && site !== "none") {
        return c.json({ error: "cross-site write refused" }, 403);
      }
    }
    if (config.requireToken && c.req.path.startsWith("/v1")) {
      const header = c.req.header("authorization") ?? "";
      const bearer = header.startsWith("Bearer ") ? header.slice(7) : "";
      const query = c.req.query("token") ?? "";
      const cookie = parseCookie(c.req.header("cookie") ?? "").observe_token ?? "";
      if (bearer !== config.token && query !== config.token && cookie !== config.token) {
        return c.json({ error: "token required" }, 401);
      }
    }
    await next();
  });

  app.get("/favicon.ico", (c) => c.body(null, 204));

  app.get("/health", (c) =>
    c.json({
      ok: true,
      module: "agent-observability",
      simulated_default: true,
    }),
  );

  app.get("/v1/runs", (c) => c.json({ runs: store.listRuns() }));

  app.get("/v1/runs/:id", (c) => {
    const snap = snapshotRun(store, c.req.param("id"));
    if (!snap) return c.json({ error: "run not found" }, 404);
    return c.json(snap);
  });

  app.get("/v1/runs/:id/events", (c) => {
    const run = store.getRun(c.req.param("id"));
    if (!run) return c.json({ error: "run not found" }, 404);
    return c.json({ events: store.getEvents(run.run_id) });
  });

  app.get("/v1/runs/:id/stream", (c) => {
    const runId = c.req.param("id");
    if (!store.getRun(runId)) return c.json({ error: "run not found" }, 404);
    const encoder = new TextEncoder();
    let unsubscribe = () => {};
    const stream = new ReadableStream({
      start(controller) {
        const send = (event: ObserveEvent) => {
          if (event.run_id !== runId) return;
          controller.enqueue(encoder.encode(`data: ${JSON.stringify({ event_id: event.event_id, type: event.type })}\n\n`));
        };
        unsubscribe = store.onEvent(send);
        controller.enqueue(encoder.encode(`data: ${JSON.stringify({ type: "hello", run_id: runId })}\n\n`));
      },
      cancel() {
        unsubscribe();
      },
    });
    return new Response(stream, {
      headers: {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
      },
    });
  });

  app.post("/v1/simulator/play", (c) => {
    const runId = simulator.play();
    logInfo("simulator started", { run_id: runId });
    return c.json({ run_id: runId, simulated: true });
  });

  app.post("/v1/events", async (c) => {
    const body = (await c.req.json()) as IngestInput | IngestInput[];
    const items = Array.isArray(body) ? body : [body];
    const stored = [];
    for (const item of items) {
      if (!item || typeof item !== "object" || !item.type) {
        return c.json({ error: "each event needs a type" }, 400);
      }
      stored.push(
        ingestEvent(store, {
          ...item,
          type: item.type,
          ingest_path: (item.ingest_path as IngestPath) ?? "mirevox_event",
          content_policy: (item.content_policy as ContentPolicy) ?? config.contentPolicy,
        }),
      );
    }
    return c.json({ stored: stored.map((event) => event.event_id), run_id: stored[0]?.run_id });
  });

  app.post("/v1/traces", async (c) => {
    const body = await c.req.json();
    const mapped = mapOtlpTraces(body);
    const stored = mapped.map((item) =>
      ingestEvent(store, { ...item, content_policy: config.contentPolicy }),
    );
    return c.json({
      accepted: stored.length,
      note: "OTLP mapping is schema-ready. Unknown attributes are ignored.",
      run_ids: [...new Set(stored.map((event) => event.run_id))],
    });
  });

  app.get("/*", (c) => {
    const urlPath = c.req.path === "/" ? "/index.html" : c.req.path;
    const file = safePublicPath(publicDir, urlPath);
    if (!file || !existsSync(file)) return c.text("Not found", 404);
    const body = readFileSync(file);
    return new Response(body, {
      headers: { "Content-Type": MIME[extname(file)] ?? "application/octet-stream" },
    });
  });

  return app;
}

export function startServer(store: EventStore, simulator: Simulator, config: Config) {
  const app = createApp(store, simulator, config);
  const server = serve({
    fetch: app.fetch,
    hostname: config.host,
    port: config.port,
  });
  logInfo("listening", { host: config.host, port: config.port });
  return server;
}

function safePublicPath(root: string, urlPath: string): string | undefined {
  const decoded = decodeURIComponent(urlPath);
  if (decoded.includes("\0")) return undefined;
  const resolved = resolve(join(root, decoded));
  if (!resolved.startsWith(root)) return undefined;
  return resolved;
}

function parseCookie(header: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of header.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key) out[key] = decodeURIComponent(rest.join("="));
  }
  return out;
}

export function attachProcessGuards(): void {
  process.on("uncaughtException", (err) => logError("uncaught", err));
  process.on("unhandledRejection", (err) => logError("unhandled", err));
}
