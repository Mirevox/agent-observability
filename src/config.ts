import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { ContentPolicy, DeclaredScope } from "./types.js";

export interface Config {
  host: string;
  port: number;
  token: string;
  dataDir: string;
  contentPolicy: ContentPolicy;
  autoplay: boolean;
  scopeFile: string;
  simIntervalMs: number;
  requireToken: boolean;
}

const LOOPBACK = new Set(["127.0.0.1", "localhost", "::1"]);

function env(name: string, fallback: string): string {
  const value = process.env[name];
  return value === undefined || value === "" ? fallback : value;
}

export function isLoopback(host: string): boolean {
  return LOOPBACK.has(host);
}

export function loadConfig(overrides: Partial<Config> = {}): Config {
  const host = overrides.host ?? env("OBSERVE_HOST", "127.0.0.1");
  const token = overrides.token ?? env("OBSERVE_TOKEN", "");
  const requireToken = overrides.requireToken ?? !isLoopback(host);
  if (requireToken && !token) {
    throw new Error(
      "OBSERVE_TOKEN is required when OBSERVE_HOST is not a loopback address.",
    );
  }
  const policy = (overrides.contentPolicy ??
    env("OBSERVE_CONTENT_POLICY", "redacted_preview")) as ContentPolicy;
  if (policy === "full") {
    throw new Error("Full content capture is not available in v1.");
  }
  return {
    host,
    port: overrides.port ?? Number(env("OBSERVE_PORT", "18790")),
    token,
    dataDir: resolve(overrides.dataDir ?? env("OBSERVE_DATA_DIR", "./data")),
    contentPolicy: policy,
    autoplay:
      overrides.autoplay ?? env("OBSERVE_AUTOPLAY", "true").toLowerCase() !== "false",
    scopeFile:
      overrides.scopeFile ??
      env("OBSERVE_SCOPE_FILE", resolve("fixtures/declared-scope.json")),
    simIntervalMs:
      overrides.simIntervalMs ?? Number(env("OBSERVE_SIM_INTERVAL_MS", "850")),
    requireToken,
  };
}

export function loadDeclaredScope(path: string): DeclaredScope {
  const file = existsSync(path) ? path : resolve("fixtures/declared-scope.json");
  return JSON.parse(readFileSync(file, "utf8")) as DeclaredScope;
}
