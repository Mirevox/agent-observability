const canvas = document.getElementById("graph");
const ctx = canvas.getContext("2d");
const state = {
  runId: null,
  mode: "context",
  snapshot: null,
  selected: null,
  nodes: [],
  edges: [],
  source: null,
  token: sessionStorage.getItem("observe_token") || "",
};

const KIND_COLOR = {
  chat: "#7c6cff",
  system_instruction: "#9aa6bd",
  user_message: "#3ecbff",
  assistant_message: "#3ecbff",
  file: "#6dcaa0",
  document: "#6dcaa0",
  retrieved_chunk: "#4ea3d8",
  email: "#e0b15a",
  db_rowset: "#ef7d7d",
  tool_result: "#c792ea",
  file_access: "#6dcaa0",
  database: "#ef7d7d",
  email_access: "#e0b15a",
};

function headers() {
  const h = { Accept: "application/json" };
  if (state.token) h.Authorization = `Bearer ${state.token}`;
  return h;
}

async function api(path, options = {}) {
  const res = await fetch(path, { ...options, headers: { ...headers(), ...(options.headers || {}) } });
  if (res.status === 401) {
    document.getElementById("token-dialog").showModal();
    throw new Error("token required");
  }
  if (!res.ok) throw new Error(`${path} ${res.status}`);
  const type = res.headers.get("content-type") || "";
  return type.includes("json") ? res.json() : res;
}

function setText(el, value) {
  el.textContent = value == null ? "" : String(value);
}

function resizeCanvas() {
  const rect = canvas.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.max(320, Math.floor(rect.width * dpr));
  canvas.height = Math.max(320, Math.floor(rect.height * dpr));
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

function currentGraph() {
  if (!state.snapshot) return { nodes: [], edges: [] };
  return state.mode === "context" ? state.snapshot.context : state.snapshot.access;
}

function syncGraphModel() {
  const graph = currentGraph();
  const prev = new Map(state.nodes.map((n) => [n.id, n]));
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  const cx = width / 2;
  const cy = height / 2;
  state.nodes = graph.nodes.map((node, index) => {
    const old = prev.get(node.id);
    if (old) {
      return { ...old, ...node, born: old.born };
    }
    const angle = (Math.PI * 2 * index) / Math.max(graph.nodes.length, 1);
    return {
      ...node,
      x: node.id === "chat" ? cx : cx + Math.cos(angle) * 40,
      y: node.id === "chat" ? cy : cy + Math.sin(angle) * 40,
      vx: 0,
      vy: 0,
      born: performance.now(),
      scale: 0.2,
    };
  });
  state.edges = graph.edges.map((edge) => ({ ...edge }));
  const note = document.getElementById("collapse-note");
  if (graph.collapsed) {
    note.hidden = false;
    setText(note, graph.collapse_note || "Graph collapsed by platform.");
  } else {
    note.hidden = true;
  }
  document.getElementById("empty-state").hidden = Boolean(state.snapshot);
}

function layoutStep(now) {
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  const cx = width / 2;
  const cy = height / 2;
  const nodes = state.nodes;
  const chat = nodes.find((n) => n.id === "chat");
  if (chat) {
    chat.x += (cx - chat.x) * 0.12;
    chat.y += (cy - chat.y) * 0.12;
  }
  const spokes = nodes.filter((n) => n.id !== "chat");
  spokes.forEach((node, i) => {
    const ring = 150 + (i % 3) * 36;
    const angle = (Math.PI * 2 * i) / Math.max(spokes.length, 1) - Math.PI / 2 + now / 18000;
    const tx = cx + Math.cos(angle) * ring;
    const ty = cy + Math.sin(angle) * ring;
    node.vx += (tx - node.x) * 0.04;
    node.vy += (ty - node.y) * 0.04;
  });
  for (let i = 0; i < nodes.length; i += 1) {
    for (let j = i + 1; j < nodes.length; j += 1) {
      const a = nodes[i];
      const b = nodes[j];
      const dx = a.x - b.x;
      const dy = a.y - b.y;
      const dist = Math.hypot(dx, dy) || 1;
      if (dist < 70) {
        const force = (70 - dist) * 0.015;
        a.vx += (dx / dist) * force;
        a.vy += (dy / dist) * force;
        b.vx -= (dx / dist) * force;
        b.vy -= (dy / dist) * force;
      }
    }
  }
  for (const node of nodes) {
    node.vx *= 0.78;
    node.vy *= 0.78;
    node.x += node.vx;
    node.y += node.vy;
    const age = now - node.born;
    node.scale = Math.min(1, 0.2 + age / 280);
  }
}

function draw(now) {
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  ctx.clearRect(0, 0, width, height);
  const byId = new Map(state.nodes.map((n) => [n.id, n]));

  for (const edge of state.edges) {
    const from = byId.get(edge.from);
    const to = byId.get(edge.to);
    if (!from || !to) continue;
    ctx.beginPath();
    ctx.moveTo(from.x, from.y);
    ctx.lineTo(to.x, to.y);
    if (edge.deviation_kind) ctx.strokeStyle = "#ef7d7d";
    else if (edge.claim === "gap") ctx.strokeStyle = "#d27a7a";
    else ctx.strokeStyle = edge.simulated ? "#8d7844" : "#3d4a66";
    ctx.lineWidth = edge.in_flight ? 2.4 : 1.4;
    if (edge.in_flight) {
      ctx.setLineDash([6, 6]);
      ctx.lineDashOffset = -now / 40;
    } else {
      ctx.setLineDash([]);
    }
    ctx.stroke();
    ctx.setLineDash([]);
    const mx = (from.x + to.x) / 2;
    const my = (from.y + to.y) / 2;
    ctx.fillStyle = "#9aa6bd";
    ctx.font = "11px Segoe UI, sans-serif";
    const edgeText = edge.simulated ? `${edge.label} · simulated` : edge.label;
    ctx.fillText(edgeText, mx + 6, my - 6);
  }

  for (const node of state.nodes) {
    const r = (node.id === "chat" ? 28 : 18) * node.scale;
    ctx.beginPath();
    ctx.arc(node.x, node.y, r, 0, Math.PI * 2);
    ctx.fillStyle = KIND_COLOR[node.kind] || "#7f8aa3";
    ctx.globalAlpha = 0.92;
    ctx.fill();
    ctx.globalAlpha = 1;
    if (state.selected && (state.selected.id === node.id || state.selected.event_id === node.event_id)) {
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    ctx.fillStyle = "#e8edf7";
    ctx.font = node.id === "chat" ? "13px Segoe UI, sans-serif" : "12px Segoe UI, sans-serif";
    ctx.fillText(trimLabel(node.label), node.x + r + 6, node.y + 4);
    if (node.simulated) {
      ctx.fillStyle = "#e0b15a";
      ctx.font = "10px Segoe UI, sans-serif";
      ctx.fillText("simulated", node.x + r + 6, node.y + 16);
    } else if (node.claim === "gap") {
      ctx.fillStyle = "#d27a7a";
      ctx.fillText("gap", node.x + r + 6, node.y + 16);
    }
  }
}

function trimLabel(label) {
  const text = String(label || "");
  return text.length > 28 ? `${text.slice(0, 27)}…` : text;
}

function tick(now) {
  layoutStep(now);
  draw(now);
  requestAnimationFrame(tick);
}

function renderChrome() {
  const snap = state.snapshot;
  const banner = document.getElementById("sim-banner");
  const badge = document.getElementById("live-badge");
  if (!snap) {
    banner.hidden = true;
    setText(badge, "idle");
    badge.className = "badge";
    setText(document.getElementById("chat-line"), "Waiting for a chat run.");
    return;
  }
  banner.hidden = !snap.run.simulated;
  setText(
    document.getElementById("chat-line"),
    `${snap.run.chat_label}. ${snap.run.question_preview || "No question preview."}`,
  );
  if (snap.live) {
    setText(badge, "live");
    badge.className = "badge live";
  } else {
    setText(badge, "ended");
    badge.className = "badge ended";
  }
  renderCoverage(snap);
  renderBlast(snap);
  renderTimeline(snap);
}

function chip(label, cls) {
  const span = document.createElement("span");
  span.className = `chip ${cls || ""}`;
  span.textContent = label;
  return span;
}

function renderCoverage(snap) {
  const el = document.getElementById("coverage");
  el.replaceChildren();
  const c = snap.coverage;
  if (snap.run.simulated) el.append(chip("simulated", "simulated"));
  if (c.simulation_active) el.append(chip("simulation active", "simulated"));
  if (!snap.declared_scope) el.append(chip("no declared scope"));
  else el.append(chip(`declared scope ${snap.declared_scope.scope_id}`, ""));
  const p = document.createElement("p");
  p.style.margin = "0.5rem 0 0";
  p.textContent = c.notes.join(" ");
  el.append(p);
  const hops = document.createElement("p");
  hops.className = "muted";
  hops.textContent = `Black-box hops: ${c.black_box_hops.join("; ")}. Gaps: ${
    c.gaps.length ? c.gaps.join(", ") : "none recorded"
  }.`;
  el.append(hops);
  if (c.declared_tools_never_observed.length) {
    const miss = document.createElement("p");
    miss.className = "muted";
    miss.textContent = `Declared tools never observed: ${c.declared_tools_never_observed.join(", ")}.`;
    el.append(miss);
  }
}

function renderBlast(snap) {
  const el = document.getElementById("blast");
  el.replaceChildren();
  const b = snap.blast_radius;
  const lines = [
    `Systems touched: ${b.systems_touched.join(", ") || "none yet"}`,
    `Highest environment: ${b.highest_environment}${
      b.simulated_prod ? " (simulated prod, not a live observation)" : ""
    }`,
    `Unknown environment: ${b.unknown_environments.join(", ") || "none"}`,
    `Mutations: ${b.mutations.count}${b.mutations.items.length ? ` — ${b.mutations.items.join("; ")}` : ""}`,
    `Context platforms: ${b.context_platforms.join(", ") || "none yet"}`,
    `Coverage: ${b.coverage_percent}% of model calls have an injection or access event. Gaps: ${b.gap_count}.`,
  ];
  for (const line of lines) {
    const p = document.createElement("p");
    p.textContent = line;
    el.append(p);
  }
  for (const dev of b.open_deviations) {
    const p = document.createElement("p");
    p.append(chip(dev.severity, dev.severity));
    if (dev.simulated) p.append(chip("simulated", "simulated"));
    p.append(document.createTextNode(` ${dev.kind}: ${dev.explanation}`));
    el.append(p);
  }
}

function eventSummary(event) {
  if (event.type === "context.injected") return `injected ${event.locator_display || event.locator || "piece"}`;
  if (String(event.type).startsWith("access.")) {
    return `${event.type} ${event.tool_name || ""} ${event.target_display || ""}`.trim();
  }
  if (event.type === "scope.deviation") return `deviation ${event.kind}`;
  if (event.type === "run.started") return "run started";
  if (event.type === "run.ended") return "run ended";
  if (event.type === "model.call") return "model call";
  return event.type;
}

function renderTimeline(snap) {
  const el = document.getElementById("timeline");
  el.replaceChildren();
  for (const event of snap.events) {
    if (event.type === "coverage.snapshot") continue;
    const li = document.createElement("li");
    if (state.selected && state.selected.event_id === event.event_id) li.classList.add("selected");
    if (event.simulated) li.append(chip("simulated", "simulated"));
    li.append(document.createTextNode(`${event.occurred_at.slice(11, 19)}  ${eventSummary(event)}`));
    li.addEventListener("click", () => selectEvent(event));
    el.append(li);
  }
}

function field(dl, label, value) {
  const dt = document.createElement("dt");
  dt.textContent = label;
  const dd = document.createElement("dd");
  dd.textContent = value == null || value === "" ? "—" : String(value);
  dl.append(dt, dd);
}

function selectNode(node) {
  state.selected = node;
  const event = state.snapshot?.events.find((item) => item.event_id === node.event_id);
  fillInspector(node, event);
}

function selectEvent(event) {
  state.selected = { event_id: event.event_id, id: event.injection_id || event.access_id };
  const node = state.nodes.find((item) => item.event_id === event.event_id);
  fillInspector(node || { label: eventSummary(event), simulated: event.simulated, claim: event.claim }, event);
  renderTimeline(state.snapshot);
}

function fillInspector(node, event) {
  document.getElementById("inspector").classList.add("open");
  document.getElementById("inspector-empty").hidden = true;
  const dl = document.getElementById("inspector-fields");
  dl.hidden = false;
  dl.replaceChildren();
  field(dl, "Label", node?.label);
  field(dl, "Claim", event?.claim || node?.claim);
  field(dl, "Simulated", (event?.simulated ?? node?.simulated) ? "simulated" : "no");
  field(dl, "Platform", event?.platform || node?.platform);
  field(dl, "Locator", event?.locator || event?.target_locator || node?.locator);
  field(dl, "Digest", event?.content_digest || event?.result_digest || event?.args_digest);
  field(dl, "Preview", event?.preview || event?.result_preview || event?.args_preview);
  field(dl, "Content", event?.content_policy || "");
  field(dl, "Present", event?.content_present === false ? "omitted" : event?.preview ? "preview only" : "locator only");
  field(dl, "Environment", event?.environment);
  field(dl, "Env claim", event?.environment_claim);
  field(dl, "In scope", event?.in_declared_scope == null ? "no declared scope" : String(event.in_declared_scope));
  field(dl, "window_present", event?.type === "context.injected" ? "yes — not proof the model used it" : "—");
}

async function loadRun(runId) {
  state.runId = runId;
  state.snapshot = await api(`/v1/runs/${encodeURIComponent(runId)}`);
  syncGraphModel();
  renderChrome();
  connectStream(runId);
}

function connectStream(runId) {
  if (state.source) state.source.close();
  const token = state.token ? `?token=${encodeURIComponent(state.token)}` : "";
  const source = new EventSource(`/v1/runs/${encodeURIComponent(runId)}/stream${token}`);
  state.source = source;
  source.onmessage = async () => {
    if (!state.runId) return;
    state.snapshot = await api(`/v1/runs/${encodeURIComponent(state.runId)}`);
    syncGraphModel();
    renderChrome();
    if (state.selected?.event_id) {
      const event = state.snapshot.events.find((item) => item.event_id === state.selected.event_id);
      if (event) selectEvent(event);
    }
  };
}

async function boot() {
  resizeCanvas();
  requestAnimationFrame(tick);
  try {
    const list = await api("/v1/runs");
    if (list.runs[0]) await loadRun(list.runs[0].run_id);
  } catch (err) {
    setText(document.getElementById("empty-state"), "Could not load runs. Check that the module is up.");
  }
}

canvas.addEventListener("click", (ev) => {
  const rect = canvas.getBoundingClientRect();
  const x = ev.clientX - rect.left;
  const y = ev.clientY - rect.top;
  let hit = null;
  for (const node of state.nodes) {
    if (Math.hypot(node.x - x, node.y - y) <= 28) hit = node;
  }
  if (hit) selectNode(hit);
});

document.getElementById("mode-context").addEventListener("click", () => {
  state.mode = "context";
  document.getElementById("mode-context").classList.add("active");
  document.getElementById("mode-access").classList.remove("active");
  document.getElementById("mode-context").setAttribute("aria-selected", "true");
  document.getElementById("mode-access").setAttribute("aria-selected", "false");
  setText(document.getElementById("mode-help"), "What is being pulled into this chat right now?");
  syncGraphModel();
});

document.getElementById("mode-access").addEventListener("click", () => {
  state.mode = "access";
  document.getElementById("mode-access").classList.add("active");
  document.getElementById("mode-context").classList.remove("active");
  document.getElementById("mode-access").setAttribute("aria-selected", "true");
  document.getElementById("mode-context").setAttribute("aria-selected", "false");
  setText(document.getElementById("mode-help"), "Which tools and services is this chat accessing right now?");
  syncGraphModel();
});

document.getElementById("play-btn").addEventListener("click", async () => {
  const played = await api("/v1/simulator/play", { method: "POST" });
  await loadRun(played.run_id);
});

document.getElementById("inspector-close").addEventListener("click", () => {
  document.getElementById("inspector").classList.remove("open");
});

document.getElementById("token-form").addEventListener("submit", () => {
  state.token = document.getElementById("token-input").value;
  sessionStorage.setItem("observe_token", state.token);
  boot();
});

window.addEventListener("resize", () => {
  resizeCanvas();
});

boot();
