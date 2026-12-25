# Mirevox agent observability

When a chat is running, the transcript shows the answer. It does not show which files, mail, or retrieved chunks entered the window, or which tools and services the agent actually touched.

This module draws that run as a live mind-map for **one specific chat**: context pieces as they are pulled in, and the tools and services that chat accessed. Timeline and blast radius sit beside the graph. They are supporting views.

**License:** Apache-2.0

This repository is the module. It is not part of the Mirevox website.

## What v1 actually shows

v1 does not watch a live mailbox, SharePoint drive, or production database. It **simulates** files, mail, databases, and tool calls so the visual can be judged before live emitters exist. Every simulated node, edge, event, and coverage note is labeled `simulated`. Simulated items are never labeled `observed`.

A black-box UI (consumer ChatGPT, a vendor Copilot/CoWork session that does not emit events, a closed harness) stays opaque unless it emits telemetry or its traffic passes a gateway you control. This module cannot invent visibility it was never given.

## Three layers

| Layer | Meaning |
| --- | --- |
| Declared scope | What the operator, harness, or policy said the run may use. v1 loads a fixture plus optional JSON. |
| Exercised scope | What the agent was given: window pieces and tool definitions present at a model call. |
| Observed behavior | What ran: retrievals, tool calls, mail reads, database queries. In v1 the simulator stands in for these and says so. |

A deviation is a difference among those layers that received events can prove. Missing events are `gap`, not silent compliance.

## Honesty labels

| Label | Means |
| --- | --- |
| `simulated` | Produced by the v1 simulator or fixture. Not a live file, mailbox, database, or tool call. |
| `observed` | An event arrived from a real emitter or gateway and was parsed. |
| `declared` | Came from operator, harness, or policy input. |
| `inferred` | Derived, and shown as inferred. |
| `gap` | The run continued and this module received nothing for that hop. |
| `window_present` | The piece was in the assembled window. Not proof the model used it. |
| `software_observed` | This process saw the event. Not network-perimeter proof. |

Do not describe this module as full visibility, as seeing everything the agent sees, as compliant, as proof the model used a document, as covering CoWork / Copilot / ChatGPT, as tamper-evident, or as a replacement for Azure Monitor. Do not present a simulated file, mailbox, database, or tool call as live.

## What cannot be seen

| Situation | What the UI says |
| --- | --- |
| v1 simulator | `simulated`. Files, mail, databases, and tool calls are not live. |
| Vendor UI never emits and traffic does not pass a gateway you control | `gap` / black box. No reconstruction from the chat reply. |
| OTel span without opt-in documents, arguments, or messages | Operation observed; piece identity and content are gaps. |
| Model window contents never exported | Context map empty or partial; coverage lists the gap. |
| Agent called a system directly, bypassing router and OTel | Invisible. This module does not claim bypass detection. |
| Provider-side retrieval inside a hosted agent with no export | Invisible. |
| Encrypted email or file bodies the emitter chose not to send | Locator may exist; content is omitted. |
| “The model used this chunk” | Never claimed. Only `window_present`. |

Default content policy is digest plus a redacted preview of at most 280 characters. Full bodies are not stored in v1.

## Stand up

Needs Node 20+ for the local fallback. Docker Compose is the intended one-command path.

```bash
cp .env.example .env
# set OBSERVE_TOKEN in .env before Compose; the container binds 0.0.0.0
docker compose up --build
```

Open `http://127.0.0.1:18790`. The simulation starts on boot. Use **Play simulation** to run it again. Switch **Context pulled in** and **Tools and services**. Click a node for locator, digest, preview, and the `simulated` label.

Compose publishes only on host loopback. The process inside the container listens on `0.0.0.0`, so `OBSERVE_TOKEN` is required. The UI asks for that token when the API returns 401. `GET /health` stays open.

### Local fallback (no Docker)

```bash
npm install
npm test
npm run dev
```

Default bind is `127.0.0.1:18790`. No token is required on loopback.

```bash
curl -s http://127.0.0.1:18790/health
```

Declared scope defaults to `fixtures/declared-scope.json`. Point `OBSERVE_SCOPE_FILE` at another JSON file if you want a different allow-list. If no scope is loaded, the module does not invent deviations.

Environment stays `unknown` unless the simulator or a later emitter sends it. A simulated prod database is labeled simulated.

## Ingest

| Path | Role in v1 |
| --- | --- |
| Simulator / fixture player | Required. Drives both visuals on a timer. |
| `POST /v1/events` | Schema-ready native events. |
| `POST /v1/traces` | Schema-ready OTLP/HTTP JSON. Mapping pinned to OpenTelemetry GenAI semantic conventions, Development / v0.1.0. Unknown attributes are ignored. |
| `smart-router` live hooks | Later. |

`GET /health` reports process health.

Events persist under `OBSERVE_DATA_DIR` as an append-only JSONL log plus a runs index, so a restart keeps the chat.

On a local loopback process, simulator ingest to snapshot visibility measured p95 about 50 ms. That number is for this module on one machine. It is not a WAN claim.

If Docker is not installed, use the local fallback above. Compose files are still in the repo for hosts that have Docker.

## Non-goals

This is not a generic agent-observability dashboard, not a token or eval product, and not a policy enforcer. It does not replace Foundry traces or Azure Monitor. It does not scrape chat UIs. It does not ship the website demo.

## Tests

```bash
npm test
```

Tests run offline against the simulator fixture. A canary secret in simulated tool arguments and file results must not appear in the store, API snapshot, or logs.
