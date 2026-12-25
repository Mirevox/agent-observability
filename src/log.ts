import { redactText } from "./redact.js";

export function logInfo(message: string, fields: Record<string, unknown> = {}): void {
  const safe: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(fields)) {
    if (/token|secret|authorization|password|canary/i.test(key)) continue;
    safe[key] = typeof value === "string" ? redactText(value) : value;
  }
  const suffix = Object.keys(safe).length ? ` ${JSON.stringify(safe)}` : "";
  console.log(`${new Date().toISOString()} ${redactText(message)}${suffix}`);
}

export function logError(message: string, err?: unknown): void {
  const detail = err instanceof Error ? err.message : err ? String(err) : "";
  console.error(`${new Date().toISOString()} ${redactText(message)} ${redactText(detail)}`.trim());
}
