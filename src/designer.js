// The designer page. The model is src/design-model.js; the verdict and the
// contracts come from rhobuilder itself through src/engine.js.

import * as model from "./design-model.js";
import { loadEngine } from "./engine.js";
import { createSimulation, runAll } from "./simulation.js";

const DRAFT_KEY = "vrb-design";
const MAX_BYTES = 1024 * 1024; // the limit rhobuilder puts on a design
const NODE = { w: 172, h: 58 };
const SVG_NS = "http://www.w3.org/2000/svg";
// rhobuilder ships hand-written contracts for this slug, not the generic ones.
const WORKED_EXAMPLE = "bookable-service";

const $ = (id) => document.getElementById(id);
const state = {
  design: model.emptyDesign(),
  registry: null,
  registryText: "",
  check: null, // the engine
  report: null,
  selected: null,
  tab: "check",
  file: null,
  race: null,
  search: "",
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

function store() {
  try { localStorage.setItem(DRAFT_KEY, snapshot()); } catch { /* the page still works without storage */ }
}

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
  document.addEventListener("click", settle);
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
  renderBoard();
  if (state.tab !== "tests") renderTab();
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
  recheck();
  render();
  toast(`${message} Undo brings back the previous one.`);
}

function recheck() {
  state.report = state.check(snapshot(), state.registryText);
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
async function shareLink() {
  const packed = await pipe(new TextEncoder().encode(snapshot()), new CompressionStream("deflate-raw"));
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
  const query = state.search.trim().toLowerCase();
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

function subtitle(node) {
  if (node.type === "actor") return "person";
  if (node.type === "resource") return "record";
  if (node.type === "shared") return `shared · ${node.item.owner}`;
  if (node.type === "component") return node.item.primitive ?? TAG_WORDS[node.item.tag] ?? node.item.tag;
  return node.item.kind || "part";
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
  const troubled = troubledKeys();
  const width = Math.max(1010, ...nodes.map((node) => at[node.key].x + NODE.w / 2 + 30));
  const height = Math.max(430, ...nodes.map((node) => at[node.key].y + NODE.h / 2 + 30));
  const board = $("board");
  const focused = board.contains(document.activeElement) ? document.activeElement.dataset.key : null;
  board.setAttribute("viewBox", `0 0 ${width} ${height}`);
  board.style.minWidth = `${Math.round(width * 0.72)}px`;

  const arrow = s("marker", { id: "arrow", viewBox: "0 0 10 10", refX: 9, refY: 5, markerWidth: 7, markerHeight: 7, orient: "auto" },
    s("path", { d: "M0 0 10 5 0 10z", class: "arrow" }));
  const wires = state.design.graph.edges.flatMap((edge) => {
    const from = byId.get(edge.from);
    const to = byId.get(edge.to);
    if (!from || !to) return [];
    const [a, b] = [at[from.key], at[to.key]];
    const middle = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 - 7, "text-anchor": "middle", class: "wire-label" };
    // Boxes in one column are joined top to bottom, others side to side.
    if (Math.abs(b.x - a.x) < NODE.w && Math.abs(b.y - a.y) > NODE.h) {
      const down = b.y > a.y ? 1 : -1;
      const label = s("text", { ...middle, y: middle.y + 11 });
      label.textContent = edge.verb;
      return [s("path", {
        d: `M${a.x} ${a.y + (down * NODE.h) / 2} L${b.x} ${b.y - (down * NODE.h) / 2}`, class: "wire", "marker-end": "url(#arrow)",
      }), label];
    }
    const forward = b.x >= a.x;
    const x1 = a.x + (forward ? NODE.w / 2 : -NODE.w / 2);
    const x2 = b.x + (forward ? -NODE.w / 2 : NODE.w / 2);
    const bend = Math.max(40, Math.abs(x2 - x1) / 2) * (forward ? 1 : -1);
    const label = s("text", { ...middle, x: (x1 + x2) / 2 });
    label.textContent = edge.verb;
    return [s("path", {
      d: `M${x1} ${a.y} C${x1 + bend} ${a.y} ${x2 - bend} ${b.y} ${x2} ${b.y}`, class: "wire", "marker-end": "url(#arrow)",
    }), label];
  });
  const boxes = nodes.map((node) => {
    const { x, y } = at[node.key];
    const look = node.type === "component" ? `part-${node.item.tag}` : `part-${node.type}`;
    const name = s("text", { x: x - NODE.w / 2 + 14, y: y - 3, class: "box-name" });
    name.textContent = short(node.id, 19);
    const note = s("text", { x: x - NODE.w / 2 + 14, y: y + 16, class: "box-note" });
    note.textContent = short(subtitle(node), 25);
    const box = s("g", {
      class: `box ${look}${state.selected === node.key ? " selected" : ""}${troubled.has(node.key) ? " trouble" : ""}`,
      tabindex: 0, role: "button", "data-key": node.key,
      "aria-label": `${node.id}, ${subtitle(node)}${troubled.has(node.key) ? ", needs attention" : ""}`,
    },
    s("rect", { x: x - NODE.w / 2, y: y - NODE.h / 2, width: NODE.w, height: NODE.h, rx: 13 }), name, note,
    s("circle", { cx: x + NODE.w / 2, cy: y, r: 7, class: "port" }));
    return box;
  });
  board.replaceChildren(s("defs", {}, arrow), ...wires, ...boxes);
  if (!nodes.length) {
    const hint = s("text", { x: width / 2, y: height / 2, "text-anchor": "middle", class: "board-hint" });
    hint.textContent = "Start by adding a person and a building block.";
    board.append(hint);
  }
  if (focused) board.querySelector(`[data-key="${CSS.escape(focused)}"]`)?.focus();
}

function boardPoint(event) {
  const point = new DOMPoint(event.clientX, event.clientY).matrixTransform($("board").getScreenCTM().inverse());
  return { x: point.x, y: point.y };
}

function select(key) {
  state.selected = key;
  renderBoard();
  renderInspector();
  $("inspector").scrollTop = 0;
}

function setUpBoard() {
  const board = $("board");
  let drag = null;
  board.addEventListener("pointerdown", (event) => {
    const box = event.target.closest("[data-key]");
    if (!box || event.button) return;
    event.preventDefault();
    const key = box.dataset.key;
    const start = boardPoint(event);
    const origin = model.positionsOf(state.design, state.registry)[key];
    drag = { key, start, origin, wire: event.target.classList.contains("port"), before: snapshot(), moved: false };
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
    } else if (event.key === "Delete" || event.key === "Backspace") {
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
  return field("id", "Name", selectedItem(state.design).id, (value) => {
    const wanted = model.slugify(value);
    const before = state.selected;
    edit((design) => { state.selected = model.rename(design, state.selected, value); });
    if (wanted && wanted !== before.slice(before.indexOf(":") + 1) && state.selected === before) toast("Another part already has that name.");
  }, { commit: true });
}

function componentForm(item) {
  const primitive = state.registry.primitives.find((entry) => entry.id === item.primitive);
  const facts = primitive && h("p", { className: "panel-note" },
    `Can do: ${primitive.arms.join(", ")}. From ${primitive.owner}, marked “${primitive.status}” in the rhobuilder registry.`);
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
    ticks("Which existing blocks did you look at first?", state.registry.primitives.map((entry) => [entry.id, entry.id]),
      item.noRegisteredAlternative, (list) => edit((design) => { selectedItem(design).noRegisteredAlternative = list; })),
  ];
}

function resourceForm(item) {
  return [
    h("p", { className: "tag-line" }, "Something the app keeps track of"),
    field("lifecycle", "Its stages, in order", item.lifecycle.join(" "),
      (design, value) => { selectedItem(design).lifecycle = words(value); },
      { hint: "For example: open voting closed" }),
    h("button", { type: "button", className: "button small", onclick: () => { state.race = item.id; openTab("race"); } },
      "What if two people change it at once?"),
  ];
}

function connections(node) {
  const { edges } = state.design.graph;
  const mine = edges.filter((edge) => edge.from === node.id || edge.to === node.id);
  const others = model.nodesOf(state.design, state.registry).filter((other) => other.key !== node.key);
  const target = h("select", { "aria-label": "Connect to" }, others.map((other) => new Option(other.id, other.key)));
  const verb = h("input", { type: "text", "aria-label": "What it does there", placeholder: "books, pays, reads…" });
  return h("div", { className: "connections" }, h("h3", {}, "Connections"),
    mine.map((edge) => h("div", { className: "connection" },
      edge.from === node.id ? h("span", {}, "→ ") : h("span", {}, `${edge.from} `),
      h("input", {
        type: "text", value: edge.verb, "aria-label": `Connection from ${edge.from} to ${edge.to}`,
        onchange: (event) => edit((design) => {
          design.graph.edges.find((other) => other.id === edge.id).verb = event.target.value.trim() || "uses";
        }),
      }),
      h("span", {}, edge.from === node.id ? ` ${edge.to}` : ""),
      h("button", { type: "button", className: "button small ghost", "aria-label": `Remove connection from ${edge.from} to ${edge.to}`,
        onclick: () => edit((design) => model.disconnect(design, edge.id)) }, "×"))),
    others.length > 0 && h("div", { className: "connect-row" }, verb, target,
      h("button", { type: "button", className: "button small", onclick: () => join(state.selected, target.value, verb.value) }, "Connect")));
}

function renderInspector() {
  const node = model.nodesOf(state.design, state.registry).find((entry) => entry.key === state.selected);
  if (!node) return redraw($("inspector"), appForm());
  const editable = node.type !== "shared";
  const body = {
    actor: () => [h("p", { className: "tag-line" }, "Someone who uses the app"),
      node.item.capabilities.length > 0 && h("p", { className: "panel-note" }, `Can: ${node.item.capabilities.join(", ")}`)],
    component: () => componentForm(node.item),
    resource: () => resourceForm(node.item),
    vertex: () => [h("p", { className: "tag-line" }, "Part of the design's graph")],
    shared: () => [h("h2", {}, node.id), h("p", { className: "tag-line" }, `Already on rholo, owned by ${node.item.owner}`)],
  }[node.type]();
  redraw($("inspector"), [
    h("button", { type: "button", className: "text-button", onclick: () => select(null) }, "← About your app"),
    editable && idField(), ...body, connections(node),
    editable && h("button", { type: "button", className: "button small danger", onclick: () => removePart(state.selected) }, "Remove this part"),
  ]);
}

// ── Check, tests, contracts, race ──────────────────────────────────────────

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

function checkTab() {
  if (state.report.error) return [h("p", { className: "notice" }, `rhobuilder cannot read this design: ${state.report.error}`)];
  const problems = checkRows("fail");
  const notes = checkRows("warn");
  const slug = state.design.app.slug;
  return [
    h("h2", { className: state.report.ok ? "good" : "bad" },
      state.report.ok ? "This design passes rhobuilder's check" : `${problems.length} thing${problems.length === 1 ? "" : "s"} left to do`),
    problems.length > 0 && h("ul", { className: "check-list" }, problems),
    notes.length > 0 && h("details", { open: state.report.ok }, h("summary", {}, `Worth knowing (${notes.length})`),
      h("ul", { className: "check-list" }, notes)),
    state.report.ok && h("div", {}, h("h3", {}, "Next: make the project"),
      h("p", { className: "panel-note" }, "Save design.json into a rhobuilder checkout, then run:"),
      h("pre", {}, `rhobuilder design check --path design.json\nrhobuilder new ${slug} --design design.json --template full --apply`)),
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
  const files = state.report.files ?? {};
  const names = Object.keys(files);
  if (state.report.contractsError) {
    return [h("p", { className: "notice" }, `rhobuilder cannot generate contracts for this design: ${state.report.contractsError}`)];
  }
  if (!names.length) return [h("p", { className: "muted" }, "The Rholang appears here once the design passes the check.")];
  if (!files[state.file]) state.file = names.find((name) => name.endsWith(".rho"));
  return [
    h("p", { className: "panel-note" }, state.design.app.slug === WORKED_EXAMPLE
      ? "These are the general patterns. For this example the rhobuilder command uses its own hand-written contracts instead."
      : "Starting code, the same files the rhobuilder command writes. Your new parts still need their own logic. Nothing here has been run or deployed."),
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

function raceTab() {
  const { resources } = state.design;
  if (!resources.length) return [h("p", { className: "muted" }, "Add a record first. Then you can see what happens when two people want it at once.")];
  const name = resources.some((item) => item.id === state.race) ? state.race : resources[0].id;
  const guard = model.raceGuard(state.design, name);
  const show = (fixture, title, className) => h("div", { className: `race ${className}` }, h("h3", {}, title),
    ["A-first", "B-first"].map((schedule) => {
      const sim = runAll(createSimulation(fixture, schedule), fixture);
      return h("div", {}, h("ol", {}, model.raceStory(sim, name).map((line) => h("li", {}, line))),
        h("p", { className: sim.outcome === "safe" ? "good" : "bad" },
          sim.outcome === "safe" ? "One person has it. The other was told no." : "Both people think they have it."));
    }));
  return [
    choice("race", "Record", name, resources.map((item) => [item.id, item.id]), (value) => { state.race = value; renderTab(); }),
    h("div", { className: "race-pair" },
      show(state.fixtures.faulty, "Look first, then take", "faulty"), show(state.fixtures.safe, "One owner decides", "safe")),
    guard
      ? h("p", { className: "good" }, `Your design has a rule for this: ${guard.mechanism}.`)
      : h("button", { type: "button", className: "button primary", onclick: () => edit((design) => model.guardResource(design, name)) },
        "Add the “one owner decides” rule"),
    h("p", { className: "panel-note" },
      "A pretend run, not your app running. The generated contract starts with separate get and set calls, so whoever writes it must turn this rule into one step."),
  ];
}

const TABS = { check: checkTab, tests: testsTab, code: codeTab, race: raceTab };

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
  $("app-title").textContent = state.design.app.name || "Your new app";
  $("undo").disabled = !state.undo.length;
  $("redo").disabled = !state.redo.length;
}

function render() {
  renderTitle();
  renderBoard();
  renderInspector();
  renderTabs();
  renderTab();
}

// ── Start ──────────────────────────────────────────────────────────────────

function setUpButtons(example) {
  $("undo").onclick = () => travel(state.undo, state.redo);
  $("redo").onclick = () => travel(state.redo, state.undo);
  $("new").onclick = () => { replaceDesign(model.emptyDesign(), "Started a new design."); store(); };
  $("example").onclick = () => { replaceDesign(example, "Opened the booking example."); store(); };
  $("open").onclick = () => $("file").click();
  $("file").onchange = () => { openFile($("file").files[0]); $("file").value = ""; };
  $("save").onclick = () => download("design.json", `${JSON.stringify(state.design, null, 2)}\n`);
  $("share").onclick = async () => copy(await shareLink(), "Link copied. It contains the whole design.");
  $("add-actor").onclick = () => add((design) => model.addActor(design));
  $("add-resource").onclick = () => add((design) => model.addResource(design));
  $("add-new").onclick = () => add((design) => model.addNew(design));
  $("block-search").oninput = (event) => { state.search = event.target.value; renderBlocks(); };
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
  const [wasm, registryText, example, faulty, safe] = await Promise.all([
    get("./engine/engine.wasm").then((r) => r.arrayBuffer()),
    get("./data/primitives.json").then((r) => r.text()),
    get("./data/booking.json").then((r) => r.json()),
    get("./data/faulty-booking.json").then((r) => r.json()),
    get("./data/safe-booking.json").then((r) => r.json()),
  ]);
  state.check = await loadEngine(wasm);
  state.registryText = registryText;
  state.registry = JSON.parse(registryText);
  state.fixtures = { faulty, safe };

  try {
    const draft = localStorage.getItem(DRAFT_KEY);
    if (draft) state.design = model.normalize(readDesign(draft));
  } catch { /* no draft, or one that can no longer be read */ }
  setUpButtons(example);
  setUpBoard();
  watchPointer();
  renderBlocks();
  recheck();
  render();

  const openLink = async () => {
    if (!window.location.hash.startsWith("#design=")) return;
    const { hash, pathname, search } = window.location;
    window.history.replaceState(null, "", pathname + search);
    try {
      // The saved draft is left alone until this design is edited.
      replaceDesign(await readLink(hash), "Opened the design in this link.");
    } catch (error) {
      toast(`That link could not be opened. ${error.message}`);
    }
  };
  window.addEventListener("hashchange", openLink);
  await openLink();
}

start().catch((error) => {
  $("tab-panel").replaceChildren(h("p", { className: "notice" }, `The designer could not start: ${error.message}`));
});
