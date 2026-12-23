import {
  EDGE_KINDS,
  EDGE_LABELS,
  advance,
  alternateSchedule,
  createSimulation,
  runAll,
} from "./simulation.js";
import { LEVELS, LEVEL_KEY, chooseLevel, story } from "./levels.js";
import {
  GROUPS,
  PEOPLE,
  SAMPLE_RATINGS,
  TRUST_KEY,
  TRUST_WORDS,
  YOU,
  parseChoices,
  rootsOf,
  trustLevels,
  trustedThrough,
  weighReviews,
} from "./trust.js";

const $ = (id) => document.getElementById(id);
const SVG_NS = "http://www.w3.org/2000/svg";
const EDGE_COLORS = {
  data: "#58a6ff",
  causal: "#b18cff",
  resource: "#2dd4bf",
  authority: "#f5b84b",
  exclusion: "#ff6b7d",
  recovery: "#5eead4",
};
const NODE_SIZE = {
  actor: { w: 142, h: 54 },
  resource: { w: 152, h: 60 },
  primitive: { w: 158, h: 56 },
  check: { w: 142, h: 50 },
  effect: { w: 132, h: 50 },
  process: { w: 174, h: 54 },
};

// Storage can be refused (private windows, blocked cookies); the page still works.
const saved = {
  get(key) {
    try { return localStorage.getItem(key); } catch { return null; }
  },
  set(key, value) {
    try { localStorage.setItem(key, value); } catch { /* keep the choice for this visit */ }
  },
};

const state = {
  level: chooseLevel(new URLSearchParams(window.location.search).get("level"), saved.get(LEVEL_KEY)),
  trust: parseChoices(saved.get(TRUST_KEY)),
  trustViewer: YOU,
  primitives: [],
  booking: null,
  sources: null,
  designs: {},
  designKey: "faulty",
  schedule: "A-first",
  sim: null,
  selectedPrimitive: null,
  ownerFilter: "all",
  search: "",
  filters: new Set(EDGE_KINDS),
  running: false,
  timer: null,
  toastTimer: null,
  canvasToastTimer: null,
};

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function svgEl(tag, attrs = {}) {
  const element = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs)) element.setAttribute(key, value);
  return element;
}

function setText(element, text) {
  element.textContent = String(text ?? "");
}

function currentDesign() {
  return state.designs[state.designKey];
}

function issueUrl() {
  const design = currentDesign();
  if (!design) return "https://github.com/rhovision-org/visual-rhobuilder/issues/new?title=Demo%201%20feedback";
  const params = new URLSearchParams({
    title: `Demo 1 feedback: ${design.studio.title}`,
    body: [
      `Live demo: ${window.location.href}`,
      `Level: ${state.level}`,
      `Design: ${design.studio.title} (${design.studio.id})`,
      `Schedule: ${state.schedule}`,
      `Step: ${state.sim?.step ?? 0} / ${state.sim?.queue.length ?? 0}`,
      `Outcome: ${state.sim?.outcome ?? "not started"}`,
      "",
      "What should change?",
      "",
    ].join("\n"),
  });
  return `https://github.com/rhovision-org/visual-rhobuilder/issues/new?${params.toString()}`;
}

function updateIssueLinks() {
  const url = issueUrl();
  for (const id of ["add-issue", "footer-add-issue"]) {
    const link = $(id);
    if (link) link.href = url;
  }
}

function showToast(message) {
  const toast = $("toast");
  toast.textContent = message;
  toast.hidden = false;
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => {
    toast.hidden = true;
  }, 4200);
}

function showCanvasToast(message) {
  const toast = $("canvas-toast");
  toast.textContent = message;
  toast.hidden = false;
  clearTimeout(state.canvasToastTimer);
  state.canvasToastTimer = setTimeout(() => {
    toast.hidden = true;
  }, 3600);
}

function stopRun() {
  state.running = false;
  clearInterval(state.timer);
  state.timer = null;
}

function selectDesign(key, { preserveSchedule = false } = {}) {
  stopRun();
  if (!state.designs[key]) return;
  state.designKey = key;
  if (!preserveSchedule) state.schedule = "A-first";
  state.sim = createSimulation(state.designs[key], state.schedule);
  state.selectedPrimitive = null;
  const url = new URL(window.location.href);
  url.searchParams.set("design", key);
  window.history.replaceState(null, "", url);
  renderAll();
}

function resetSimulation() {
  stopRun();
  state.sim = createSimulation(currentDesign(), state.schedule);
  renderAll();
}

function alternate() {
  stopRun();
  state.schedule = alternateSchedule(state.schedule);
  state.sim = createSimulation(currentDesign(), state.schedule);
  renderAll();
  showToast(`Schedule ${state.schedule === "A-first" ? "A first" : "B first"} loaded.`);
}

function applySafePattern() {
  stopRun();
  state.designKey = "safe";
  state.schedule = "A-first";
  state.sim = runAll(createSimulation(state.designs.safe, state.schedule), state.designs.safe);
  state.selectedPrimitive = null;
  const url = new URL(window.location.href);
  url.searchParams.set("design", "safe");
  window.history.replaceState(null, "", url);
  renderAll();
  showToast("Owner-mediated pattern applied. capacity <= 1 now holds.");
}

function setLevel(level) {
  state.level = level;
  saved.set(LEVEL_KEY, level);
  const url = new URL(window.location.href);
  url.searchParams.delete("level");
  window.history.replaceState(null, "", url);
  if (level === "simple") state.trustViewer = $("trust-viewer").value = YOU; // Simple has no viewer picker
  renderLevel();
  if (state.sim) renderAll();
}

function renderLevel() {
  document.documentElement.dataset.level = state.level;
  const container = $("level-switch");
  if (!container.children.length) {
    for (const level of LEVELS) {
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.level = level.id;
      button.textContent = level.label;
      button.title = level.blurb;
      button.addEventListener("click", () => setLevel(level.id));
      container.append(button);
    }
  }
  for (const button of container.children) {
    const active = button.dataset.level === state.level;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", String(active));
  }
}

// The Simple level tells the outcome in the story, so it skips the technical toast.
function announceOutcome() {
  if (state.level === "simple") return;
  showToast(
    state.sim.outcome === "violation"
      ? "R-002 witnessed: two reservations for one slot."
      : "Invariant holds: one winner, one safe refusal.",
  );
}

function step() {
  if (state.running || state.sim.done) return;
  state.sim = advance(state.sim, currentDesign());
  renderAll();
  if (state.sim.done) announceOutcome();
}

function run() {
  if (state.running) {
    stopRun();
    updateControls();
    return;
  }
  if (state.sim.done) {
    resetSimulation();
  }
  state.running = true;
  updateControls();
  state.timer = setInterval(() => {
    if (state.sim.done) {
      stopRun();
      updateControls();
      return;
    }
    state.sim = advance(state.sim, currentDesign());
    renderAll();
    if (state.sim.done) {
      stopRun();
      updateControls();
      announceOutcome();
    }
  }, state.level === "simple" ? 1600 : 650);
}

function replayRace(raceId) {
  stopRun();
  state.designKey = raceId === "R-002" ? "faulty" : state.designKey;
  state.schedule = "A-first";
  const design = currentDesign();
  state.sim = runAll(createSimulation(design, state.schedule), design);
  renderAll();
  const race = design.races.find((item) => item.id === raceId);
  showToast(race ? `${race.id}: ${race.title} replayed.` : "Race replayed.");
}

function locateRace(raceId) {
  const race = currentDesign().races.find((item) => item.id === raceId);
  showCanvasToast(
    race
      ? `${race.id} · ${race.title} — highlighted ${race.edges.length} dependency edge${race.edges.length === 1 ? "" : "s"}.`
      : "No race selected.",
  );
}

function renderAll() {
  if (!state.sim) return;
  updateIssueLinks();
  renderHeader();
  renderGraph();
  renderRacePanel();
  renderInvariants();
  renderPrimitiveDetail();
  renderRoles();
  renderTrace();
  renderStory();
  renderTrust();
  updateControls();
}

function renderStory() {
  const { sim } = state;
  setText($("story-text"), story(sim));
  for (const id of ["A", "B"]) $(`story-${id}`).dataset.status = sim.guests[id].status;
  $("story-seat").dataset.outcome = sim.outcome;
}

function personName(id) {
  return id === YOU ? "You" : PEOPLE.find((person) => person.id === id).name;
}

function renderTrust() {
  const viewer = state.trustViewer;
  const ratings = { ...SAMPLE_RATINGS, [YOU]: state.trust };
  const roots = rootsOf(viewer);
  const together = roots.length > 1;
  const level = trustLevels(ratings, roots);
  const mine = viewer === YOU;
  const simple = state.level === "simple";
  const list = $("trust-list");
  // Redrawing replaces the control in use, so put the focus back on it.
  const focused = list.contains(document.activeElement) ? document.activeElement.dataset.person : null;
  list.textContent = "";
  for (const person of PEOPLE) {
    if (person.id === viewer) continue;
    const through = trustedThrough(ratings, level, person.id);
    const why = together
      ? roots.includes(person.id)
        ? "A member."
        : through === null ? "No member has a link to them." : `Trusted through ${personName(through)}.`
      : through === null
        ? mine ? "You have no link to them." : `${personName(viewer)} has no link to them.`
        : through === viewer
          ? mine ? "You chose them." : `${personName(viewer)} chose them.`
          : `Trusted through ${personName(through)}.`;
    const review = person.reviews[state.designKey] === "good" ? "says it is fine" : "says there is a problem";
    const item = document.createElement("li");
    item.className = `trust-person${level[person.id] ? " known" : ""}`;
    item.innerHTML = `
      <span class="role-avatar">${escapeHtml(person.name[0])}</span>
      <div><strong>${escapeHtml(person.name)}</strong> ${review}<br><small>${escapeHtml(why)}${
        simple ? "" : ` Level ${level[person.id]}.`
      }</small></div>
    `;
    if (mine) item.append(trustControl(person, simple));
    list.append(item);
  }
  if (focused) list.querySelector(`[data-person="${focused}"]`)?.focus();

  const { good, problem } = weighReviews(level, state.designKey, viewer);
  const whose = mine ? "The people you trust" : together ? "The people trusted here" : `The people ${personName(viewer)} trusts`;
  const verdict =
    good + problem === 0
      ? mine ? "You have not chosen anyone yet, so no opinion counts for you." : "No opinion counts from here."
      : good === problem
        ? `${whose} are split.`
        : `${whose} mostly say ${good > problem ? "it is fine" : "there is a problem"}.`;
  setText($("trust-result"), simple || good + problem === 0 ? verdict : `${verdict} Fine ${good}, problem ${problem}.`);
}

// Simple: one button. Advanced and Expert: how much, from 0 to 4.
function trustControl(person, simple) {
  const value = state.trust[person.id] || 0;
  const control = document.createElement(simple ? "button" : "select");
  control.dataset.person = person.id;
  if (simple) {
    control.type = "button";
    control.className = `button small${value ? " primary" : ""}`;
    control.textContent = value ? "I trust them" : "Trust";
    control.setAttribute("aria-pressed", String(value > 0));
    control.setAttribute("aria-label", `Trust ${person.name}`);
    control.addEventListener("click", () => setTrust(person.id, value ? 0 : TRUST_WORDS.length - 1));
  } else {
    control.setAttribute("aria-label", `How much you trust ${person.name}`);
    TRUST_WORDS.forEach((word, index) => control.append(new Option(`${index} · ${word}`, index, false, index === value)));
    control.addEventListener("change", () => setTrust(person.id, Number(control.value)));
  }
  return control;
}

function setTrust(id, value) {
  if (value) state.trust[id] = value;
  else delete state.trust[id];
  saved.set(TRUST_KEY, JSON.stringify(state.trust));
  renderTrust();
}

function renderHeader() {
  const design = currentDesign();
  setText($("design-title"), design.studio.title);
  setText($("design-caption"), design.studio.caption);
  document.querySelectorAll("[data-design]").forEach((button) => {
    button.classList.toggle("active", button.dataset.design === state.designKey);
    button.setAttribute("aria-pressed", button.dataset.design === state.designKey ? "true" : "false");
  });
  const scheduleCopy =
    design.simulation.mode === "check-then-act"
      ? "Schedule: both guests read before either writes."
      : "Schedule: one owner serializes both requests.";
  setText($("schedule-copy"), `${scheduleCopy} ${state.schedule === "A-first" ? "A first" : "B first"}.`);
  setText($("state-mode"), state.sim.mode);
  $("graph").setAttribute("aria-label", `${design.studio.title} typed dependency graph`);
}

function nodeSize(node) {
  return NODE_SIZE[node.kind] || NODE_SIZE.process;
}

function edgeEndpoints(from, to) {
  const f = nodeSize(from);
  const t = nodeSize(to);
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const angle = Math.atan2(dy, dx);
  const fx = from.x + Math.cos(angle) * (f.w / 2 - 2);
  const fy = from.y + Math.sin(angle) * (f.h / 2 - 2);
  const tx = to.x - Math.cos(angle) * (t.w / 2 - 5);
  const ty = to.y - Math.sin(angle) * (t.h / 2 - 5);
  return { fx, fy, tx, ty };
}

function edgePath(from, to) {
  const { fx, fy, tx, ty } = edgeEndpoints(from, to);
  const dx = tx - fx;
  const dy = ty - fy;
  const bend = Math.max(18, Math.min(70, Math.abs(dx) * 0.16 + Math.abs(dy) * 0.08));
  const c1x = fx + dx * 0.34;
  const c1y = fy + dy * 0.08 - (dy === 0 ? bend : 0);
  const c2x = fx + dx * 0.66;
  const c2y = ty - dy * 0.08 + (dy === 0 ? -bend : 0);
  return { d: `M ${fx} ${fy} C ${c1x} ${c1y} ${c2x} ${c2y} ${tx} ${ty}`, midX: (fx + tx) / 2, midY: (fy + ty) / 2 - bend * 0.28 };
}

function raceEdges() {
  const race = currentDesign().races.find((item) => item.id === state.sim.activeRace);
  return new Set(race?.edges || []);
}

function renderGraph() {
  const svg = $("graph");
  svg.textContent = "";
  const design = currentDesign();
  const vertices = design.graph.vertices;
  const byId = new Map(vertices.map((vertex) => [vertex.id, vertex]));
  const activeEdges = raceEdges();
  const isViolation = state.sim.outcome === "violation";
  const selectedPrimitive = state.selectedPrimitive?.id;

  const defs = svgEl("defs");
  for (const kind of EDGE_KINDS) {
    const marker = svgEl("marker", {
      id: `arrow-${kind}`,
      viewBox: "0 0 10 10",
      refX: "8",
      refY: "5",
      markerWidth: "5",
      markerHeight: "5",
      orient: "auto-start-reverse",
    });
    marker.append(svgEl("path", { d: "M 0 0 L 10 5 L 0 10 z", fill: EDGE_COLORS[kind] }));
    defs.append(marker);
  }
  svg.append(defs);

  const edgeLayer = svgEl("g", { class: "edge-layer" });
  const nodeLayer = svgEl("g", { class: "node-layer" });
  svg.append(edgeLayer, nodeLayer);

  for (const edge of design.graph.edges) {
    if (!state.filters.has(edge.kind)) continue;
    const from = byId.get(edge.from);
    const to = byId.get(edge.to);
    if (!from || !to) continue;
    const path = edgePath(from, to);
    const pathEl = svgEl("path", {
      d: path.d,
      class: `edge edge-${edge.kind}${activeEdges.has(edge.id) ? (isViolation ? " race" : " contention") : ""}`,
      "marker-end": `url(#arrow-${edge.kind})`,
      "data-edge": edge.id,
    });
    edgeLayer.append(pathEl);
    if (edge.label) {
      const label = svgEl("text", {
        x: path.midX,
        y: path.midY,
        class: `edge-label${activeEdges.has(edge.id) && isViolation ? " race" : ""}`,
        "text-anchor": "middle",
      });
      label.textContent = edge.label;
      edgeLayer.append(label);
    }
  }

  for (const node of vertices) {
    const size = nodeSize(node);
    const selected = Boolean(selectedPrimitive && node.primitive === selectedPrimitive);
    const onRace = activeEdges.size
      ? [...activeEdges].some((edgeId) => {
          const edge = design.graph.edges.find((candidate) => candidate.id === edgeId);
          return edge && (edge.from === node.id || edge.to === node.id);
        })
      : false;
    const group = svgEl("g", {
      class: `node node-${node.kind}${selected ? " selected" : ""}${onRace && isViolation ? " race" : ""}${state.designKey === "safe" ? " safe" : ""}`,
      "data-node": node.id,
      tabindex: "0",
      role: "button",
      "aria-label": `${node.label.replace(/\n/g, " ")} ${node.kind}`,
    });
    group.append(
      svgEl("rect", {
        x: node.x - size.w / 2,
        y: node.y - size.h / 2,
        width: size.w,
        height: size.h,
        rx: 12,
      }),
    );

    if (node.kind === "actor") {
      group.append(svgEl("circle", { cx: node.x - size.w / 2 + 18, cy: node.y - 1, r: 9, fill: "rgba(124,156,255,0.13)", stroke: "rgba(124,156,255,0.3)" }));
      const initial = node.label.replace(/[^A-Za-z]/g, "").slice(0, 1) || "?";
      const initialText = svgEl("text", { x: node.x - size.w / 2 + 18, y: node.y + 3, "text-anchor": "middle", class: "node-kind", fill: "#bcd0ff" });
      initialText.textContent = initial;
      group.append(initialText);
    }

    const labelLines = String(node.label).split("\n");
    const label = svgEl("text", {
      x: node.kind === "actor" ? node.x + 10 : node.x,
      y: node.y - (labelLines.length > 1 ? 4 : 1),
      "text-anchor": "middle",
      class: "node-label",
    });
    labelLines.forEach((line, index) => {
      const tspan = svgEl("tspan", { x: label.getAttribute("x"), dy: index === 0 ? 0 : 11 });
      tspan.textContent = line;
      label.append(tspan);
    });
    const kindText = svgEl("text", {
      x: label.getAttribute("x"),
      y: node.y + (labelLines.length > 1 ? 17 : 12),
      "text-anchor": "middle",
      class: "node-kind",
    });
    kindText.textContent = node.kind === "primitive" ? "pinned primitive" : node.kind;
    group.append(label, kindText);

    if (node.kind === "primitive") {
      const pin = svgEl("text", { x: node.x + size.w / 2 - 10, y: node.y - size.h / 2 + 12, "text-anchor": "end", class: "pin" });
      pin.textContent = "REUSE";
      group.append(pin);
    }
    if (node.kind === "resource") {
      const cap = svgEl("text", { x: node.x, y: node.y + size.h / 2 - 8, "text-anchor": "middle", class: "cap" });
      cap.textContent = `capacity ${state.sim.capacity}`;
      group.append(cap);
    }

    const activate = () => {
      if (node.primitive) selectPrimitive(node.primitive);
      else showCanvasToast(`${node.label.replace(/\n/g, " ")} · ${node.kind}`);
    };
    group.addEventListener("click", activate);
    group.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        activate();
      }
    });
    nodeLayer.append(group);
  }
}

function renderPaletteFilters() {
  const owners = ["all", ...new Set(state.primitives.map((primitive) => primitive.owner))].sort((a, b) => {
    if (a === "all") return -1;
    if (b === "all") return 1;
    return a.localeCompare(b);
  });
  const container = $("owner-filters");
  container.textContent = "";
  for (const owner of owners) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `owner-chip${state.ownerFilter === owner ? " active" : ""}`;
    button.textContent = owner === "all" ? "All owners" : owner;
    button.addEventListener("click", () => {
      state.ownerFilter = owner;
      renderPalette();
    });
    container.append(button);
  }
  setText($("palette-count"), `${state.primitives.length}`);
}

function renderPalette() {
  renderPaletteFilters();
  const list = $("palette-list");
  list.textContent = "";
  const search = state.search.trim().toLowerCase();
  const filtered = state.primitives.filter((primitive) => {
    if (state.ownerFilter !== "all" && primitive.owner !== state.ownerFilter) return false;
    if (!search) return true;
    return `${primitive.id} ${primitive.owner} ${primitive.kind} ${(primitive.arms || []).join(" ")}`
      .toLowerCase()
      .includes(search);
  });
  if (!filtered.length) {
    const empty = document.createElement("div");
    empty.className = "palette-empty";
    empty.textContent = "No primitives match that filter.";
    list.append(empty);
    return;
  }
  for (const primitive of filtered) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `palette-item${state.selectedPrimitive?.id === primitive.id ? " selected" : ""}`;
    button.setAttribute("role", "listitem");
    button.innerHTML = `
      <span class="pid">${escapeHtml(primitive.id)}</span>
      <span class="pstatus">${escapeHtml(primitive.status)}</span>
      <span class="pmeta">${escapeHtml(primitive.owner)} · ${escapeHtml(primitive.kind)}</span>
    `;
    button.addEventListener("click", () => selectPrimitive(primitive.id));
    list.append(button);
  }
  const selectedPrimitiveId = state.selectedPrimitive?.id;
  const selectedNode = selectedPrimitiveId
    ? currentDesign().graph.vertices.find((node) => node.primitive === selectedPrimitiveId)
    : null;
  if (selectedNode) {
    showCanvasToast(`${selectedPrimitiveId} is pinned in this graph as ${selectedNode.id}.`);
  }
}

function selectPrimitive(id) {
  state.selectedPrimitive = state.primitives.find((primitive) => primitive.id === id) || null;
  renderPalette();
  renderPrimitiveDetail();
  renderGraph();
  const node = currentDesign().graph.vertices.find((vertex) => vertex.primitive === id);
  showCanvasToast(
    node
      ? `${id} → graph node ${node.id} (highlighted).`
      : `${id} is available in the palette; this demo graph does not instantiate it.`,
  );
}

function renderPrimitiveDetail() {
  const container = $("primitive-detail");
  const primitive = state.selectedPrimitive;
  if (!primitive) {
    container.innerHTML = `
      <h3>Selected primitive</h3>
      <p class="muted">Choose a component in the palette to inspect its pinned metadata.</p>
    `;
    return;
  }
  const pin = primitive.pinnedCommit || "unknown";
  const networks = Object.entries(primitive.networks || {})
    .map(([network, info]) => `${network}: ${info.verified || "unknown"}`)
    .join(" · ");
  container.innerHTML = `
    <h3>Selected primitive</h3>
    <p><strong>${escapeHtml(primitive.id)}</strong></p>
    <p class="meta">${escapeHtml(primitive.owner)} · ${escapeHtml(primitive.kind)} · ${escapeHtml(primitive.status)}</p>
    <p class="meta">pin <code>${escapeHtml(pin)}</code><br>${escapeHtml(primitive.source || "source unknown")}</p>
    <p class="meta">${escapeHtml(networks || "No network roots recorded.")}</p>
    <div class="arms">${(primitive.arms || []).map((arm) => `<span class="arm">${escapeHtml(arm)}</span>`).join("")}</div>
  `;
}

function renderRacePanel() {
  const design = currentDesign();
  const container = $("race-list");
  container.textContent = "";
  setText($("race-count"), `${design.races.length}`);
  for (const race of design.races) {
    const isViolation =
      race.id === "R-002" && state.designKey === "faulty" && state.sim.outcome === "violation";
    const isRepaired = race.id === "R-002" && state.designKey === "safe";
    const isContention = race.id === "R-001";
    const className = isViolation
      ? "violation"
      : isRepaired
        ? "repaired"
        : isContention
          ? "expected"
          : "";
    const badge = isViolation
      ? "violation witnessed"
      : isRepaired
        ? "repaired"
        : isContention
          ? state.sim.done
            ? "controlled contention"
            : "watching"
          : "not triggered";
    const card = document.createElement("article");
    card.className = `race-card ${className}`;
    card.innerHTML = `
      <div class="race-head">
        <span class="race-id">${escapeHtml(race.id)}</span>
        <span class="race-title">${escapeHtml(race.title)}</span>
        <span class="race-badge ${className}">${escapeHtml(badge)}</span>
      </div>
      <p class="race-summary">${escapeHtml(race.summary)}</p>
      <p class="race-meta">${escapeHtml(race.classification)} · violates <code>${escapeHtml(race.violates || "no declared invariant")}</code>
        ${race.witness ? `<br>witness: ${escapeHtml(race.witness)}` : ""}
        ${race.repair ? `<br>repair: ${escapeHtml(race.repair)}` : ""}</p>
      <div class="race-actions">
        <button type="button" data-replay="${escapeHtml(race.id)}">Replay</button>
        <button type="button" data-locate="${escapeHtml(race.id)}">Locate edges</button>
        ${race.id === "R-002" && state.designKey === "faulty" ? `<button type="button" data-safe="1">Apply safe pattern</button>` : ""}
      </div>
    `;
    container.append(card);
  }
  container.querySelectorAll("[data-replay]").forEach((button) => {
    button.addEventListener("click", () => replayRace(button.dataset.replay));
  });
  container.querySelectorAll("[data-locate]").forEach((button) => {
    button.addEventListener("click", () => locateRace(button.dataset.locate));
  });
  container.querySelectorAll("[data-safe]").forEach((button) => {
    button.addEventListener("click", applySafePattern);
  });
}

function renderInvariants() {
  const container = $("invariants");
  const invariant = state.sim.invariant;
  const rows = invariant?.checks?.length
    ? invariant.checks
    : [
        { id: "capacity", label: "capacity <= 1", ok: true, detail: `capacity ${state.sim.capacity}` },
        { id: "single-winner", label: "one winner per slot", ok: true, detail: "no reservations" },
      ];
  container.innerHTML = `
    <h3>Invariants</h3>
    ${rows
      .map(
        (row) => `
        <div class="invariant-row">
          <span class="iv-label">${escapeHtml(row.label)}</span>
          <span class="iv-status ${row.ok ? "pass" : "fail"}">${row.ok ? "pass" : "fail"}</span>
        </div>
        <div class="race-meta">${escapeHtml(row.detail)}</div>
      `,
      )
      .join("")}
    <div class="race-meta">${state.sim.done ? "simulation complete" : "simulation in progress"}</div>
  `;
}

function roleClass(role, extra = "") {
  return `role-card${extra ? ` ${extra}` : ""}`;
}

function guestDetail(guest, label) {
  if (guest.booked) return `${label} holds a reservation.`;
  if (guest.status === "refused") return `${label} was safely refused; no reservation was written.`;
  if (guest.checked) return `${label} read capacity 1 before any write.`;
  if (guest.status === "waiting") return `${label} is waiting for the owner.`;
  return "No read yet.";
}

function renderRoles() {
  const design = currentDesign();
  const sim = state.sim;
  const isViolation = sim.outcome === "violation";
  const isSafe = sim.outcome === "safe";
  const roleExtra = isViolation ? "violation" : isSafe ? "safe" : "";

  const a = sim.guests.A;
  const b = sim.guests.B;
  $("role-A").className = roleClass("A", a.status !== "idle" ? roleExtra : "");
  $("role-B").className = roleClass("B", b.status !== "idle" ? roleExtra : "");
  setText($("role-A-status"), a.status);
  setText($("role-B-status"), b.status);
  setText($("role-A-detail"), guestDetail(a, "Guest A"));
  setText($("role-B-detail"), guestDetail(b, "Guest B"));
  $("role-A-status").className = `role-status ${a.status}`;
  $("role-B-status").className = `role-status ${b.status}`;

  const provider = sim.provider;
  $("role-provider").className = roleClass("provider", provider.status === "not consulted" ? "" : roleExtra);
  setText($("role-provider-status"), provider.status);
  setText($("role-provider-detail"), provider.status === "not consulted" ? "The unsafe model never consults the provider." : provider.status);

  setText($("state-mode"), sim.mode);
  setText($("state-capacity"), String(sim.capacity));
  setText($("state-booked"), sim.invariant?.booked?.length ? sim.invariant.booked.join(", ") : "—");
  setText($("state-winner"), sim.winner || "—");
  setText($("state-step"), `${sim.step} / ${sim.queue.length}`);
  setText($("outcome-status"), sim.done ? sim.outcome : "running");
  $("outcome-status").className = `role-status ${isViolation ? "refused" : isSafe ? "safe" : ""}`;
  setText($("state-mode"), design.simulation.mode);
}

function renderTrace() {
  const list = $("trace");
  list.textContent = "";
  setText($("trace-count"), `${state.sim.step} / ${state.sim.queue.length}`);
  if (!state.sim.trace.length) {
    const empty = document.createElement("li");
    empty.className = "trace-empty";
    empty.textContent = "Step the model to produce a trace.";
    list.append(empty);
    return;
  }
  for (const entry of state.sim.trace) {
    const item = document.createElement("li");
    const isViolation =
      state.sim.outcome === "violation" && (entry.kind === "reserve" || entry.event.includes("reserve"));
    if (isViolation) item.className = "violation";
    item.innerHTML = `
      <span class="t-n">${String(entry.n).padStart(2, "0")}</span>
      <span class="t-actor">${escapeHtml(entry.actor)}<br><span class="t-kind">${escapeHtml(entry.kind)}</span></span>
      <span>${escapeHtml(entry.text)}</span>
    `;
    list.append(item);
  }
  list.scrollTop = list.scrollHeight;
}

function updateControls() {
  $("step").disabled = state.running || state.sim.done;
  $("run").textContent = state.running ? "Pause" : state.sim.done ? "Re-run" : "Run";
  $("run").disabled = false;
  $("alternate").disabled = state.running;
  $("story-play").textContent = state.running ? "Pause" : state.sim.done ? "Play again" : "Play";
  $("story-fix").hidden = state.designKey === "safe";
  $("apply-safe").disabled = state.designKey === "safe";
  $("apply-safe").textContent = state.designKey === "safe" ? "Safe pattern active" : "Apply safe pattern";
}

function renderLegend() {
  const legend = $("edge-legend");
  legend.textContent = "";
  for (const kind of EDGE_KINDS) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = state.filters.has(kind) ? "" : "off";
    button.setAttribute("aria-pressed", state.filters.has(kind) ? "true" : "false");
    button.innerHTML = `<span class="swatch ${kind}"></span>${EDGE_LABELS[kind]}`;
    button.addEventListener("click", () => {
      if (state.filters.has(kind)) {
        if (state.filters.size === 1) return;
        state.filters.delete(kind);
      } else {
        state.filters.add(kind);
      }
      renderLegend();
      renderGraph();
    });
    legend.append(button);
  }
}

function exportDesign() {
  const design = currentDesign();
  const blob = new Blob([JSON.stringify(design, null, 2) + "\n"], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `${design.studio.id}.json`;
  link.click();
  URL.revokeObjectURL(url);
  showToast(`Exported ${design.studio.id}.json.`);
}

function bindEvents() {
  $("palette-search").addEventListener("input", (event) => {
    state.search = event.target.value;
    renderPalette();
  });
  document.querySelectorAll("[data-design]").forEach((button) => {
    button.addEventListener("click", () => selectDesign(button.dataset.design));
  });
  $("trust-viewer").append(...[{ id: YOU }, ...GROUPS, ...PEOPLE].map(({ id, name }) => new Option(name ?? personName(id), id)));
  $("trust-viewer").addEventListener("change", (event) => {
    state.trustViewer = event.target.value;
    renderTrust();
  });
  $("story-play").addEventListener("click", run);
  $("story-fix").addEventListener("click", () => {
    selectDesign("safe");
    run();
  });
  $("story-restart").addEventListener("click", () => selectDesign("faulty"));
  $("step").addEventListener("click", step);
  $("run").addEventListener("click", run);
  $("reset").addEventListener("click", resetSimulation);
  $("alternate").addEventListener("click", alternate);
  $("apply-safe").addEventListener("click", applySafePattern);
  $("export-design").addEventListener("click", exportDesign);
  document.addEventListener("keydown", (event) => {
    if (event.target.matches("input, textarea, select")) return;
    if (event.key === "ArrowRight") {
      event.preventDefault();
      step();
    } else if (event.key.toLowerCase() === "r") {
      resetSimulation();
    }
  });
}

async function loadJSON(path) {
  const response = await fetch(path, { cache: "no-store" });
  if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
  return response.json();
}

async function init() {
  renderLevel();
  try {
    const [primitives, booking, faulty, safe, sources] = await Promise.all([
      loadJSON("./data/primitives.json"),
      loadJSON("./data/booking.json"),
      loadJSON("./data/faulty-booking.json"),
      loadJSON("./data/safe-booking.json"),
      loadJSON("./data/SOURCES.json"),
    ]);
    state.primitives = primitives.primitives;
    state.booking = booking;
    state.sources = sources;
    state.designs = { faulty, safe };
    const requested = new URLSearchParams(window.location.search).get("design");
    state.designKey = requested === "safe" ? "safe" : "faulty";
    state.schedule = "A-first";
    state.sim = createSimulation(currentDesign(), state.schedule);
    setText($("upstream-commit"), `${sources.upstream.commit.slice(0, 10)}…`);
    $("upstream-commit").title = sources.upstream.commit;
    renderPalette();
    renderLegend();
    renderAll();
    bindEvents();
  } catch (error) {
    $("canvas-empty").hidden = false;
    setText($("canvas-empty"), `Could not load the demo data: ${error.message}`);
    showToast(`Could not load the demo data: ${error.message}`);
  }
}

init();
