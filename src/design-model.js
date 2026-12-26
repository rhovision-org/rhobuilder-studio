// Editing operations on a rhobuilder.design/v1 document. No DOM, no network.
//
// The document IS the state: what is drawn, saved and checked is the same JSON
// the rhobuilder command reads. Positions live in `studio.layout`, which
// rhobuilder ignores. Fields this editor does not know are kept as they are.

export const SCHEMA = "rhobuilder.design/v1";

export const KIND_LABELS = {
  accounts: "Accounts",
  payments: "Payments",
  escrow: "Holding money safely",
  "insurance-claim": "Insurance claims",
  "knowledge-claim": "Knowledge claims",
  provenance: "Who made what",
  identity: "Identity",
  booking: "Booking",
  publication: "Publishing",
  bridge: "Other chains",
  custom: "Something else",
};

const LISTS = ["actors", "resources", "components", "conservation", "concurrency", "remedies", "acceptance"];

export function emptyDesign() {
  return normalize({
    schema: SCHEMA,
    app: { name: "", slug: "", summary: "", networks: ["devnet"] },
    uniqueValue: "",
  });
}

// Fill in the optional parts so the editor can rely on them.
export function normalize(input) {
  const design = structuredClone(input);
  design.app = { name: "", slug: "", summary: "", ...design.app };
  design.app.networks ??= [];
  design.uniqueValue ??= "";
  for (const key of LISTS) design[key] ??= [];
  design.graph ??= {};
  design.graph.vertices ??= [];
  design.graph.edges ??= [];
  for (const actor of design.actors) actor.capabilities ??= [];
  for (const resource of design.resources) resource.lifecycle ??= [];
  for (const component of design.components) {
    component.arms ??= [];
    component.noRegisteredAlternative ??= [];
  }
  for (const item of design.acceptance) {
    item.components ??= [];
    item.arms ??= [];
  }
  const layout = {};
  for (const [key, at] of Object.entries(design.studio?.layout ?? {})) {
    if (Number.isFinite(at?.x) && Number.isFinite(at?.y)) layout[key] = { x: at.x, y: at.y };
  }
  // A box drawn elsewhere may carry its place on the graph vertex itself.
  for (const vertex of design.graph.vertices) {
    const type = Object.keys(PARTS).find((name) => design[PARTS[name]].some((item) => item.id === vertex.id)) ?? "vertex";
    if (Number.isFinite(vertex.x) && Number.isFinite(vertex.y)) layout[keyOf(type, vertex.id)] ??= { x: vertex.x, y: vertex.y };
  }
  design.studio = { ...design.studio, layout };
  return design;
}

export function slugify(text) {
  return String(text ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

// ── What is on the drawing ─────────────────────────────────────────────────

const PARTS = { actor: "actors", resource: "resources", component: "components" };

export const keyOf = (type, id) => `${type}:${id}`;

export function find(design, key) {
  const at = String(key).indexOf(":");
  const type = String(key).slice(0, at);
  const id = String(key).slice(at + 1);
  if (type === "vertex") return design.graph.vertices.find((item) => item.id === id) ?? null;
  return PARTS[type] ? design[PARTS[type]].find((item) => item.id === id) ?? null : null;
}

// Every box, in drawing order. An id names one box: a graph vertex for a part
// already drawn adds nothing, and an edge to a shared rholo vertex draws it.
export function nodesOf(design, registry) {
  const nodes = new Map();
  const add = (type, id, item) => {
    if (id && !nodes.has(id)) nodes.set(id, { key: keyOf(type, id), type, id, item });
  };
  for (const item of design.actors) add("actor", item.id, item);
  for (const item of design.components) add("component", item.id, item);
  for (const item of design.resources) add("resource", item.id, item);
  for (const item of design.graph.vertices) add("vertex", item.id, item);
  const shared = new Map((registry?.vertices ?? []).map((vertex) => [vertex.id, vertex]));
  for (const edge of design.graph.edges) {
    for (const id of [edge.from, edge.to]) if (shared.has(id)) add("shared", id, shared.get(id));
  }
  return [...nodes.values()];
}

const COLUMN = { actor: 110, component: 370, resource: 640, vertex: 640, shared: 900 };
const ROW = 104;

// Saved positions win; anything without one goes to the next free row of its column.
export function positionsOf(design, registry) {
  const nodes = nodesOf(design, registry);
  const positions = {};
  const taken = [];
  for (const node of nodes) {
    const saved = design.studio.layout[node.key];
    if (saved) taken.push((positions[node.key] = saved));
  }
  for (const node of nodes) {
    if (positions[node.key]) continue;
    const at = { x: COLUMN[node.type], y: 70 };
    while (taken.some((other) => Math.abs(other.x - at.x) < 190 && Math.abs(other.y - at.y) < 70)) at.y += ROW;
    taken.push((positions[node.key] = at));
  }
  return positions;
}

function freeId(design, wanted) {
  const used = new Set(nodesOf(design).map((node) => node.id));
  const base = slugify(wanted) || "part";
  let id = base;
  for (let n = 2; used.has(id); n += 1) id = `${base}-${n}`;
  return id;
}

// ── Adding ─────────────────────────────────────────────────────────────────
// Each operation changes the given design and returns the key of the new box.

export function addActor(design, name = "person") {
  const id = freeId(design, name);
  design.actors.push({ id, capabilities: [] });
  return keyOf("actor", id);
}

// How many people play this part in a run. “Two of each person” can ask for more,
// or with false for just one.
export const MAX_CROWD = 5;
export function crowdOf(actor, double = null) {
  const people = Number.isInteger(actor.people) ? Math.min(Math.max(actor.people, 1), MAX_CROWD) : 1;
  return double === false ? 1 : Math.max(people, double ? 2 : 1);
}

export function addResource(design, name = "record") {
  const id = freeId(design, name);
  const stateCell = `${id.replace(/-([a-z0-9])/g, (_, letter) => letter.toUpperCase())}State`;
  design.resources.push({ id, owner: "app", stateCell, lifecycle: ["open", "closed"] });
  return keyOf("resource", id);
}

export function addReuse(design, primitive) {
  const id = freeId(design, primitive.id.split(".").pop());
  design.components.push({
    id, tag: "reuse", primitive: primitive.id, adapter: `${id}-adapter.rho`, arms: [], noRegisteredAlternative: [],
  });
  return keyOf("component", id);
}

// A step of the process. rhobuilder keeps it as a graph vertex.
export const STEP_KINDS = {
  effect: "Does something",
  check: "Looks at a record",
  process: "Passes it on",
  join: "Waits for everything coming in",
  decide: "Decides which way to go",
  first: "Goes on with whichever comes first",
  stop: "Calls it off and undoes what was done",
};

export function addStep(design, kind = "effect") {
  const label = { join: "wait for all", decide: "decide", first: "first to come", stop: "call it off" }[kind] ?? "step";
  const id = freeId(design, label);
  design.graph.vertices.push({ id, owner: "app", kind });
  return keyOf("vertex", id);
}

export function addNew(design, name = "new-part") {
  const id = freeId(design, name);
  design.components.push({
    id, tag: "new", kind: "custom", whyUnique: "", noRegisteredAlternative: [], arms: [], leanStatus: "owed",
  });
  return keyOf("component", id);
}

export function addAcceptance(design) {
  const used = new Set(design.acceptance.map((item) => item.id));
  let n = design.acceptance.length + 1;
  while (used.has(`test-${n}`)) n += 1;
  design.acceptance.push({ id: `test-${n}`, given: "", when: "", then: "", components: [], arms: [] });
}

// The gate refused a `new` part because rholo already has one: use that one.
export function reuseInstead(design, componentId, primitiveId) {
  const component = design.components.find((item) => item.id === componentId);
  const dropped = component.arms;
  for (const key of ["kind", "whyUnique", "leanStatus", "lean", "leanPredicates", "leanModule", "armSpecs", "invariants", "override"]) {
    delete component[key];
  }
  Object.assign(component, {
    tag: "reuse", primitive: primitiveId, adapter: `${componentId}-adapter.rho`, arms: [], noRegisteredAlternative: [],
  });
  for (const item of design.acceptance) {
    const kept = item.arms.filter((arm) => !dropped.some((name) => arm === `${componentId}.${name}`));
    if (kept.length !== item.arms.length && !item.components.includes(componentId)) item.components.push(componentId);
    item.arms = kept;
  }
}

// ── Connecting ─────────────────────────────────────────────────────────────

function declareVertex(design, node) {
  if (node.type === "shared" || design.graph.vertices.some((vertex) => vertex.id === node.id)) return;
  const kind = { actor: "actor", component: "adapter", resource: "cell" }[node.type];
  design.graph.vertices.push({ id: node.id, owner: "app", kind });
}

export function connect(design, from, to, verb) {
  // The only thing a box can do to itself is undo what it did.
  const self = from.id === to.id;
  if (self && from.type !== "component") return null;
  const word = String(verb ?? "").trim() || "uses";
  if (design.graph.edges.some((edge) => edge.from === from.id && edge.to === to.id && edge.verb === word)) return null;
  declareVertex(design, from);
  declareVertex(design, to);
  const base = slugify(`${from.id} ${word} ${to.id}`);
  let id = base;
  for (let n = 2; design.graph.edges.some((edge) => edge.id === id); n += 1) id = `${base}-${n}`;
  // Joining a box back to one that leads to it means doing that part again.
  const again = !self && to.type !== "actor" && leadsTo(design, to.id, from.id);
  design.graph.edges.push({ id, from: from.id, to: to.id, verb: word, kind: self ? "undo" : again ? "again" : "call" });
  if (from.type === "actor" && !from.item.capabilities.includes(word)) from.item.capabilities.push(word);
  return id;
}

// Connections that are not simply followed when a box is finished.
export const SPECIAL = ["recovery", "authority", "again", "late", "undo"];

function leadsTo(design, from, to) {
  const seen = new Set([from]);
  for (const at of seen) {
    for (const edge of design.graph.edges) if (edge.from === at && !SPECIAL.includes(edge.kind)) seen.add(edge.to);
  }
  return seen.has(to);
}

// What travels on a connection: "send", or "read"/"change" into a record,
// "recovery" only after a refusal, "authority" for a permission, "again" back
// to an earlier box, "late" when a person takes too long, and "undo" when the
// whole thing is called off.
export function modeOf(edge, reads, intoRecord) {
  if (SPECIAL.includes(edge.kind)) return edge.kind;
  return intoRecord ? (reads ? "read" : "change") : "send";
}

export function setMode(design, edgeId, mode) {
  const edge = design.graph.edges.find((item) => item.id === edgeId);
  if (SPECIAL.includes(mode)) edge.kind = mode;
  else if (SPECIAL.includes(edge.kind)) edge.kind = "call";
  if (mode === "late") edge.wait ??= 10;
  else delete edge.wait;
  if (mode === "read" || mode === "change") edge.access = mode;
  else delete edge.access;
}

export function disconnect(design, edgeId) {
  design.graph.edges = design.graph.edges.filter((edge) => edge.id !== edgeId);
}

// ── Renaming and removing, with everything that points at the part ─────────

// The name as people read it, kept next to the id when the two differ.
function setLabel(design, item, wanted) {
  const text = String(wanted).trim();
  for (const target of [item, ...design.graph.vertices.filter((vertex) => vertex.id === item.id)]) {
    if (text && text !== item.id) target.label = text;
    else delete target.label;
  }
}

export function rename(design, key, wanted) {
  const item = find(design, key);
  const id = slugify(wanted);
  if (!item || !id) return key;
  if (id === item.id) {
    setLabel(design, item, wanted);
    return key;
  }
  if (nodesOf(design).some((node) => node.id === id)) return key;
  const old = item.id;
  item.id = id;
  setLabel(design, item, wanted);
  for (const vertex of design.graph.vertices) if (vertex.id === old) vertex.id = id;
  for (const edge of design.graph.edges) {
    if (edge.from === old) edge.from = id;
    if (edge.to === old) edge.to = id;
  }
  const type = key.slice(0, key.indexOf(":"));
  if (type === "component") {
    for (const test of design.acceptance) {
      test.components = test.components.map((name) => (name === old ? id : name));
      test.arms = test.arms.map((arm) => (arm.startsWith(`${old}.`) ? `${id}${arm.slice(old.length)}` : arm));
    }
  }
  if (type === "actor") {
    for (const logic of Object.values(design.studio.logic ?? {})) if (logic?.setUpBy === old) logic.setUpBy = id;
  }
  const next = keyOf(type, id);
  if (design.studio.layout[key]) {
    design.studio.layout[next] = design.studio.layout[key];
    delete design.studio.layout[key];
  }
  // Another file can keep a part's own logic here; it moves with the part.
  if (type === "component" && design.studio.logic?.[old]) {
    design.studio.logic[id] = design.studio.logic[old];
    delete design.studio.logic[old];
  }
  return next;
}

export function remove(design, key) {
  const item = find(design, key);
  if (!item) return;
  const type = key.slice(0, key.indexOf(":"));
  const list = type === "vertex" ? null : PARTS[type];
  if (list) design[list] = design[list].filter((other) => other !== item);
  design.graph.vertices = design.graph.vertices.filter((vertex) => vertex.id !== item.id);
  design.graph.edges = design.graph.edges.filter((edge) => edge.from !== item.id && edge.to !== item.id);
  if (type === "component") {
    for (const test of design.acceptance) {
      test.components = test.components.filter((name) => name !== item.id);
      test.arms = test.arms.filter((arm) => !arm.startsWith(`${item.id}.`) && !item.arms.includes(arm));
    }
  }
  delete design.studio.layout[key];
  if (type === "component" && design.studio.logic) delete design.studio.logic[item.id];
}

// Set a new part's actions, keeping the tests that name them valid.
export function setArms(design, component, arms) {
  const next = [...new Set(arms.map((arm) => arm.trim()).filter(Boolean))];
  const gone = component.arms.filter((arm) => !next.includes(arm));
  component.arms = next;
  if (component.armSpecs) component.armSpecs = component.armSpecs.filter((spec) => next.includes(spec.id));
  for (const test of design.acceptance) {
    test.arms = test.arms.filter((arm) => !gone.some((name) => arm === `${component.id}.${name}` || arm === name));
  }
}

// ── Two people at once ─────────────────────────────────────────────────────

export function raceGuard(design, resourceId) {
  const word = resourceId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const names = (text) => new RegExp(`(^|[^a-z0-9-])${word}([^a-z0-9-]|$)`, "i").test(text ?? "");
  return design.concurrency.find((item) => item.mechanism?.trim() && (names(item.risk) || names(item.mechanism))) ?? null;
}

export function guardResource(design, resourceId) {
  if (raceGuard(design, resourceId)) return;
  design.concurrency.push({
    risk: `two people change ${resourceId} at the same time`,
    mechanism: `one owner checks and changes ${resourceId} in a single step; the second request is refused`,
  });
}

export function unguardResource(design, resourceId) {
  for (let guard = raceGuard(design, resourceId); guard; guard = raceGuard(design, resourceId)) {
    design.concurrency.splice(design.concurrency.indexOf(guard), 1);
  }
}

// ── The check, in plain words ──────────────────────────────────────────────

const PLAIN = [
  [/^name is required$/, "Give your app a name.", { field: "name" }],
  [/^slug must be kebab-case$/, "The short name may use only small letters, numbers and single dashes.", { field: "slug" }],
  [/^summary is required$/, "Say in a sentence what the app does.", { field: "summary" }],
  [/^at least one target network is required$/, "Choose at least one network.", { field: "networks" }],
  [/^state the unique value/, "Say what is new about this app.", { field: "uniqueValue" }],
  [/^at least one component is required$/, "Add at least one building block.", { palette: true }],
  [/^at least one given\/when\/then is required$/, "Add a test: how will you know the app works?", { tab: "tests" }],
  [/^(\S+) is incomplete$/, "Finish the test “$1”.", { tab: "tests" }],
  [/^(\S+) is new but has no whyUnique$/, "Say why “$1” has to be new.", { component: 1 }],
  [/^(\S+) is new but checked no alternatives$/, "Tick the existing blocks you looked at before making “$1”.", { component: 1 }],
  [/^(\S+) is new but declares no arms$/, "List what “$1” can do.", { component: 1 }],
  [/^(\S+) duplicates a registered commodity primitive$/, "“$1” already exists on rholo. Use the existing one.", { component: 1 }],
  [/^(\S+) is extend but has no whyExtend$/, "Say why “$1” needs an adapter.", { component: 1 }],
  [/^(\S+) new arm (\S+) is not covered by an acceptance criterion$/, "No test covers “$2” in “$1”.", { tab: "tests" }],
  [/^(\S+) maps to no component or arm/, "The test “$1” does not say which part it tests.", { tab: "tests" }],
  [/^(\S+) has kind "custom"; /, "“$1” is a new kind of part, so rhobuilder cannot tell whether one like it already exists.", { component: 1 }],
  [/^(\S+) is non-owed but declares no leanPredicates/, "“$1” says it is proved, but not which facts the proof is about.", { component: 1 }],
  [/^no value-conservation assertions/, "If money moves in this app, say where it goes.", { tab: "tests" }],
  [/^no actors declared$/, "Nobody uses this app yet. Add a person.", { palette: true }],
  [/^(\S+) has no verified root on (\S+);/, "$1 is not on $2 yet, so the app cannot go there.", { field: "networks" }],
  [/^(\S+) is unverified on (\S+);/, "$1 has not been confirmed on $2 yet.", { field: "networks" }],
];

export function explain(check) {
  for (const [pattern, text, target] of PLAIN) {
    const match = pattern.exec(check.detail);
    if (!match) continue;
    return {
      text: text.replace(/\$(\d)/g, (_, n) => match[n]),
      target: target.component ? { key: keyOf("component", match[target.component]) } : target,
    };
  }
  return { text: check.detail, target: null };
}
