// The page: one graph on which people draw a process, run it and check it.
// Editing is src/design-model.js, running is src/process.js, and the verdict and
// the contracts come from rhobuilder itself through src/engine.js.

import { problemsOfApp, rholangOfApp, sayCondition } from "./app-contract.js";
import { createAppView } from "./app-view.js";
import * as model from "./design-model.js";
import { loadEngine } from "./engine.js";
import { flowForm } from "./flow-form.js";
import { setUpHelp } from "./help.js";
import { ASK_TYPES, addTrust, logicOf, problemsOf, trustOf, withLogic } from "./logic.js";
import { logicForm } from "./logic-form.js";
import { LEVELS, LEVEL_KEY, chooseLevel } from "./levels.js";
import {
  ORDERS, callOf, choices, createRun, isRecord, labelOf, pick, readsOnly, starters, step, story, tryEveryOrder,
} from "./process.js";
import { peopleOf, startRun } from "./runner.js";
import { renderPeople, renderReviewers, setUpTrust } from "./trust-view.js";

const DRAFT_KEY = "vrb-design";
const MAX_BYTES = 1024 * 1024; // the limit rhobuilder puts on a design
const NODE = { w: 172, h: 58 };
const SVG_NS = "http://www.w3.org/2000/svg";
// rhobuilder ships hand-written contracts for this slug, not the generic ones.
const WORKED_EXAMPLE = "bookable-service";

const $ = (id) => document.getElementById(id);

// Storage can be refused (private windows, blocked cookies); the page still works.
const saved = {
  get(key) {
    try { return localStorage.getItem(key); } catch { return null; }
  },
  set(key, value) {
    try { localStorage.setItem(key, value); } catch { /* kept for this visit only */ }
  },
};

const state = {
  level: chooseLevel(new URLSearchParams(window.location.search).get("level"), saved.get(LEVEL_KEY)),
  design: model.emptyDesign(),
  registry: null,
  registryText: "",
  check: null, // the engine
  report: null,
  selected: null,
  tab: "run",
  file: null,
  run: null,
  order: "together",
  double: null, // two people for every box that starts; null lets the design decide
  playing: false,
  timer: null,
  turn: 0,
  search: null, // what trying every order found
  replay: null, // the picks still to play back
  light: null, // what the running app shows on the graph, instead of the run
  parts: null, // the new parts of this run, on rholo's interpreter
  ratings: {}, // who rated whom in this design; ratings outlive a run
  asking: false, // a part is answering; one step at a time
  answers: {}, // what was last typed for each question
  hidden: new Set(), // connection kinds switched off (Expert)
  query: "",
  undo: [],
  redo: [],
  lastField: null,
};

// ── Small DOM helpers ──────────────────────────────────────────────────────

function h(tag, props = {}, ...children) {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (name.startsWith("on")) element.addEventListener(name.slice(2), value);
    else if (name in element && name !== "list") element[name] = value;
    else element.setAttribute(name, value);
  }
  element.append(...children.flat().filter((child) => child !== null && child !== undefined && child !== false));
  return element;
}

function s(tag, attrs = {}, ...children) {
  const element = document.createElementNS(SVG_NS, tag);
  for (const [name, value] of Object.entries(attrs)) element.setAttribute(name, value);
  element.append(...children);
  return element;
}

// Redraw a panel without losing the reader's place or the control in use.
function redraw(container, children) {
  const controls = () => [...container.querySelectorAll("input, select, textarea, button")];
  const before = controls();
  const index = before.indexOf(document.activeElement);
  const { scrollTop } = container;
  container.replaceChildren(...children.flat().filter(Boolean));
  container.scrollTop = scrollTop;
  const after = controls();
  if (index >= 0 && after.length === before.length) after[index].focus({ preventScroll: true });
}

let toastTimer;
function toast(message) {
  $("toast").textContent = message;
  $("toast").hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $("toast").hidden = true; }, 4500);
}

// ── Changing the design ────────────────────────────────────────────────────

const snapshot = () => JSON.stringify(state.design);

function remember(before) {
  state.undo.push(before);
  if (state.undo.length > 100) state.undo.shift();
  state.redo = [];
}

const store = () => saved.set(DRAFT_KEY, snapshot());

// A change that redraws everything.
function edit(change) {
  const before = snapshot();
  change(state.design);
  state.lastField = null;
  if (snapshot() !== before) {
    remember(before);
    store();
  }
  recheck();
  // Leaving a text box saves it while the mouse is already down on a button.
  // Redrawing now would remove that button before the click reaches it.
  if (pointer.down) pointer.redraw = true;
  else render();
}

const pointer = { down: false, redraw: false };

function watchPointer() {
  const settle = () => {
    pointer.down = false;
    if (pointer.redraw) render();
    pointer.redraw = false;
  };
  const lift = () => setTimeout(settle); // a press that ends without a click
  document.addEventListener("pointerdown", () => { pointer.down = true; }, true);
  // Once the click has reached its button, redrawing is safe again.
  document.addEventListener("click", () => { pointer.down = false; }, true);
  document.addEventListener("click", (event) => {
    // A label passes its click on to its own box a moment later, so wait for that.
    if (event.target.closest("label")) lift();
    else settle();
  });
  document.addEventListener("pointerup", lift, true);
  document.addEventListener("pointercancel", lift, true);
}

// Typing: one undo step per field, and the field being typed in is not redrawn.
function type(fieldId, change) {
  const before = snapshot();
  change(state.design);
  if (snapshot() === before) return;
  if (state.lastField !== fieldId) remember(before);
  state.lastField = fieldId;
  store();
  recheck();
  renderTitle();
  renderRun();
  appView.render();
  if (!["tests", "run"].includes(state.tab)) renderTab();
  renderTabs();
}

function travel(from, to) {
  if (!from.length) return;
  to.push(snapshot());
  state.design = JSON.parse(from.pop());
  state.lastField = null;
  if (state.selected && !model.find(state.design, state.selected)) state.selected = null;
  store();
  recheck();
  render();
}

function replaceDesign(next, message) {
  remember(snapshot());
  state.design = model.normalize(next);
  state.selected = null;
  state.lastField = null;
  state.double = null;
  state.ratings = {};
  recheck();
  render();
  toast(`${message}${state.level === "simple" ? "" : " Undo brings back the previous one."}`);
}

function recheck() {
  appView.stop();
  state.report = state.check(snapshot(), state.registryText);
  resetRun();
}

// ── Opening, saving and sharing ────────────────────────────────────────────

// rhobuilder's own parser decides whether this is a design at all.
function readDesign(text) {
  if (text.length > MAX_BYTES) throw new Error("That file is larger than 1 MB.");
  let parsed;
  try { parsed = JSON.parse(text); } catch { throw new Error("That is not a JSON file."); }
  const { error } = state.check(text, state.registryText);
  if (error) throw new Error(`rhobuilder cannot read that design: ${error}`);
  if (parsed.schema !== model.SCHEMA) throw new Error(`That is not a ${model.SCHEMA} file.`);
  return parsed;
}

async function openFile(file) {
  if (!file) return;
  try {
    replaceDesign(readDesign(await file.text()), `Opened ${file.name}.`);
    store();
  } catch (error) {
    toast(error.message);
  }
}

function download(name, text) {
  const url = URL.createObjectURL(new Blob([text], { type: "application/octet-stream" }));
  h("a", { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function pipe(bytes, transform) {
  return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(transform)).arrayBuffer());
}

// The whole design travels in the part of the link that is never sent to a server.
async function shareLink(design = snapshot()) {
  const packed = await pipe(new TextEncoder().encode(design), new CompressionStream("deflate-raw"));
  let binary = "";
  for (const byte of packed) binary += String.fromCharCode(byte);
  const code = btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
  return `${window.location.origin}${window.location.pathname}#design=${code}`;
}

async function readLink(hash) {
  const code = hash.slice("#design=".length).replaceAll("-", "+").replaceAll("_", "/");
  let packed;
  try { packed = Uint8Array.from(atob(code), (char) => char.charCodeAt(0)); } catch { throw new Error("It is damaged or cut short."); }
  // Stop reading past the limit, so a tiny link cannot unpack into gigabytes.
  const reader = new Blob([packed]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
  const decoder = new TextDecoder();
  let text = "";
  for (let part = await reader.read(); !part.done; part = await reader.read()) {
    text += decoder.decode(part.value, { stream: true });
    if (text.length > MAX_BYTES) {
      await reader.cancel();
      throw new Error("The design in that link is larger than 1 MB.");
    }
  }
  return readDesign(text + decoder.decode());
}

async function copy(text, message) {
  try {
    await navigator.clipboard.writeText(text);
    toast(message);
  } catch {
    window.prompt("Copy this:", text);
  }
}

// ── Building blocks ────────────────────────────────────────────────────────

function renderBlocks() {
  const query = state.query.trim().toLowerCase();
  const groups = new Map();
  for (const primitive of state.registry.primitives) {
    const label = model.KIND_LABELS[primitive.kind] ?? primitive.kind;
    if (query && !`${label} ${primitive.id} ${primitive.arms.join(" ")}`.toLowerCase().includes(query)) continue;
    if (!groups.has(label)) groups.set(label, []);
    groups.get(label).push(primitive);
  }
  $("blocks").replaceChildren(
    ...[...groups].map(([label, primitives]) =>
      h("div", { className: "block-group" }, h("h3", {}, label),
        primitives.map((primitive) =>
          h("button", {
            type: "button", className: "block", title: `Use ${primitive.id}`,
            onclick: () => add((design) => model.addReuse(design, primitive)),
          }, h("strong", {}, primitive.id), h("small", {}, primitive.arms.join(" · ")))))),
    ...(groups.size ? [] : [h("p", { className: "muted" }, "Nothing matches. You may need a new part.")]),
  );
}

function add(change) {
  edit((design) => { state.selected = change(design); });
  if (window.matchMedia("(max-width: 900px)").matches) $("inspector").scrollIntoView({ behavior: "smooth" });
}

// ── The drawing ────────────────────────────────────────────────────────────

const TAG_WORDS = { reuse: "already exists", extend: "adapter", new: "new part" };
const STEP_NOTES = { check: "looks", effect: "does", process: "passes on", join: "waits for all",
  decide: "decides which way", first: "first to come goes on", stop: "undoes what was done" };

function subtitle(node) {
  if (node.type === "actor") return "person or group";
  if (isRecord(node)) return recordNote(node.id);
  if (node.type === "shared") return `shared · ${node.item.owner}`;
  if (node.type === "component") return ratingNote(node.id) ?? memoryNote(node.id) ?? node.item.primitive ?? TAG_WORDS[node.item.tag] ?? node.item.tag;
  return STEP_NOTES[node.item.kind] ?? (node.item.kind || "part");
}

const short = (text, max) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

function troubledKeys() {
  const keys = new Set();
  for (const check of allChecks()) {
    if (check.status === "fail") keys.add(model.explain(check).target?.key);
  }
  return keys;
}

function renderBoard() {
  const nodes = model.nodesOf(state.design, state.registry);
  const at = model.positionsOf(state.design, state.registry);
  const byId = new Map(nodes.map((node) => [node.id, node]));
  // While a run is on the graph, red means what went wrong in the run.
  const run = state.light ? { problems: [], ...state.light } : state.run;
  const troubled = state.light || run.step ? new Set() : troubledKeys();
  const broken = new Set(run.problems.map((problem) => problem.record));
  const width = Math.max(1010, ...nodes.map((node) => at[node.key].x + NODE.w / 2 + 30));
  const height = Math.max(430, ...nodes.map((node) => at[node.key].y + NODE.h / 2 + 30));
  const board = $("board");
  const focused = board.contains(document.activeElement) ? document.activeElement.dataset.key : null;
  board.setAttribute("viewBox", `0 0 ${width} ${height}`);
  board.style.minWidth = `${Math.round(width * 0.62)}px`;

  const arrow = s("marker", { id: "arrow", viewBox: "0 0 10 10", refX: 9, refY: 5, markerWidth: 12, markerHeight: 12, markerUnits: "userSpaceOnUse", orient: "auto" },
    s("path", { d: "M0 0 10 5 0 10z", class: "arrow" }));
  const wires = state.design.graph.edges.flatMap((edge) => {
    const from = byId.get(edge.from);
    const to = byId.get(edge.to);
    if (!from || !to || state.hidden.has(modeFor(edge, byId))) return [];
    const live = run.last?.edge === edge.id;
    const look = `wire wire-${modeFor(edge, byId)}${run.visited.includes(edge.id) ? " used" : ""}${live ? " live" : ""}${live && (run.last.problem || !run.last.ok) ? " wrong" : ""}`;
    const [a, b] = [at[from.key], at[to.key]];
    const middle = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 - 7, "text-anchor": "middle", class: "wire-label" };
    const text = wireText(edge, from);
    if (from === to) {
      const label = s("text", { ...middle, y: a.y - NODE.h / 2 - 34 });
      label.textContent = text;
      return [s("path", { d: `M${a.x + 34} ${a.y - NODE.h / 2} c18 -38 -86 -38 -68 0`, class: look, "data-edge": edge.id, "marker-end": "url(#arrow)" }), label];
    }
    // Boxes in one column are joined top to bottom, others side to side.
    if (Math.abs(b.x - a.x) < NODE.w && Math.abs(b.y - a.y) > NODE.h) {
      const down = b.y > a.y ? 1 : -1;
      const label = s("text", { ...middle, y: middle.y + 11 });
      label.textContent = text;
      return [s("path", {
        d: `M${a.x} ${a.y + (down * NODE.h) / 2} L${b.x} ${b.y - (down * NODE.h) / 2}`, class: look, "data-edge": edge.id, "marker-end": "url(#arrow)",
      }), label];
    }
    const forward = b.x >= a.x;
    const x1 = a.x + (forward ? NODE.w / 2 : -NODE.w / 2);
    const x2 = b.x + (forward ? -NODE.w / 2 : NODE.w / 2);
    const bend = Math.max(40, Math.abs(x2 - x1) / 2) * (forward ? 1 : -1);
    const label = s("text", { ...middle, x: (x1 + x2) / 2 });
    label.textContent = text;
    return [s("path", {
      d: `M${x1} ${a.y} C${x1 + bend} ${a.y} ${x2 - bend} ${b.y} ${x2} ${b.y}`, class: look, "data-edge": edge.id, "marker-end": "url(#arrow)",
    }), label];
  });
  const boxes = nodes.map((node) => {
    const { x, y } = at[node.key];
    const look = node.type === "component" ? `part-${node.item.tag}` : isRecord(node) ? "part-resource"
      : node.type === "vertex" ? `part-step part-${node.item.kind}` : `part-${node.type}`;
    const now = `${run.last?.to === node.id ? " live" : ""}${broken.has(node.id) ? " broken" : ""}`;
    const title = labelOf(node);
    const name = s("text", { x: x - NODE.w / 2 + 14, y: y - 3, class: "box-name" });
    name.textContent = short(title, 21);
    const note = s("text", { x: x - NODE.w / 2 + 14, y: y + 16, class: "box-note" });
    note.textContent = short(subtitle(node), 27);
    const box = s("g", {
      class: `box ${look}${now}${state.selected === node.key ? " selected" : ""}${troubled.has(node.key) ? " trouble" : ""}`,
      tabindex: 0, role: "button", "data-key": node.key,
      "aria-label": `${title}, ${subtitle(node)}${troubled.has(node.key) ? ", needs attention" : ""}`,
    },
    node.item.kind === "decide" ? s("polygon", { points: decideShape(x, y) }) : s("rect", { x: x - NODE.w / 2, y: y - NODE.h / 2, width: NODE.w, height: NODE.h, rx: { actor: 29, join: 29, check: 4, effect: 4, process: 4 }[node.item.kind ?? node.type] ?? 13 }), name, note,
    isRecord(node) && model.raceGuard(state.design, node.id) ? guardMark(x, y) : "",
    s("circle", { cx: x + NODE.w / 2, cy: y, r: 7, class: "port" }));
    return box;
  });
  board.replaceChildren(s("defs", {}, arrow), ...wires, ...boxes);
  if (!state.light) board.append(...waiting());
  if (!nodes.length) {
    const hint = s("text", { x: width / 2, y: height / 2, "text-anchor": "middle", class: "board-hint" });
    hint.textContent = "Add a person, a step and a record, then connect them.";
    board.append(hint);
  }
  if (focused) board.querySelector(`[data-key="${CSS.escape(focused)}"]`)?.focus();
}

const decideShape = (x, y) => [[-NODE.w / 2 - 8, 0], [-NODE.w / 2 + 12, -NODE.h / 2], [NODE.w / 2 - 12, -NODE.h / 2],
  [NODE.w / 2 + 8, 0], [NODE.w / 2 - 12, NODE.h / 2], [-NODE.w / 2 + 12, NODE.h / 2]].map(([dx, dy]) => `${x + dx},${y + dy}`).join(" ");

// The word on a connection. One out of a decision shows its condition.
function wireText(edge, from) {
  const plain = edge.verb && edge.verb !== "uses" ? edge.verb : "";
  if (from.item?.kind === "decide" && (edge.when || !plain)) return sayCondition(edge).replace(" is at most ", " ≤ ").replace(" is at least ", " ≥ ");
  return edge.kind === "late" ? `${plain || "too late"} (${edge.wait} blocks)` : edge.verb || edge.label || "";
}

// A record whose owner checks and changes it in one step.
function guardMark(x, y) {
  const text = s("text", { x: x + NODE.w / 2 - 12, y: y - NODE.h / 2 - 6, "text-anchor": "end", class: "guard" });
  text.textContent = "one owner decides";
  return text;
}

const modeFor = (edge, byId) => model.modeOf(edge, readsOnly(edge, byId.get(edge.from)), isRecord(byId.get(edge.to)));

// People waiting on the connection they will use next. Clicking one lets them go first.
function waiting() {
  const crowd = {};
  if (!state.run.step) return [];
  return choices(state.run).flatMap(({ edge, person, text }, index) => {
    const path = edgePath(edge);
    if (!path) return [];
    const at = path.getPointAtLength(Math.min(path.getTotalLength(), 16 + 27 * (crowd[edge] = (crowd[edge] ?? -1) + 1)));
    const title = s("title");
    title.textContent = `${text}. Click to let this happen next.`;
    const waiter = chip(person, at.x, at.y, { "data-next": index });
    waiter.append(title);
    return [waiter];
  });
}

function boardPoint(event) {
  const point = new DOMPoint(event.clientX, event.clientY).matrixTransform($("board").getScreenCTM().inverse());
  return { x: point.x, y: point.y };
}

function select(key) {
  if (state.level === "simple") return toast(describe(key));
  state.selected = key;
  renderBoard();
  renderInspector();
  $("inspector").scrollTop = 0;
}

// What a box is, for the level without an editing panel.
function describe(key) {
  const node = model.nodesOf(state.design, state.registry).find((entry) => entry.key === key);
  const next = state.design.graph.edges.filter((edge) => edge.from === node.id && edge.kind !== "authority").map((edge) => titleOf(edge.to));
  return `${labelOf(node)}: ${subtitle(node)}.${next.length ? ` Goes on to ${next.join(" and ")}.` : ""}`;
}

function setUpBoard() {
  const board = $("board");
  let drag = null;
  board.addEventListener("click", (event) => {
    const next = event.target.closest("[data-next]");
    if (next) stepOnce(Number(next.dataset.next));
  });
  board.addEventListener("pointerdown", (event) => {
    const box = event.target.closest("[data-key]");
    if (!box || event.button) return;
    event.preventDefault();
    const key = box.dataset.key;
    const start = boardPoint(event);
    const origin = model.positionsOf(state.design, state.registry)[key];
    drag = { key, start, origin, wire: event.target.classList.contains("port") && state.level !== "simple", before: snapshot(), moved: false };
    board.setPointerCapture(event.pointerId);
  });
  board.addEventListener("pointermove", (event) => {
    if (!drag) return;
    const now = boardPoint(event);
    if (!drag.moved && Math.hypot(now.x - drag.start.x, now.y - drag.start.y) < 5) return;
    drag.moved = true;
    if (drag.wire) {
      board.querySelector(".pending")?.remove();
      board.append(s("path", { d: `M${drag.origin.x + NODE.w / 2} ${drag.origin.y} L${now.x} ${now.y}`, class: "wire pending" }));
      return;
    }
    state.design.studio.layout[drag.key] = {
      x: Math.round(Math.max(NODE.w / 2 + 6, drag.origin.x + now.x - drag.start.x)),
      y: Math.round(Math.max(NODE.h / 2 + 6, drag.origin.y + now.y - drag.start.y)),
    };
    renderBoard();
  });
  board.addEventListener("pointerup", (event) => {
    if (!drag) return;
    const { key, wire, moved, before } = drag;
    drag = null;
    board.querySelector(".pending")?.remove();
    if (wire && moved) {
      const target = document.elementFromPoint(event.clientX, event.clientY)?.closest("#board [data-key]");
      if (target && target.dataset.key !== key) join(key, target.dataset.key, "uses");
      return;
    }
    if (moved) {
      remember(before);
      store();
      renderTitle();
    }
    select(key);
  });
  board.addEventListener("pointercancel", () => {
    if (drag?.moved && !drag.wire) state.design = JSON.parse(drag.before);
    drag = null;
    renderBoard();
  });
  board.addEventListener("keydown", (event) => {
    const key = event.target.closest?.("[data-key]")?.dataset.key;
    if (!key) return;
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      select(key);
    } else if (state.level !== "simple" && (event.key === "Delete" || event.key === "Backspace")) {
      event.preventDefault();
      removePart(key);
    }
  });
}

function join(fromKey, toKey, verb) {
  const nodes = new Map(model.nodesOf(state.design, state.registry).map((node) => [node.key, node]));
  let made = null;
  edit((design) => {
    made = model.connect(design, nodes.get(fromKey), nodes.get(toKey), verb);
    state.selected = fromKey;
  });
  if (!made) toast("Those two are already connected that way.");
}

function removePart(key) {
  if (!model.find(state.design, key)) return;
  edit((design) => {
    model.remove(design, key);
    state.selected = null;
  });
  toast("Removed. Undo brings it back.");
}

// ── Running the design on its graph ────────────────────────────────────────

const PACE = { simple: 1700, advanced: 900, expert: 900 };
const calm = window.matchMedia("(prefers-reduced-motion: reduce)");

// Null when the design itself says how many people come.
const doubled = () => state.double ?? (starters(state.design, state.registry).length === 1 || null);

// Back to the start. Every edit does this, so a run always shows the design as it is now.
function resetRun() {
  pause();
  state.turn += 1; // an answer still on its way belongs to the old run
  state.run = createRun(state.design, { registry: state.registry, double: doubled() });
  state.search = null;
  state.replay = null;
  state.parts = null;
  state.asking = false;
  state.light = null;
  $("ask").hidden = true;
}

function pause() {
  clearTimeout(state.timer);
  state.playing = false;
}

// New parts whose logic is finished answer for themselves. The others say yes.
const answers = (id) => Boolean(state.report.files) && state.design.components.find((part) => part.id === id)?.tag === "new"
  && logicOf(state.design, id) !== null && !problemsOf(state.design, id).length;

// People in a run and in the interpreter: "guest#2" is "guest 2" there, "guest" is "guest 1".
const inRunner = (person) => (person.includes("#") ? person.replace("#", " ") : `${person} 1`);

function nameOf(value) {
  const person = Object.keys(state.run.people).find((id) => inRunner(id) === value);
  if (person) return state.run.people[person].name;
  const actor = state.design.actors.find(({ id }) => `${id} 1` === value);
  return actor ? titleOf(actor.id) : value;
}

// Resolves to { ok, reason, before, after, source }, null for a part that says
// yes, or undefined when another step got there first.
async function answerFor(call) {
  if (!answers(call.component)) return null;
  const { turn } = state;
  if (!state.parts) $("story").textContent = "Getting rholo's interpreter ready…";
  const parts = await partsOfRun();
  const asks = turn === state.turn && parts.asks(call.component, call.action);
  if (!asks) return null;
  const inputs = asks.length ? await askPerson(call, asks) : {};
  if (state.asking || turn !== state.turn) return undefined;
  state.asking = true;
  return parts.act({ ...call, person: inRunner(call.person), inputs });
}

// A new run starts with the ratings people already gave.
function partsOfRun() {
  return (state.parts ??= startRun(state.design, state.report.files).then(async (parts) => {
    const trust = trustOf(state.design, answers);
    const known = new Set(parts.people.map(({ name }) => name));
    for (const [person, row] of trust ? Object.entries(state.ratings) : []) {
      for (const [whom, much] of Object.entries(row)) if (known.has(person) && known.has(whom)) await parts.act(ratingCall(trust, person, whom, much));
    }
    return parts;
  }));
}

const ratingCall = ({ ratings }, person, whom, much) =>
  ({ person, component: ratings.component, action: ratings.action, inputs: { [ratings.whom]: whom, [ratings.much]: much } });

let rating = 0; // ratings on their way to the contract

// Shown at once, then replaced by what the contract keeps.
async function rate(person, whom, much) {
  const trust = trustOf(state.design, answers);
  const { turn } = state;
  const before = state.ratings;
  state.ratings = { ...before, [person]: { ...before[person], [whom]: much } };
  renderReviews();
  rating += 1;
  let event;
  try {
    const parts = await partsOfRun();
    event = await parts.act(ratingCall(trust, person, whom, much));
    if (!event.ok) toast(event.reason);
  } catch (error) {
    if (turn === state.turn) state.parts = null;
    toast(error.message);
  }
  rating -= 1;
  if (turn !== state.turn) return;
  if (!event) state.ratings = before;
  else if (!rating) state.ratings = event.after[trust.ratings.memory];
  renderRun();
}

// Everybody in this run, by their name in the interpreter.
const present = () => peopleOf(state.design).filter(({ name, actor }) =>
  actor && (name.endsWith(" 1") || Object.keys(state.run.people).some((person) => inRunner(person) === name)));

// Asks the reader what this person answers. A newer question replaces this one,
// and then this one is never answered.
function askPerson(call, asks) {
  const person = nameOf(inRunner(call.person));
  const keyOf = (ask) => `${call.component}/${call.action}/${ask.name}/${ask.type}`;
  const inputs = asks.map((ask) => {
    const value = state.answers[keyOf(ask)];
    if (ask.type === "yesno" || ask.type === "person") {
      const options = ask.type === "yesno" ? [["yes", "yes"], ["no", "no"]]
        // Whoever is asked comes last, as the least likely answer.
        : present().sort((a, b) => (a.name === inRunner(call.person)) - (b.name === inRunner(call.person))).map(({ name }) => [name, nameOf(name)]);
      return h("select", {}, options.map(([key, text]) => new Option(text, key, false, key === value)));
    }
    return h("input", { type: ask.type === "number" ? "number" : "text", required: true, step: 1, value: value ?? "",
      ...(ask.type === "text" && { pattern: '[^"]*', title: "Words without a double quote" }) });
  });
  return new Promise((resolve) => {
    $("ask").replaceChildren(
      h("p", {}, `${titleOf(call.component)} asks ${person} (${call.action})`),
      ...asks.map((ask, index) => h("label", {}, `${ask.name} (${ASK_TYPES[ask.type]})`, inputs[index])),
      h("button", { type: "submit", className: "button primary" }, "Answer"));
    $("ask").onsubmit = (event) => {
      event.preventDefault();
      $("ask").hidden = true;
      const read = { number: Number, yesno: (value) => value === "yes" };
      resolve(Object.fromEntries(asks.map((ask, index) => {
        const { value } = inputs[index];
        state.answers[keyOf(ask)] = value;
        return [ask.name, read[ask.type]?.(value) ?? value];
      })));
    };
    $("ask").hidden = false;
    $("story").textContent = `Waiting for your answer as ${person}.`;
    inputs[0].focus();
  });
}

async function advance(chosen) {
  if (state.asking) return;
  state.light = null;
  const { turn, run } = state;
  // A part may have said no where the replayed order expected yes.
  const replayed = chosen === undefined && state.replay?.length > 0 && Boolean(run.ready[state.replay[0]]);
  const index = chosen ?? (replayed ? state.replay[0] : pick(run, state.order));
  $("ask").hidden = true;
  const call = callOf(run, index);
  let answer = null;
  try {
    answer = call && await answerFor(call);
  } catch (error) {
    if (turn !== state.turn) return;
    Object.assign(state, { parts: null, asking: false });
    pause();
    renderRun();
    toast(error.message);
    return;
  }
  if (turn !== state.turn || answer === undefined) return;
  if (answer) state.asking = false;
  if (state.run !== run || run.done) return; // another step came first
  const { ratings } = (answer && trustOf(state.design, answers)) ?? {};
  if (ratings?.component === call?.component && ratings) state.ratings = answer.after[ratings.memory];
  if (replayed) state.replay.shift();
  state.run = step(run, index, answer);
  if (state.run.done) {
    pause();
    if (state.run.outcome === "ok") state.search ??= tryEveryOrder(freshRun(), 1500);
  }
  renderRun();
  animate(state.run.last);
}

const freshRun = () => createRun(state.design, { registry: state.registry, double: doubled() });

function play() {
  if (state.playing) {
    pause();
    return renderRun();
  }
  if (state.run.done) resetRun();
  state.playing = true;
  renderRun(); // the button says Pause even while a part is asking something
  const tick = async () => {
    await advance();
    if (state.playing) state.timer = setTimeout(tick, PACE[state.level]);
  };
  // Move at once: a silent first wait makes the button look broken.
  tick();
}

function startAgain() {
  resetRun();
  renderRun();
}

function stepOnce(index) {
  pause();
  if (state.run.done) resetRun();
  if (index !== undefined) state.replay = null;
  return advance(index);
}

function searchOrders() {
  resetRun();
  state.search = tryEveryOrder(freshRun());
  const { picks, tried, complete } = state.search;
  if (picks) {
    state.replay = [...picks];
    toast("Found an order that goes wrong. Playing it.");
    play();
  } else {
    renderRun();
    toast(complete ? `Tried every order (${tried} situations). Nothing goes wrong.` : `Tried ${tried} situations and found nothing wrong. There are more.`);
  }
}

// Records that went wrong, in this run or in the order the search found.
function brokenRecords() {
  if (state.run.problems.length) return [...new Set(state.run.problems.map((problem) => problem.record))];
  if (!state.search?.picks) return [];
  const bad = state.search.picks.reduce((run, index) => step(run, index), freshRun());
  return [...new Set(bad.problems.map((problem) => problem.record))];
}

function makeFair() {
  const records = brokenRecords();
  edit((design) => records.forEach((id) => model.guardResource(design, id)));
  play();
}

function edgePath(id) {
  return $("board").querySelector(`path[data-edge="${CSS.escape(id)}"]`);
}

const initial = (person) => (state.run.people[person]?.name ?? person).split(" ").pop()[0].toUpperCase();

function chip(person, x, y, extra = {}) {
  const letter = s("text", { y: 4, "text-anchor": "middle" });
  letter.textContent = initial(person);
  return s("g", { class: "chip", transform: `translate(${x} ${y})`, ...extra }, s("circle", { r: 12 }), letter);
}

// The message travels along its connection.
function animate(event) {
  const path = event && edgePath(event.edge);
  if (!path) return;
  const board = $("board");
  const scroller = board.parentElement;
  const length = path.getTotalLength();
  const end = path.getPointAtLength(length);
  const scale = board.clientWidth / board.viewBox.baseVal.width;
  scroller.scrollTo({ left: end.x * scale - scroller.clientWidth / 2, behavior: calm.matches ? "auto" : "smooth" });
  if (calm.matches) return;
  const dot = chip(event.person, 0, 0);
  dot.classList.add("moving");
  board.append(dot);
  const started = performance.now();
  const frame = (now) => {
    const part = Math.min(1, (now - started) / 550);
    const at = path.getPointAtLength(length * part);
    dot.setAttribute("transform", `translate(${at.x} ${at.y})`);
    if (part < 1 && dot.isConnected) requestAnimationFrame(frame);
    else dot.remove();
  };
  requestAnimationFrame(frame);
}

function recordNote(id) {
  const record = state.run.records[id];
  if (!record) return "record";
  if (record.places === null) return record.version ? `changed ${record.version} time${record.version === 1 ? "" : "s"}` : "record";
  if (!record.holders.length) return record.places === 1 ? "free" : `${record.places} places free`;
  return `taken by ${record.holders.map((person) => state.run.people[person].name).join(", ")}`;
}

// What a part remembers, in words: "voters: Ann, Bo".
function sayMemory(value) {
  if (Array.isArray(value)) return value.map(nameOf).join(", ") || "nobody or nothing";
  if (value && typeof value === "object") return Object.entries(value).map(([key, item]) =>
    `${nameOf(key)} ${item && typeof item === "object" ? `(${sayMemory(item)})` : nameOf(item)}`).join(", ") || "nothing";
  return typeof value === "boolean" ? (value ? "yes" : "no") : String(nameOf(value));
}

const answersOf = (id) => state.run.trace.filter((event) => event.to === id && event.source);

// On the box: the last thing that changed in the part's memory.
function memoryNote(id) {
  const changed = answersOf(id).flatMap(({ before, after }) =>
    Object.keys(after).filter((name) => JSON.stringify(before[name]) !== JSON.stringify(after[name])).map((name) => `${name}: ${sayMemory(after[name])}`));
  return changed.at(-1) ?? null;
}

function ratingNote(id) {
  const count = Object.values(state.ratings).flatMap(Object.values).filter(Boolean).length;
  return count && trustOf(state.design, answers)?.ratings.component === id ? `${count} rating${count === 1 ? "" : "s"}` : null;
}

function runText() {
  const { run } = state;
  if (run.last || run.outcome === "empty") return story(run, state.search);
  return [state.design.app.summary, "Press Play."].filter(Boolean).join(" ");
}

// Everything a step changes. The panels for editing stay as they are.
function renderRun() {
  const { run, playing } = state;
  renderBoard();
  $("story").textContent = state.light?.text ?? runText();
  $("story").className = `story ${state.light ? (state.light.bad ? "stuck" : "") : run.outcome}`;
  $("play").textContent = playing ? "Pause" : run.done && run.outcome !== "empty" ? "Play again" : run.step ? "Go on" : "Play";
  $("play").disabled = run.outcome === "empty";
  $("step").disabled = playing || run.done;
  $("again").disabled = !run.step;
  $("search").disabled = run.outcome === "empty";
  $("fair").hidden = !run.done || !brokenRecords().length;
  // One button stands out: the fix when there is something to fix, else Play.
  $("fair").classList.toggle("primary", !$("fair").hidden);
  $("play").classList.toggle("primary", $("fair").hidden);
  $("order").value = state.order;
  $("double").checked = Boolean(doubled());
  if (state.tab === "run") renderTab();
  renderReviews();
  updateIssueLinks();
}

function runTab() {
  const { run } = state;
  const picking = !run.done && !state.playing;
  const people = Object.values(run.people);
  return [
    h("p", { className: "honesty" }, "Model trace only — not Rholo execution evidence."),
    ...logicNotes(),
    h("div", { className: "run-view" },
      h("div", {},
        h("h2", {}, "Who is where"),
        people.length ? h("ul", { className: "cards" }, people.map((person) => h("li", { className: `card ${person.status}` },
          h("strong", {}, person.name), h("span", {}, person.detail || "Has not started."))),
        Object.entries(run.records).map(([id, record]) => h("li", { className: `card record${record.places !== null && record.holders.length > record.places ? " broken" : ""}` },
          h("strong", {}, titleOf(id)), h("span", {}, recordNote(id)))))
          : h("p", { className: "muted" }, "Nobody yet."),
        state.design.components.map(({ id }) => [id, answersOf(id).at(-1)?.after]).filter(([, memory]) => memory).map(([id, memory]) =>
          h("div", {}, h("h3", {}, `${titleOf(id)} remembers`), h("ul", { className: "cards" }, Object.entries(memory).map(([name, value]) =>
            h("li", { className: "card record" }, h("strong", {}, name), h("span", {}, sayMemory(value))))))),
        picking && run.ready.length > 0 && h("div", {}, h("h3", {}, "What can happen next? You choose."),
          h("div", { className: "add-row" }, choices(run).map(({ text }, index) =>
            h("button", { type: "button", className: "button small", onclick: () => stepOnce(index) }, text)))),
        h("h3", {}, "Two people at one record"), h("ul", { className: "check-list" }, findings())),
      h("div", {},
        h("h2", {}, `What happened (${run.step})`),
        run.trace.length ? h("ol", { className: "trace" }, run.trace.map((event) =>
          h("li", { className: event.problem ? "bad" : event.ok ? "" : "refused" }, event.text, event.source && h("small", {}, ` · ${event.source}`))))
          : h("p", { className: "muted" }, "Press Play or Step."),
        run.stuck?.map((line) => h("p", { className: "bad" }, line)))),
  ];
}

// The app running in "Try the app" lights the graph instead of the pretend run.
function showLight(light) {
  if (light) pause();
  state.light = light;
  renderRun();
  if (light?.last) animate({ edge: light.last.edge, person: light.last.name || "app" });
}

const appView = createAppView($("app"), h, {
  design: () => state.design,
  registry: () => state.registry,
  show: showLight,
  goTo: (target) => goTo(target),
  download,
  copy,
  saved,
  link: async (extra, design) => `${await shareLink(JSON.stringify(design))}${extra}`,
});

// Which parts really answer in a run, and which only say yes.
function logicNotes() {
  const fresh = state.design.components.filter((part) => part.tag === "new");
  const list = (parts) => parts.map(({ id }) => titleOf(id)).join(", ");
  const real = fresh.filter(({ id }) => answers(id));
  const rest = fresh.filter(({ id }) => !answers(id));
  return [
    real.length && `The answers of ${list(real)} come from the contract itself, run by rholo's interpreter in this page. It is not a network. “Try every order” does not ask it.`,
    rest.length && `Says yes to everything until its logic is finished and the design passes the check: ${list(rest)}.`,
  ].filter(Boolean).map((text) => h("p", { className: "panel-note" }, text));
}

const titleOf = (id) => {
  const node = model.nodesOf(state.design, state.registry).find((entry) => entry.id === id);
  return node ? labelOf(node) : id;
};

// One line per shared record. The Expert words are the ones of rhobuilder issue #19.
function findings() {
  const broken = brokenRecords();
  const lines = Object.keys(state.run.records).map((id) => {
    const name = titleOf(id);
    const [word, text] = model.raceGuard(state.design, id)
      ? ["Controlled contention", `${name}: one owner decides, one person at a time.`]
      : broken.includes(id) ? ["Confirmed defect", `${name}: goes wrong when two people come at once.`]
        : state.search?.complete ? ["Compatible", `${name}: no order goes wrong in this model.`]
          : ["Undetermined", `${name}: no rule yet. Press “Try every order” to find out.`];
    return h("li", { className: broken.includes(id) ? "bad" : "" }, text, state.level === "expert" && h("small", {}, ` ${word}`));
  });
  return lines.length ? lines : [h("li", {}, "This design has no records.")];
}

// ── Details of the selected part, or of the app ────────────────────────────

function field(id, label, value, change, { hint, rows, commit } = {}) {
  const input = h(rows ? "textarea" : "input", { id: `f-${id}`, value: value ?? "", ...(rows ? { rows } : { type: "text" }) });
  if (commit) input.addEventListener("change", () => change(input.value));
  else input.addEventListener("input", () => type(`${state.selected}/${id}`, (design) => change(design, input.value)));
  return h("div", { className: "field" }, h("label", { htmlFor: input.id }, label), input, hint && h("small", {}, hint));
}

function choice(id, label, value, options, change) {
  const input = h("select", { id: `f-${id}`, onchange: () => change(input.value) },
    options.map(([key, text]) => new Option(text, key, false, key === value)));
  return h("div", { className: "field" }, h("label", { htmlFor: input.id }, label), input);
}

function ticks(legend, options, chosen, change) {
  return h("fieldset", { className: "ticks" }, h("legend", {}, legend),
    options.map(([value, text]) => h("label", {}, h("input", {
      type: "checkbox", checked: chosen.includes(value),
      onchange: (event) => change(event.target.checked ? [...chosen, value] : chosen.filter((item) => item !== value)),
    }), ` ${text}`)));
}

// Changes made from a form act on the design passed in, never on an old copy.
const selectedItem = (design) => model.find(design, state.selected);
const words = (text) => text.split(/[\s,]+/).filter(Boolean);

function appForm() {
  const { app, uniqueValue } = state.design;
  return [
    h("h2", {}, "About your app"),
    field("name", "Name", app.name, (design, value) => {
      const followed = design.app.slug === model.slugify(design.app.name);
      design.app.name = value;
      if (followed) {
        design.app.slug = model.slugify(value);
        $("f-slug").value = design.app.slug;
      }
    }),
    field("summary", "What does it do?", app.summary, (design, value) => { design.app.summary = value; }, { rows: 2 }),
    field("uniqueValue", "What is new about it?", uniqueValue, (design, value) => { design.uniqueValue = value; },
      { rows: 2, hint: "The part nobody has built yet. Everything else can be reused." }),
    field("slug", "Short name", app.slug, (design, value) => { design.app.slug = value; },
      { hint: "Small letters, numbers and dashes. Used for the project folder." }),
    h("div", { id: "f-networks", tabIndex: -1 },
      ticks("Where will it run?", [["devnet", "Devnet (private, for trying things)"], ["testnet", "Testnet (public, no real value)"]],
        app.networks, (networks) => edit((design) => { design.app.networks = networks; }))),
  ];
}

function idField() {
  const item = selectedItem(state.design);
  return field("id", "Name", item.label ?? item.id, (value) => {
    const wanted = model.slugify(value);
    const before = state.selected;
    edit((design) => { state.selected = model.rename(design, state.selected, value); });
    if (wanted && wanted !== before.slice(before.indexOf(":") + 1) && state.selected === before) toast("Another part already has that name.");
  }, { commit: true });
}

function componentForm(item) {
  const primitive = state.registry.primitives.find((entry) => entry.id === item.primitive);
  const facts = primitive && h("p", { className: "panel-note" },
    `Can do: ${primitive.arms.join(", ")}. From ${primitive.owner}, marked “${primitive.status}” in the rhobuilder registry.`,
    state.level === "expert" && h("span", { className: "pin" }, ` Pinned at ${primitive.pinnedCommit ?? "unknown"}. ${
      Object.entries(primitive.networks ?? {}).map(([network, info]) => `${network}: ${info.verified ?? "unknown"}`).join(", ")}`));
  const setTag = (tag) => edit((design) => {
    const part = selectedItem(design);
    part.tag = tag;
    if (tag === "extend") {
      part.mode ??= "adapter-only";
      part.adapter ||= `${part.id}-adapter.rho`;
    }
  });
  if (item.tag === "reuse" || item.tag === "extend") {
    return [
      h("p", { className: "tag-line" }, `Uses ${item.primitive}`), facts,
      choice("tag", "How do you use it?", item.tag, [["reuse", "As it is"], ["extend", "Through my own adapter"]], setTag),
      item.tag === "extend" && field("whyExtend", "Why does it need an adapter?", item.whyExtend,
        (design, value) => { selectedItem(design).whyExtend = value; }, { rows: 2 }),
    ];
  }
  const kinds = Object.entries(model.KIND_LABELS);
  const conflicts = (state.report.reuse?.conflicts ?? []).filter((conflict) => conflict.component === item.id);
  return [
    conflicts.length > 0 && h("div", { className: "notice" }, h("p", {}, "rholo already has this. Use one of these instead:"),
      conflicts.map(({ primitive: id }) => h("button", {
        type: "button", className: "button small", onclick: () => edit((design) => model.reuseInstead(design, selectedItem(design).id, id)),
      }, `Use ${id}`))),
    choice("kind", "What is it about?", item.kind ?? "custom", kinds, (kind) => edit((design) => { selectedItem(design).kind = kind; })),
    field("whyUnique", "Why does it have to be new?", item.whyUnique,
      (design, value) => { selectedItem(design).whyUnique = value; }, { rows: 2 }),
    field("arms", "What can it do?", item.arms.join(" "),
      (value) => edit((design) => model.setArms(design, selectedItem(design), words(value))),
      { commit: true, hint: "One word per action, for example: open vote close" }),
    logicForm(state.design, item.id, edit),
    ticks("Which existing blocks did you look at first?", state.registry.primitives.map((entry) => [entry.id, entry.id]),
      item.noRegisteredAlternative, (list) => edit((design) => { selectedItem(design).noRegisteredAlternative = list; })),
  ];
}

function resourceForm(item) {
  const guard = model.raceGuard(state.design, item.id);
  return [
    h("p", { className: "tag-line" }, "Something the app keeps track of"),
    field("capacity", "How many people can have it?", item.capacity ?? "", (design, value) => {
      const places = Number.parseInt(value, 10);
      if (places > 0) selectedItem(design).capacity = places;
      else delete selectedItem(design).capacity;
    }, { hint: "1 for a seat. Leave it empty if everybody may change it, like a list of votes." }),
    h("div", { className: "ticks" }, h("label", {}, h("input", {
      type: "checkbox", checked: Boolean(guard),
      onchange: (event) => edit((design) => (event.target.checked ? model.guardResource : model.unguardResource)(design, item.id)),
    }), " One owner decides, one person at a time"),
    h("small", {}, guard ? `Rule in the design: ${guard.mechanism}.` : "Without this rule people look first and change it after, so two can do it at once."),
    h("small", {}, "The generated contract starts with separate get and set calls. Whoever writes it must turn this rule into one step.")),
    field("lifecycle", "Its stages, in order", item.lifecycle.join(" "),
      (design, value) => { selectedItem(design).lifecycle = words(value); },
      { hint: "For example: open voting closed" }),
  ];
}

function stepForm(item) {
  if (!(item.kind in model.STEP_KINDS)) return [h("p", { className: "tag-line" }, "Part of the design's graph")];
  return [choice("kind", "What does this step do?", item.kind, Object.entries(model.STEP_KINDS),
    (kind) => edit((design) => { selectedItem(design).kind = kind; }))];
}

const MODES = { send: "sends to it", read: "looks at it", change: "changes it", again: "goes back and repeats", recovery: "only if refused",
  late: "if it takes too long", undo: "to undo it if called off", authority: "permission only" };

function modeChoice(edge, byId) {
  const from = byId.get(edge.from);
  const modes = [
    ...(edge.from === edge.to ? [] : isRecord(byId.get(edge.to)) ? ["read", "change", "recovery"] : ["send", "again", "recovery", ...(from.type === "actor" ? ["late"] : [])]),
    "undo", ...(edge.from === edge.to ? [] : ["authority"]),
  ];
  const mode = modeFor(edge, byId);
  return h("select", { "aria-label": `What the connection from ${edge.from} to ${edge.to} means`,
    onchange: (event) => edit((design) => model.setMode(design, edge.id, event.target.value)),
  }, modes.map((key) => new Option(MODES[key], key, false, key === mode)));
}

function connections(node) {
  const { edges } = state.design.graph;
  const mine = edges.filter((edge) => edge.from === node.id || edge.to === node.id);
  const byId = new Map(model.nodesOf(state.design, state.registry).map((entry) => [entry.id, entry]));
  // A part can be connected to itself, to undo what it did.
  const others = model.nodesOf(state.design, state.registry).filter((other) => other.key !== node.key || node.type === "component");
  const target = h("select", { "aria-label": "Connect to" }, others.map((other) => new Option(other.key === node.key ? "itself, to undo it" : labelOf(other), other.key)));
  // Offer the target's own actions, so the word on the connection can run one.
  const actions = h("datalist", { id: "actions" });
  const offer = () => {
    const { item } = others.find((other) => other.key === target.value) ?? {};
    const primitive = state.registry.primitives.find((entry) => entry.id === item?.primitive);
    actions.replaceChildren(...(primitive?.arms ?? item?.arms ?? []).map((arm) => new Option(arm, arm)));
  };
  target.onchange = offer;
  offer();
  const verb = h("input", { type: "text", "aria-label": "What it does there", placeholder: "books, pays, reads…", list: "actions" });
  return h("div", { className: "connections" }, h("h3", {}, "Connections"),
    mine.map((edge) => h("div", { className: "connection" },
      edge.from === node.id ? h("span", {}, "→ ") : h("span", {}, `${titleOf(edge.from)} `),
      h("input", {
        type: "text", value: edge.verb ?? "", "aria-label": `Connection from ${edge.from} to ${edge.to}`,
        onchange: (event) => edit((design) => {
          design.graph.edges.find((other) => other.id === edge.id).verb = event.target.value.trim() || "uses";
        }),
      }),
      h("span", {}, edge.from === node.id ? ` ${titleOf(edge.to)}` : ""),
      edge.from === node.id && modeChoice(edge, byId),
      h("button", { type: "button", className: "button small ghost", "aria-label": `Remove connection from ${edge.from} to ${edge.to}`,
        onclick: () => edit((design) => model.disconnect(design, edge.id)) }, "×"),
      edge.from === node.id && flowForm(state.design, state.registry, edge, node, h, edit))),
    others.length > 0 && h("div", { className: "connect-row" }, actions, verb, target,
      h("button", { type: "button", className: "button small", onclick: () => join(state.selected, target.value, verb.value) }, "Connect")));
}

function renderInspector() {
  const node = model.nodesOf(state.design, state.registry).find((entry) => entry.key === state.selected);
  if (!node) return redraw($("inspector"), appForm());
  const editable = node.type !== "shared";
  const body = {
    actor: () => [h("p", { className: "tag-line" }, "Someone who uses the app"),
      choice("people", "How many people play this part in a run?", String(model.crowdOf(node.item)),
        Array.from({ length: model.MAX_CROWD }, (_, index) => [String(index + 1), String(index + 1)]),
        (value) => edit((design) => { selectedItem(design).people = Number(value); })),
      node.item.capabilities.length > 0 && h("p", { className: "panel-note" }, `Can: ${node.item.capabilities.join(", ")}`),
      state.design.graph.edges.some((edge) => edge.from === node.id && edge.kind !== "authority") && h("div", { className: "ticks" }, h("label", {}, h("input", {
        type: "checkbox", checked: starters(state.design, state.registry).includes(node.id),
        onchange: (event) => edit((design) => { selectedItem(design).begins = event.target.checked; }),
      }), " Can begin the process"), h("small", {}, "Everybody else waits until the process reaches them."))],
    component: () => componentForm(node.item),
    resource: () => resourceForm(node.item),
    vertex: () => stepForm(node.item),
    shared: () => [h("h2", {}, node.id), h("p", { className: "tag-line" }, `Already on rholo, owned by ${node.item.owner}`)],
  }[node.type]();
  redraw($("inspector"), [
    h("button", { type: "button", className: "text-button", onclick: () => select(null) }, "← About your app"),
    editable && idField(), ...body, connections(node),
    editable && h("button", { type: "button", className: "button small danger", onclick: () => removePart(state.selected) }, "Remove this part"),
  ]);
}

// ── Check, tests, contracts ──────────────────────────────────────────

function allChecks() {
  return [...(state.report?.validation?.checks ?? []), ...(state.report?.reuse?.checks ?? [])];
}

function goTo(target) {
  if (target.tab) return openTab(target.tab);
  if (target.palette) {
    $("palette").focus();
    return $("palette").scrollIntoView({ behavior: "smooth", block: "nearest" });
  }
  select(target.key ?? null);
  $("inspector").scrollIntoView({ behavior: "smooth", block: "nearest" });
  if (target.field) $(`f-${target.field}`)?.focus();
}

function checkRows(status) {
  const seen = new Set();
  return allChecks().filter((check) => check.status === status).flatMap((check) => {
    const { text, target } = model.explain(check);
    if (seen.has(text)) return [];
    seen.add(text);
    return [h("li", { title: check.detail }, target
      ? h("button", { type: "button", className: "text-button", onclick: () => goTo(target) }, text) : text)];
  });
}

// What the new parts still need before a run can use them.
function logicRows() {
  return state.design.components.filter((part) => part.tag === "new").flatMap(({ id }) => {
    const left = logicOf(state.design, id) ? problemsOf(state.design, id).map(({ text }) => text) : ["Say what it does."];
    return left.map((text) => h("li", {},
      h("button", { type: "button", className: "text-button", onclick: () => goTo({ key: `component:${id}` }) }, `${titleOf(id)}: ${text}`)));
  });
}

const contracts = () => withLogic(state.design, state.report.files ?? {});
const saveFile = (files, name) => h("button", {
  type: "button", className: "button small", onclick: () => download(name.split("/").pop(), files[name]),
}, `Download ${name.split("/").pop()}`);

function checkTab() {
  if (state.report.error) return [h("p", { className: "notice" }, `rhobuilder cannot read this design: ${state.report.error}`)];
  const problems = checkRows("fail");
  const notes = checkRows("warn");
  const slug = state.design.app.slug;
  const logic = logicRows();
  const { files, written } = contracts();
  return [
    h("h2", { className: state.report.ok ? "good" : "bad" },
      state.report.ok ? "This design passes rhobuilder's check" : `${problems.length} thing${problems.length === 1 ? "" : "s"} left to do`),
    problems.length > 0 && h("ul", { className: "check-list" }, problems),
    notes.length > 0 && h("details", { open: state.report.ok }, h("summary", {}, `Worth knowing (${notes.length})`),
      h("ul", { className: "check-list" }, notes)),
    logic.length > 0 && h("div", {}, h("h3", {}, "What your new parts do"),
      h("p", { className: "panel-note" }, "rhobuilder does not check this. Until it is finished, the part says yes to everything in a run."),
      h("ul", { className: "check-list" }, logic)),
    state.report.ok && h("div", {}, h("h3", {}, "Next: make the project"),
      h("p", { className: "panel-note" }, "Save design.json into a rhobuilder checkout, then run:"),
      h("pre", {}, `rhobuilder design check --path design.json\nrhobuilder new ${slug} --design design.json --template full --apply`),
      written.size > 0 && h("div", {}, h("p", { className: "panel-note" }, "Then put the parts you wrote over the empty ones in contracts/src:"),
        h("div", { className: "add-row" }, [...written.values()].map((name) => saveFile(files, name))))),
    h("p", { className: "panel-note" },
      "This is rhobuilder's own check, running in your browser. It checks the design, not the finished app: nothing has been run or deployed."),
  ];
}

function testsTab() {
  const { acceptance, conservation, components } = state.design;
  const covers = components.flatMap((part) => [
    [`part ${part.id}`, part.id],
    ...part.arms.map((arm) => [`arm ${part.id}.${arm}`, `${part.id}: ${arm}`]),
  ]);
  const part = (item, index, name, label) => field(`test-${index}-${name}`, label, item[name],
    (design, value) => { design.acceptance[index][name] = value; });
  return [
    h("h2", {}, "How will you know it works?"),
    acceptance.map((item, index) => h("div", { className: "test-card" },
      part(item, index, "given", "Given"), part(item, index, "when", "When"), part(item, index, "then", "Then"),
      covers.length > 0 && ticks("This tests", covers,
        [...item.components.map((id) => `part ${id}`), ...item.arms.map((arm) => `arm ${arm}`)],
        (list) => edit((design) => {
          const pick = (prefix) => list.filter((entry) => entry.startsWith(prefix)).map((entry) => entry.slice(prefix.length));
          Object.assign(design.acceptance[index], { components: pick("part "), arms: pick("arm ") });
        })),
      h("button", { type: "button", className: "button small ghost",
        onclick: () => edit((design) => { design.acceptance.splice(index, 1); }) }, "Remove test"))),
    h("button", { type: "button", className: "button small", onclick: () => edit(model.addAcceptance) }, "+ Test"),
    h("h2", {}, "Where does the money go?"),
    h("p", { className: "panel-note" }, "Only if the app moves money. Say what must always add up."),
    conservation.map((item, index) => h("div", { className: "test-card" },
      field(`flow-${index}-path`, "From and to", item.path, (design, value) => { design.conservation[index].path = value; }),
      field(`flow-${index}-assertion`, "What must stay true", item.assertion, (design, value) => { design.conservation[index].assertion = value; }),
      h("button", { type: "button", className: "button small ghost",
        onclick: () => edit((design) => { design.conservation.splice(index, 1); }) }, "Remove"))),
    h("button", { type: "button", className: "button small",
      onclick: () => edit((design) => { design.conservation.push({ path: "", assertion: "" }); }) }, "+ Money path"),
  ];
}

function codeTab() {
  const { files: starting, written } = contracts();
  const own = new Set(written.values());
  const whole = `${state.design.app.slug || "app"}.rho`;
  const files = problemsOfApp(state.design, state.registry).length ? starting : { [whole]: rholangOfApp(state.design, state.registry), ...starting };
  const names = Object.keys(files);
  if (state.report.contractsError && !files[whole]) {
    return [h("p", { className: "notice" }, `rhobuilder cannot generate contracts for this design: ${state.report.contractsError}`)];
  }
  if (!names.length) return [h("p", { className: "muted" }, "The Rholang appears here once the design passes the check.")];
  if (!files[state.file]) state.file = names.find((name) => name.endsWith(".rho"));
  return [
    files[whole] && h("p", { className: "panel-note" }, `${whole} is the whole drawing as one app. It is what “Try the app” runs.`),
    names.length > 1 && h("p", { className: "panel-note" }, state.design.app.slug === WORKED_EXAMPLE
      ? "These are the general patterns. For this example the rhobuilder command uses its own hand-written contracts instead."
      : "The other files are starting code, the same as the rhobuilder command writes. New parts without logic are still empty. Nothing here has been deployed."),
    own.size > 0 && h("p", { className: "panel-note" }, `Written from what you said the part does: ${[...own].map((name) => name.split("/").pop()).join(", ")}.`),
    h("div", { className: "code-view" },
      h("div", { className: "file-list" }, names.map((name) => h("button", {
        type: "button", className: name === state.file ? "active" : "", "aria-pressed": String(name === state.file),
        onclick: () => { state.file = name; renderTab(); },
      }, name.split("/").pop()))),
      h("div", { className: "code-body" },
        h("div", { className: "add-row" },
          h("button", { type: "button", className: "button small", onclick: () => copy(files[state.file], "Copied.") }, "Copy"),
          h("button", { type: "button", className: "button small", onclick: () => download(state.file.split("/").pop(), files[state.file]) }, "Download")),
        h("pre", { tabIndex: 0 }, files[state.file]))),
  ];
}

const TABS = { run: runTab, check: checkTab, tests: testsTab, code: codeTab };

function renderTabs() {
  for (const button of document.querySelectorAll("[data-tab]")) {
    const active = button.dataset.tab === state.tab;
    button.setAttribute("aria-selected", String(active));
    button.tabIndex = active ? 0 : -1;
  }
  const left = checkRows("fail").length;
  $("tab-check").textContent = state.report.ok ? "Check ✓" : `Check (${left})`;
}

function renderTab() {
  $("tab-panel").setAttribute("aria-labelledby", `tab-${state.tab}`);
  redraw($("tab-panel"), TABS[state.tab]());
}

function openTab(tab) {
  state.tab = tab;
  renderTabs();
  renderTab();
  $("tab-panel").scrollIntoView({ behavior: "smooth", block: "nearest" });
}

function renderTitle() {
  $("app-title").textContent = state.design.app.name || "Your new design";
  $("undo").disabled = !state.undo.length;
  $("redo").disabled = !state.redo.length;
}

function issueUrl() {
  const { run, design } = state;
  const params = new URLSearchParams({
    title: `Feedback: ${design.app.name || "new design"}`,
    body: [
      `Page: ${window.location.origin}${window.location.pathname}`, `Level: ${state.level}`, `Design: ${design.app.name || "new design"}`,
      `Order: ${ORDERS[state.order]}`, `Step: ${run.step}`, `Outcome: ${run.outcome}`, "", "What should change?", "",
    ].join("\n"),
  });
  return `https://github.com/rhovision-org/visual-rhobuilder/issues/new?${params}`;
}

function updateIssueLinks() {
  for (const id of ["add-issue", "footer-add-issue"]) $(id).href = issueUrl();
}

// Whose word counts for you: the sample people who looked at the booking
// example, or everybody in a design that has a part for ratings.
function renderReviews() {
  const example = ["faulty-booking", "safe-booking"].includes(state.design.studio.id);
  // Trust added to an empty drawing has nobody to show yet.
  const trust = present().length > 0 && trustOf(state.design, answers);
  $("trust").hidden = !example && !trust;
  if (example) renderReviewers(state.level, model.raceGuard(state.design, "slot") ? "safe" : "faulty");
  else if (trust) {
    const { votes } = trust;
    renderPeople(state.level, {
      people: present().map(({ name }) => ({ id: name, name: nameOf(name) })),
      votes: votes && (answersOf(votes.component).at(-1)?.after[votes.memory] ?? {}), ratings: state.ratings, rate,
    });
  }
}

function renderKinds() {
  $("kinds").replaceChildren(...Object.entries(MODES).map(([mode, label]) => h("button", {
    type: "button", className: `kind kind-${mode}`, "aria-pressed": String(!state.hidden.has(mode)),
    onclick: () => {
      if (!state.hidden.delete(mode)) state.hidden.add(mode);
      renderKinds();
      renderBoard();
    },
  }, label)));
}

function render() {
  pointer.redraw = false;
  renderTitle();
  renderRun();
  appView.render();
  renderInspector();
  renderTabs();
  renderTab();
}

// ── Levels: what is shown, never what is allowed ───────────────────────────

function setLevel(level) {
  state.level = level;
  saved.set(LEVEL_KEY, level);
  const url = new URL(window.location.href);
  url.searchParams.delete("level");
  window.history.replaceState(null, "", url);
  renderLevel();
  render();
}

function renderLevel() {
  document.documentElement.dataset.level = state.level;
  $("level-switch").replaceChildren(...LEVELS.map(({ id, label, blurb }) => h("button", {
    type: "button", title: blurb, className: id === state.level ? "active" : "", "aria-pressed": String(id === state.level),
    onclick: () => {
      setLevel(id);
      $("level-switch").querySelector(".active").focus();
    },
  }, label)));
}

// ── Start ──────────────────────────────────────────────────────────────────

const EXAMPLES = {
  purchase: ["Purchase approval: decide, wait, undo", "./data/purchase.json"],
  faulty: ["Two guests, one seat", "./data/faulty-booking.json"],
  safe: ["Two guests, one owner", "./data/safe-booking.json"],
  ticket: ["Ticket sale: two things at once", "./data/ticket-sale.json"],
  voting: ["Group or organization vote, with trust", "./data/voting.json"],
  trust: ["FreeTrust: people, groups, organizations", "./data/trust.json"],
};

function startBlank() {
  if (state.level === "simple") setLevel("advanced");
  replaceDesign(model.emptyDesign(), "Started a new design.");
  store();
}

function setUpButtons(examples) {
  $("undo").onclick = () => travel(state.undo, state.redo);
  $("redo").onclick = () => travel(state.redo, state.undo);
  $("new").onclick = startBlank;
  $("example").append(...Object.entries(EXAMPLES).map(([key, [label]]) => new Option(label, key)));
  $("example").onchange = (event) => {
    const key = event.target.value;
    event.target.value = "";
    replaceDesign(examples[key], `Opened “${EXAMPLES[key][0]}”.`);
    store();
  };
  $("open").onclick = () => $("file").click();
  $("file").onchange = () => { openFile($("file").files[0]); $("file").value = ""; };
  $("save").onclick = () => download("design.json", `${JSON.stringify(state.design, null, 2)}\n`);
  $("share").onclick = async () => copy(await shareLink(), "Link copied. It contains the whole design.");
  $("add-actor").onclick = () => add((design) => model.addActor(design));
  $("add-step").onclick = () => add((design) => model.addStep(design));
  $("add-join").onclick = () => add((design) => model.addStep(design, "join"));
  for (const kind of ["decide", "first", "stop"]) $(`add-${kind}`).onclick = () => add((design) => model.addStep(design, kind));
  $("add-resource").onclick = () => add((design) => model.addResource(design));
  $("add-trust").onclick = () => add((design) => {
    const { ratings } = trustOf(design, (id) => logicOf(design, id)) ?? {};
    return ratings ? `component:${ratings.component}` : addTrust(design);
  });
  $("add-new").onclick = () => add((design) => model.addNew(design));
  $("block-search").oninput = (event) => { state.query = event.target.value; renderBlocks(); };
  $("play").onclick = play;
  $("step").onclick = () => stepOnce();
  $("again").onclick = startAgain;
  $("fair").onclick = makeFair;
  $("search").onclick = searchOrders;
  $("order").append(...Object.entries(ORDERS).map(([key, label]) => new Option(label, key)));
  $("order").onchange = (event) => { state.order = event.target.value; startAgain(); };
  $("double").onchange = (event) => { state.double = event.target.checked; startAgain(); };
  const tabs = [...document.querySelectorAll("[data-tab]")];
  for (const [index, button] of tabs.entries()) {
    button.onclick = () => openTab(button.dataset.tab);
    button.onkeydown = (event) => {
      const move = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
      if (!move) return;
      const next = tabs[(index + move + tabs.length) % tabs.length];
      openTab(next.dataset.tab);
      next.focus();
    };
  }
  document.addEventListener("keydown", (event) => {
    // Inside a text box the browser's own undo is the one people expect.
    if (!(event.ctrlKey || event.metaKey) || event.target.matches("input, textarea, select")) return;
    const key = event.key.toLowerCase();
    if (key === "z" || key === "y") {
      event.preventDefault();
      (key === "y" || event.shiftKey ? $("redo") : $("undo")).click();
    }
  });
}

async function start() {
  const get = async (path) => {
    const response = await fetch(path);
    if (!response.ok) throw new Error(`${path}: ${response.status}`);
    return response;
  };
  const [wasm, registryText, ...loaded] = await Promise.all([
    get("./engine/engine.wasm").then((r) => r.arrayBuffer()),
    get("./data/primitives.json").then((r) => r.text()),
    ...Object.values(EXAMPLES).map(([, path]) => get(path).then((r) => r.json())),
  ]);
  state.check = await loadEngine(wasm);
  state.registryText = registryText;
  state.registry = JSON.parse(registryText);
  const examples = Object.fromEntries(Object.keys(EXAMPLES).map((key, index) => [key, loaded[index]]));

  const url = new URL(window.location.href);
  const wanted = examples[url.searchParams.get("design")];
  url.searchParams.delete("design");
  window.history.replaceState(null, "", url);
  state.design = model.normalize(wanted ?? examples.faulty);
  try {
    const draft = wanted ? null : saved.get(DRAFT_KEY);
    if (draft) state.design = model.normalize(readDesign(draft));
  } catch { /* a draft that can no longer be read */ }
  setUpButtons(examples);
  setUpTrust(saved);
  renderKinds();
  setUpBoard();
  watchPointer();
  renderBlocks();
  recheck();
  render();

  const openLink = async () => {
    if (!window.location.hash.startsWith("#design=")) return;
    const { hash, pathname, search } = window.location;
    const end = hash.includes("&") ? hash.indexOf("&") : hash.length;
    window.history.replaceState(null, "", pathname + search);
    try {
      // The saved draft is left alone until this design is edited.
      const design = await readLink(hash.slice(0, end));
      replaceDesign(design, "Opened the design in this link.");
      if (end < hash.length) await appView.open(hash.slice(end + 1));
    } catch (error) {
      toast(`That link could not be opened. ${error.message}`);
    }
  };
  window.addEventListener("hashchange", openLink);
  await openLink();
}

renderLevel();
setUpHelp();
start().catch((error) => {
  $("story").textContent = `The page could not start: ${error.message}`;
});
