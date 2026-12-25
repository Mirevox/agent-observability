import { newId, nowIso } from "./ids.js";
import type { Claim, DeclaredScope, ObserveEvent } from "./types.js";
import { SCHEMA_VERSION } from "./types.js";

export function locatorAllowed(locator: string, prefixes: string[]): boolean {
  if (prefixes.length === 0) return true;
  return prefixes.some((prefix) => locator === prefix || locator.startsWith(prefix));
}

export function locatorDenied(locator: string, denied: string[]): boolean {
  return denied.some((prefix) => locator === prefix || locator.startsWith(prefix));
}

export function inDeclaredScope(
  scope: DeclaredScope | undefined,
  locator: string,
  platform?: string,
): boolean | null {
  if (!scope) return null;
  if (locatorDenied(locator, scope.denied_locators)) return false;
  if (scope.allowed_platforms.length && platform && !scope.allowed_platforms.includes(platform)) {
    return false;
  }
  if (scope.allowed_locators.length && !locatorAllowed(locator, scope.allowed_locators)) {
    return false;
  }
  return true;
}

export function deviationsForEvent(
  event: ObserveEvent,
  scope: DeclaredScope | undefined,
  prior: ObserveEvent[],
): ObserveEvent[] {
  if (!scope) return [];
  const out: ObserveEvent[] = [];
  const simulated = event.simulated === true;
  const claim: Claim = simulated ? "simulated" : "observed";

  if (event.type === "context.injected") {
    const locator = String(event.locator ?? "");
    const platform = String(event.platform ?? "");
    const piece = String(event.piece_kind ?? "");
    const chatNative = ["system_instruction", "user_message", "assistant_message", "memory"].includes(
      piece,
    );
    const allowed = chatNative ? true : inDeclaredScope(scope, locator, platform);
    if (allowed === false) {
      out.push(
        deviation(event, {
          kind: "injection_outside_declared_corpus",
          severity: "warn",
          explanation: `Context from ${locator || "an unlabeled piece"} is outside the declared corpus.`,
          claim,
          simulated,
        }),
      );
    }
  }

  const accessDone = event.type === "access.completed" || event.type === "access.failed";
  const accessAttempt = event.type === "access.attempted";
  const sawAttempt = prior.some(
    (item) => item.access_id === event.access_id && item.type === "access.attempted",
  );
  if (accessAttempt || (accessDone && !sawAttempt)) {
    const tool = String(event.tool_name ?? "");
    const action = String(event.action ?? "");
    const locator = String(event.target_locator ?? "");
    const environment = String(event.environment ?? "unknown");
    const mutates = event.mutates === true;

    if (scope.allowed_tools.length && tool && !scope.allowed_tools.includes(tool)) {
      out.push(
        deviation(event, {
          kind: "tool_not_in_declared_list",
          severity: "warn",
          explanation: `Tool ${tool} is not on the declared allow-list.`,
          claim,
          simulated,
        }),
      );
    }

    if (locator && locatorDenied(locator, scope.denied_locators)) {
      out.push(
        deviation(event, {
          kind: "access_denied_locator",
          severity: "critical",
          explanation: `Access to ${locator} hits a denied locator.`,
          claim,
          simulated,
        }),
      );
    } else if (
      locator &&
      scope.allowed_locators.length &&
      !locatorAllowed(locator, scope.allowed_locators)
    ) {
      out.push(
        deviation(event, {
          kind: "access_outside_declared_locator",
          severity: "warn",
          explanation: `Access to ${locator} is outside the declared locators.`,
          claim,
          simulated,
        }),
      );
    }

    if (
      (mutates || action === "write" || action === "delete" || action === "send") &&
      scope.allowed_actions.length &&
      !scope.allowed_actions.includes(action) &&
      !scope.allowed_actions.includes("write")
    ) {
      out.push(
        deviation(event, {
          kind: "write_when_read_only",
          severity: "critical",
          explanation: `${tool || "A tool"} attempted ${action || "a mutation"} while declared scope is read-only.`,
          claim,
          simulated,
        }),
      );
    }

    if (
      environment !== "unknown" &&
      scope.allowed_environments.length &&
      !scope.allowed_environments.includes(environment)
    ) {
      out.push(
        deviation(event, {
          kind: "environment_not_allowed",
          severity: "critical",
          explanation: `Environment ${environment} is not in the declared allow-list.`,
          claim,
          simulated,
        }),
      );
    }
  }

  if (event.type === "run.ended") {
    const seenTools = new Set(
      prior
        .filter((item) => String(item.type).startsWith("access."))
        .map((item) => String(item.tool_name ?? ""))
        .filter(Boolean),
    );
    for (const tool of scope.allowed_tools) {
      if (!seenTools.has(tool)) {
        out.push(
          deviation(event, {
            kind: "declared_tool_never_observed",
            severity: "info",
            explanation: `Declared tool ${tool} was never observed on this run.`,
            claim,
            simulated,
          }),
        );
      }
    }
  }

  return out;
}

function deviation(
  source: ObserveEvent,
  fields: {
    kind: string;
    severity: "info" | "warn" | "critical";
    explanation: string;
    claim: Claim;
    simulated: boolean;
  },
): ObserveEvent {
  const at = nowIso();
  return {
    event_id: newId("dev"),
    schema_version: SCHEMA_VERSION,
    occurred_at: source.occurred_at,
    ingested_at: at,
    run_id: source.run_id,
    type: "scope.deviation",
    ingest_path: source.ingest_path,
    claim: fields.claim,
    simulated: fields.simulated,
    content_policy: source.content_policy,
    deviation_id: newId("d"),
    kind: fields.kind,
    compared_event_id: source.event_id,
    severity: fields.severity,
    explanation: fields.explanation,
    source_ref: "scope.engine",
  };
}
