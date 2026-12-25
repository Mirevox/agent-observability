import { createHash } from "node:crypto";
import { PREVIEW_MAX, type ContentPolicy } from "./types.js";

export const CANARY_SECRET = "CANARY_SECRET_mirevox_obs_9f3a7c2e";

const SECRET_PATTERNS: RegExp[] = [
  new RegExp(CANARY_SECRET, "g"),
  /\bBearer\s+[A-Za-z0-9._\-+=\/]+/gi,
  /\b(api[_-]?key|token|secret|password|passwd)\s*[:=]\s*\S+/gi,
  /\bsk-[A-Za-z0-9]{8,}\b/g,
  /\bghp_[A-Za-z0-9]{20,}\b/g,
  /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g,
];

export function sha256Hex(input: string | Buffer): string {
  return `sha256:${createHash("sha256").update(input).digest("hex")}`;
}

export function redactText(value: string): string {
  let out = value;
  for (const pattern of SECRET_PATTERNS) {
    out = out.replace(pattern, "[redacted]");
  }
  return out;
}

export function previewOf(value: string | undefined, policy: ContentPolicy): string | undefined {
  if (!value) return undefined;
  if (policy === "omitted" || policy === "digest_only") return undefined;
  const redacted = redactText(value).replace(/\s+/g, " ").trim();
  if (!redacted) return undefined;
  return redacted.length > PREVIEW_MAX ? `${redacted.slice(0, PREVIEW_MAX - 1)}…` : redacted;
}

export function digestOf(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  return sha256Hex(value);
}

const DROP_KEYS = new Set([
  "body",
  "content",
  "raw_body",
  "raw_args",
  "raw_result",
  "arguments",
  "result",
  "full_text",
  "message_body",
  "file_body",
  "authorization",
  "password",
  "token",
  "secret",
]);

export function sanitizeUnknown(value: unknown): unknown {
  if (typeof value === "string") return redactText(value);
  if (Array.isArray(value)) return value.map(sanitizeUnknown);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
      if (DROP_KEYS.has(key.toLowerCase())) continue;
      out[key] = sanitizeUnknown(nested);
    }
    return out;
  }
  return value;
}

export function containsSecret(haystack: string, secret = CANARY_SECRET): boolean {
  return haystack.includes(secret);
}
