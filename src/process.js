// Runs any design on its graph, one step at a time. No DOM, no network, no clock.
//
// This is a model trace, not Rholo execution evidence. The rules:
//   - Every person who is not waiting for somebody else starts at once.
//   - A box first uses the records it is connected to, then sends to every other
//     box it is connected to, in parallel. If it was refused, it sends only
//     along "if refused" connections (kind "recovery").
//   - A join waits until every connection into it has delivered.
//   - A record with an owner rule is checked and changed in one step. Without
//     the rule that takes two steps, look and then change, and somebody else
//     can come in between.
//   - "Decide" takes one of its connections. This model has no answers to go by,
//     so any of them can happen; the running app (src/app-contract.js) decides.
//   - "First to come" goes on once and stops the others when they arrive.
//   - A "go back" connection does a part again. A "too late" connection can
//     happen instead of whatever a person was asked to do.
//   - Somebody who is refused, with nothing drawn for that, or who reaches "call
//     it off", stops, and what was done for them is undone, last things first.
//   - Authority connections say who may do something. Nothing travels on them.

import { crowdOf, nodesOf, raceGuard } from "./design-model.js";

const MAX_STEPS = 400;
const READING = /^(read|check|look|view|see)s?\b/i;

export const labelOf = (node) => String(node.item?.label || node.id).split("\n")[0];
export const isRecord = (node) => node.type === "resource" || node.item?.kind === "cell";
export const isRefusal = (edge) => edge.kind === "recovery";
export const readsOnly = (edge, from) => edge.access === "read" || from?.item?.kind === "check"
  || (edge.access !== "change" && READING.test(edge.verb ?? ""));
const carries = (edge) => !["authority", "late", "undo"].includes(edge.kind);

// The parts of a design that a run needs, looked up once.
export function mapOf(design, registry) {
  const nodes = new Map(nodesOf(design, registry).map((node) => [node.id, node]));
  const drawn = design.graph.edges.filter((edge) => nodes.has(edge.from) && nodes.has(edge.to));
  const edges = drawn.filter(carries);
  const out = new Map([...nodes.keys()].map((id) => [id, []]));
  const into = new Map([...nodes.keys()].map((id) => [id, []]));
  for (const edge of edges) {
    out.get(edge.from).push(edge);
    into.get(edge.to).push(edge);
  }
  // Everything after a box, not through the boxes in `stop`, and not going back.
  const next = new Map([...nodes.keys()].map((id) => [id, drawn.filter((edge) => edge.from === id && !["authority", "undo", "again"].includes(edge.kind))]));
  const after = (from, stop = []) => {
    const seen = new Set(from);
    for (const at of seen) {
      if (stop.includes(at) && !from.includes(at)) continue;
      for (const edge of next.get(at)) seen.add(edge.to);
    }
    return seen;
  };

  // People who act without waiting for a message from somebody else. If they
  // only wait for each other, the one drawn first begins. The design can say
  // otherwise for a person (`begins`).
  const senders = [...nodes.values()].filter(({ id, type }) => type === "actor" && next.get(id).length).map(({ id }) => id);
  const whole = new Map(senders.map((id) => [id, after([id])]));
  const waits = (id) => [...next.values()].flat().some((edge) => edge.to === id && !whole.get(id).has(edge.from));
  const free = senders.filter((id) => !waits(id));
  const first = free.filter((id, index) => !free.slice(0, index).some((other) => whole.get(id).has(other) && whole.get(other).has(id)));
  const guess = first.length ? first : senders.slice(0, 1);
  const chosen = senders.filter((id) => nodes.get(id).item.begins ?? guess.includes(id));
  const starters = chosen.length ? chosen : guess;

  const actors = [...nodes.values()].filter((node) => node.type === "actor").map(({ id }) => id);
  const reach = new Map(actors.map((id) => [id, after([id], starters)]));
  // Somebody who has already done their part when a message comes only hears it.
  const without = new Map(actors.map((id) => [id, after(starters.filter((other) => other !== id), [id])]));
  const news = new Set(drawn.filter((edge) => nodes.get(edge.to).type === "actor" && (!next.get(edge.to).length
    || (edge.kind !== "again" && (starters.includes(edge.to) || !without.get(edge.to).has(edge.from))))).map((edge) => edge.id));
  const of = (kind) => new Map([...nodes.keys()].map((id) => [id, drawn.filter((edge) => edge.kind === kind && edge.from === id)]));
  const guarded = new Set([...nodes.values()].filter((node) => isRecord(node) && raceGuard(design, node.id)).map((node) => node.id));
  return { nodes, out, into, reach, starters, news, guarded, late: of("late"), undo: of("undo") };
}

export function starters(design, registry) {
  return mapOf(design, registry).starters;
}

// options.double sends two people for every starting box, or with false one.
// Otherwise the design says how many.
export function createRun(design, { registry = null, double = null } = {}) {
  const map = mapOf(design, registry);
  const run = {
    map, step: 0, ready: [], people: {}, records: {}, joins: {}, firsts: {}, undo: {}, groups: 0, trace: [], problems: [], visited: [], last: null,
    done: false, outcome: "ready",
  };
  for (const node of map.nodes.values()) {
    if (!isRecord(node)) continue;
    const places = Number(node.item.capacity);
    run.records[node.id] = { places: Number.isInteger(places) && places > 0 ? places : null, version: 0, holders: [], by: null };
  }
  for (const id of map.starters) {
    const name = labelOf(map.nodes.get(id));
    const crowd = crowdOf(map.nodes.get(id).item, double);
    for (const n of crowd > 1 ? Array.from({ length: crowd }, (_, index) => index + 1) : [0]) {
      const person = n ? `${id}#${n}` : id;
      run.people[person] = { actor: id, name: n ? `${name} ${n}` : name, status: "ready", detail: "" };
      enter(run, id, { person, seen: {}, path: [] });
    }
  }
  if (!run.ready.length) finish(run);
  return run;
}

// ── Moving on ──────────────────────────────────────────────────────────────

// Work waiting to happen: { person, edge, look, seen, path, at, todo }. Tasks
// with the same `either` group exclude each other unless they share an `option`.
function enter(run, id, token) {
  const late = run.map.late.get(id);
  if (late.length) {
    const before = run.ready.length;
    act(run, id, token);
    run.groups += 1;
    for (const task of run.ready.slice(before)) Object.assign(task, { either: run.groups, option: "act" });
    for (const edge of late) run.ready.push({ ...taskFor(token, edge), either: run.groups, option: edge.id });
  } else act(run, id, token);
}

const taskFor = ({ person, seen, path }, edge) => ({ person, seen, path, edge: edge.id, look: false, reads: false, at: null, todo: [] });

function act(run, id, token) {
  const records = run.map.out.get(id).filter((edge) =>
    isRecord(run.map.nodes.get(edge.to)) && !isRefusal(edge) && !token.path.includes(edge.id));
  const { person, seen, path } = token;
  proceed(run, { person, seen, path, at: id, todo: records.map((edge) => edge.id) });
}

function proceed(run, token) {
  const edge = run.map.out.get(token.at).find((item) => item.id === token.todo[0]);
  if (edge) {
    const reads = readsOnly(edge, run.map.nodes.get(edge.from));
    const look = reads || (!run.map.guarded.has(edge.to) && !token.seen[edge.to]);
    run.ready.push({ ...token, edge: edge.id, look, reads });
  } else leave(run, token.at, token, false);
}

function leave(run, id, token, refused) {
  const next = run.map.out.get(id).filter((edge) => !token.path.includes(edge.id) && isRefusal(edge) === refused);
  if (refused && !run.map.out.get(id).some(isRefusal)) return callOff(run, token.person);
  if (!refused) for (const edge of run.map.undo.get(id)) (run.undo[token.person] ??= []).unshift(edge.id);
  if (run.map.nodes.get(id).item?.kind === "decide" && !refused) {
    run.groups += 1;
    for (const edge of next) run.ready.push({ ...taskFor(token, edge), either: run.groups, option: edge.id });
  } else for (const edge of next) run.ready.push(taskFor(token, edge));
}

// Everything this person still had going stops, and what was done is undone.
function callOff(run, person) {
  run.ready = run.ready.filter((item) => item.person !== person);
  const [edge, ...rest] = run.undo[person] ?? [];
  delete run.undo[person];
  if (edge) run.ready.push({ ...taskFor({ person, seen: {}, path: [] }, { id: edge }), undo: rest });
}

const edgeById = ({ map }, { edge: id }) =>
  [map.out, map.late, map.undo].flatMap((table) => [...table.values()]).flat().find((edge) => edge.id === id) ?? null;

function undoStep(run, item, edge, event) {
  const to = run.map.nodes.get(edge.to);
  const person = run.people[item.person];
  const record = run.records[edge.to];
  event.kind = "undo";
  event.text = `Undone for ${person.name}: “${edge.verb || "undo"}”, ${labelOf(to)}.`;
  if (record) {
    event.before = record.places === null ? record.version : record.holders.length;
    if (record.places !== null) record.holders = record.holders.filter((holder) => holder !== item.person);
    record.version += 1;
    record.by = item.person;
    event.after = record.places === null ? record.version : record.holders.length;
  }
  const [next, ...rest] = item.undo;
  if (next) run.ready.push({ ...taskFor(item, { id: next }), undo: rest });
}

function refuse(run, task, event, reason) {
  event.ok = false;
  event.reason = reason;
  Object.assign(run.people[task.person], { status: "refused", detail: reason });
}

function useRecord(run, task, edge, event) {
  const record = run.records[edge.to];
  const name = labelOf(run.map.nodes.get(edge.to));
  const person = run.people[task.person];
  const holds = record.holders.includes(task.person);
  const free = record.places === null || holds || record.holders.length < record.places;
  const seen = { ...task.seen };
  event.before = record.places === null ? record.version : record.holders.length;

  if (task.look) {
    event.kind = "look";
    event.text = record.places === null ? `${person.name} looks at ${name}.`
      : `${person.name} looks at ${name}. It is ${free ? "free" : "taken"}.`;
    Object.assign(person, { status: "looked", detail: record.places === null ? `Has seen ${name}.` : `Saw ${name} ${free ? "free" : "taken"}.` });
    if (!free) refuse(run, task, event, `${name} is taken.`);
    // What was seen can be out of date by the time it is used.
    seen[edge.to] = { version: record.version };
  } else if (!free && run.map.guarded.has(edge.to)) {
    event.kind = "refuse";
    event.text = `${person.name} is told no: ${name} is taken.`;
    refuse(run, task, event, `${name} is taken.`);
  } else {
    const stale = !run.map.guarded.has(edge.to) && seen[edge.to] && seen[edge.to].version !== record.version;
    event.kind = "change";
    if (record.places === null) {
      event.text = `${person.name} changes ${name}.`;
      if (stale && record.by !== task.person) {
        const other = run.people[record.by].name;
        event.problem = `${person.name} changes ${name} from an old copy. The change by ${other} is lost.`;
      }
    } else {
      if (!holds) record.holders.push(task.person);
      event.text = `${person.name} takes ${name}.`;
      if (record.holders.length > record.places) {
        event.problem = `${person.name} takes ${name} too. ${record.holders.length} people were promised ${record.places === 1 ? "one place" : `${record.places} places`}.`;
      }
    }
    record.version += 1;
    record.by = task.person;
    delete seen[edge.to];
    Object.assign(person, { status: "done", detail: record.places === null ? `Changed ${name}.` : `Has ${name}.` });
    if (event.problem) {
      event.text = `Oops! ${event.problem}`;
      run.problems.push({ record: edge.to, text: event.problem });
    }
  }
  event.after = record.places === null ? record.version : record.holders.length;

  const token = { person: task.person, seen, path: [...task.path], at: task.at, todo: task.todo };
  const changes = event.kind === "look" && !task.reads;
  if (!changes) token.path.push(edge.id);
  if (!event.ok) return leave(run, task.at, token, true);
  if (!changes) {
    token.todo = token.todo.slice(1);
    if (event.kind === "change") leave(run, edge.to, token, false);
  }
  return proceed(run, token);
}

// A join takes one delivery per connection. The other deliveries must belong to
// the same person, unless they come from somebody else's part of the process.
function arriveAtJoin(run, id, token, edge) {
  const waiting = (run.joins[id] ??= []);
  waiting.push({ edge: edge.id, ...token });
  const actor = run.people[token.person].actor;
  const needed = run.map.into.get(id).filter((item) => !isRefusal(item));
  const picked = needed.map((item) => waiting.find((other) => other.edge === item.id && other.person === token.person)
    ?? (run.map.reach.get(actor).has(item.from) ? null : waiting.find((other) => other.edge === item.id)));
  if (picked.some((item) => !item)) return false;
  run.joins[id] = waiting.filter((item) => !picked.includes(item));
  enter(run, id, {
    person: token.person,
    seen: Object.assign({}, ...picked.map((item) => item.seen)),
    path: [...new Set(picked.flatMap((item) => item.path))],
  });
  return true;
}

// Goes on with the first delivery, and stops one from each of the others.
function arriveAtFirst(run, id, token, edge) {
  const late = (run.firsts[id] ??= []);
  const reach = run.map.reach.get(run.people[token.person].actor);
  const found = late.findIndex((item) => item.edge === edge.id && (item.person === token.person || !reach.has(edge.from)));
  if (found >= 0) {
    late.splice(found, 1);
    return false;
  }
  for (const item of run.map.into.get(id)) if (item.id !== edge.id && !isRefusal(item)) late.push({ edge: item.id, person: token.person });
  enter(run, id, token);
  return true;
}

function deliver(run, task, edge, event, answer) {
  const from = run.map.nodes.get(edge.from);
  const to = run.map.nodes.get(edge.to);
  const person = run.people[task.person];
  const token = { person: task.person, seen: task.seen, path: edge.kind === "again" ? [] : [...task.path, edge.id] };
  const name = labelOf(to);
  event.kind = "send";
  const word = edge.verb || edge.label || "uses";
  event.text = ["check", "effect"].includes(to.item?.kind) ? `${person.name}: ${name}.`
    : from.type === "actor" ? `${from.id === person.actor ? person.name : labelOf(from)} sends “${word}” to ${name}.` : `“${word}” goes to ${name} for ${person.name}.`;
  if (person.status !== "refused") Object.assign(person, { status: "active", detail: `At ${name}.` });

  if (to.item?.kind === "join") {
    if (!arriveAtJoin(run, to.id, token, edge)) {
      event.kind = "wait";
      event.text = `${person.name}: ${name} waits for the rest.`;
    }
    return;
  }
  if (edge.kind === "late") event.text = `${labelOf(from)} took too long, so “${word}”: ${name}.`;
  if (to.item?.kind === "first") {
    if (!arriveAtFirst(run, to.id, token, edge)) event.text = `${person.name}: too late, ${name} has already gone on.`;
    return;
  }
  if (to.item?.kind === "stop") {
    event.kind = "stop";
    event.text = `${person.name}: ${name}.`;
    Object.assign(person, { status: "stopped", detail: `${name}.` });
    callOff(run, task.person);
    return;
  }
  if (to.type === "actor") {
    const news = run.map.news.has(edge.id);
    event.text = edge.kind === "late" ? event.text
      : `${name} ${news ? "hears" : "is asked"} “${word}”${to.id === person.actor ? "" : ` about ${person.name}`}.`;
    if (!news) enter(run, to.id, token);
    return;
  }
  if (answer) {
    for (const key of ["before", "after", "source"]) if (answer[key] !== undefined) event[key] = answer[key];
    if (!answer.ok) {
      event.kind = "refuse";
      event.text = `${name} says no to ${person.name}: ${answer.reason}`;
      refuse(run, task, event, answer.reason);
      leave(run, to.id, token, true);
      return;
    }
  }
  enter(run, to.id, token);
}

function finish(run) {
  run.done = true;
  const stuck = Object.entries(run.joins).flatMap(([id, list]) => list
    .filter((item) => !["refused", "stopped"].includes(run.people[item.person].status))
    .map((item) => `${labelOf(run.map.nodes.get(id))} never got everything it waits for (${run.people[item.person].name}).`));
  if (run.ready.length) stuck.push(`Stopped after ${MAX_STEPS} steps.`);
  run.stuck = [...new Set(stuck)];
  run.outcome = !Object.keys(run.people).length ? "empty" : run.problems.length ? "problem" : run.stuck.length ? "stuck" : "ok";
}

function copyOf(run) {
  const { map, trace, ...rest } = run;
  return { ...structuredClone(rest), map, trace: [...trace] };
}

// What the waiting task asks of a part, for whoever runs that part's own logic:
// { person, actor, component, action }. Null when the task does not reach a part.
export function callOf(run, index = 0) {
  const task = run.ready[index];
  const edge = task && !task.at && edgeById(run, task);
  if (!edge || task.undo || run.map.nodes.get(edge.to).type !== "component") return null;
  // Somebody who was passed the work asks as themselves, not as whoever started it.
  const from = run.map.nodes.get(edge.from);
  const { actor } = run.people[task.person];
  const asks = from.type === "actor" && from.id !== actor ? { person: from.id, actor: from.id } : { person: task.person, actor };
  return { ...asks, component: edge.to, action: edge.verb };
}

// One step. Returns a new run; the old one is unchanged. `answer` is what the
// part's own logic replied to callOf(run, index): { ok, reason, before, after,
// source }. Without it the part is taken to say yes.
export function step(run, index = 0, answer = null) {
  if (run.done || !run.ready[index]) return run;
  const next = copyOf(run);
  const [task] = next.ready.splice(index, 1);
  if (task.either) {
    next.ready = next.ready.filter((item) => item.either !== task.either || item.option === task.option);
    for (const item of next.ready) if (item.either === task.either) delete item.either;
  }
  const edge = edgeById(next, task);
  next.step += 1;
  const event = {
    n: next.step, person: task.person, actor: next.people[task.person].actor, edge: edge.id, from: edge.from, to: edge.to, ok: true,
  };
  if (task.undo) undoStep(next, task, edge, event);
  else if (task.at) useRecord(next, task, edge, event);
  else deliver(next, task, edge, event, answer);
  next.trace.push(event);
  next.visited = [...new Set([...next.visited, edge.id])];
  next.last = event;
  next.outcome = "running";
  if (!next.ready.length || next.step >= MAX_STEPS) finish(next);
  return next;
}

// ── Which step comes next ──────────────────────────────────────────────────

export const ORDERS = {
  together: "Everyone at once",
  reversed: "Everyone at once, last one first",
  solo: "One after another",
};

export function pick(run, order) {
  const index = pickAny(run, order);
  const { either } = run.ready[index] ?? {};
  if (!either) return index;
  // Of several ways to go, take the one used least, and being late last.
  const cost = (item) => (run.map.late.get(edgeById(run, item).from).some((edge) => edge.id === item.edge) ? 1000 : 0)
    + run.trace.filter((event) => event.edge === item.edge && event.person === item.person).length;
  return run.ready.reduce((best, item, at) => (item.either === either && cost(item) < cost(run.ready[best]) ? at : best), index);
}

function pickAny(run, order) {
  const people = Object.keys(run.people);
  if (order === "solo") {
    const first = Math.min(...run.ready.map((task) => people.indexOf(task.person)));
    return run.ready.findIndex((task) => people.indexOf(task.person) === first);
  }
  if (order === "reversed") {
    // Whoever has moved least goes next, and the last person wins a tie.
    const moves = (person) => run.trace.filter((event) => event.person === person).length;
    const rank = (task) => moves(task.person) * people.length - people.indexOf(task.person);
    return run.ready.reduce((best, task, index) => (rank(task) < rank(run.ready[best]) ? index : best), 0);
  }
  return 0;
}

export function runAll(run, order = "together") {
  let next = run;
  while (!next.done) next = step(next, pick(next, order));
  return next;
}

// What could happen next, in words, one entry per waiting task.
export function choices(run) {
  return run.ready.map((task) => {
    const edge = edgeById(run, task);
    const to = labelOf(run.map.nodes.get(edge.to));
    const what = task.undo ? `undo: ${edge.verb || to}` : task.at ? (task.look ? `look at ${to}` : `change ${to}`) : `“${edge.verb || edge.label || "uses"}” to ${to}`;
    return { edge: edge.id, person: task.person, text: `${run.people[task.person].name}: ${what}` };
  });
}

// Try the orders in which things can happen, up to a limit, and return the
// first one that goes wrong as a list of picks to replay.
export function tryEveryOrder(start, limit = 4000) {
  const seen = new Set();
  const stack = [{ run: { ...start, trace: [] }, picks: [] }];
  let stuck = null;
  while (stack.length) {
    if (seen.size >= limit) return { picks: stuck, tried: seen.size, complete: false };
    const { run, picks } = stack.pop();
    if (run.done) {
      if (run.outcome === "problem") return { picks, tried: seen.size, complete: false };
      if (run.outcome === "stuck") stuck ??= picks;
      continue;
    }
    const key = JSON.stringify([run.records, run.joins, run.firsts, run.undo, run.ready.map((item) => JSON.stringify({ ...item, either: Boolean(item.either) })).sort()]);
    if (seen.has(key)) continue;
    seen.add(key);
    run.ready.forEach((_, index) => {
      const next = step(run, index);
      if (next.problems.length) {
        next.done = true;
        next.outcome = "problem";
      }
      stack.push({ run: next, picks: [...picks, index] });
    });
  }
  return { picks: stuck, tried: seen.size, complete: true };
}

// Plain words for where a run is. `search` is a finished tryEveryOrder, if any.
export function story(run, search = null) {
  if (run.outcome === "empty") return "Nobody does anything yet. Connect a person to a part, then press Play.";
  if (!run.last) return "";
  if (!run.done) return run.last.text;
  if (run.outcome === "problem") return run.last.problem ? run.last.text : `Oops! ${run.problems[0].text}`;
  if (run.outcome === "stuck") return run.stuck[0];
  const refused = Object.values(run.people).filter((person) => person.status === "refused").map((person) => person.name);
  const off = Object.values(run.people).filter((person) => person.status === "stopped").map((person) => person.name);
  if (off.length && !refused.length) return `It was called off for ${off.join(" and ")}, and what was done is undone.`;
  const told = refused.length ? ` ${refused.join(" and ")} ${refused.length > 1 ? "were" : "was"} told no, so nobody got a broken promise.` : "";
  if (search?.picks) return `It worked this time.${told} In another order it goes wrong.`;
  return `It works!${told}`;
}
