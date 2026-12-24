// The whole drawing as one Rholang app: a one-way translation from the design.
// No DOM, no network. The page runs the result on rholo's interpreter.
//
// How a drawing becomes a contract:
//   - Each box is a contract on a private name. A connection is a message to the
//     next box, so boxes side by side really run side by side. No server or
//     person in the middle moves things along.
//   - Every time somebody starts the process a new case begins, with its own
//     private cell. The cell holds the answers, who does what, and what is open.
//   - A person is a stop. Their work waits in the case until the right person
//     acts, or until somebody points out that it is too late.
//   - Records are kept by the app, which always checks and takes in one step.
//   - New parts with finished logic are the same contracts as on their own.

import { TESTS, logicOf, partLines, problemsOf, sayValue } from "./logic.js";
import { isRecord, isRefusal, labelOf, mapOf, readsOnly } from "./process.js";

const PATTERN = { number: "Int", yesno: "Bool", text: "String", person: "String" };
const EMPTY = { number: "0", yesno: "false", text: '""', person: '""' };
export const WAIT = 10;

// What the drawing asks, in one place for the check, the contract and the page.
function planOf(design, registry) {
  const map = mapOf(design, registry);
  const real = new Set(design.components.filter(({ id, tag }) => tag === "new" && logicOf(design, id) && !problemsOf(design, id).length).map(({ id }) => id));
  const roles = [...map.nodes.values()].filter(({ type }) => type === "actor").map(({ id }) => id);
  const starts = map.starters;

  // What a part asks when it is reached along this connection.
  const partAsks = (edge) => (real.has(edge.to) && logicOf(design, edge.to).actions.get(edge.verb)?.asks) || [];
  // A question for a person that is named after somebody on the drawing answers itself.
  const known = (ask) => ask.type === "person" && roles.includes(ask.name);

  // What a person is asked before they can go on.
  const questions = (role) => {
    const asks = map.out.get(role).flatMap((edge) => [...ownAsks(edge), ...partAsks(edge)]);
    return asks.filter((ask, index) => !known(ask) && asks.findIndex(({ name }) => name === ask.name) === index);
  };
  // People who begin together, because what they do meets in one place.
  const meets = [...map.nodes.values()].filter(({ item }) => ["join", "first"].includes(item?.kind)).map(({ id }) => id);
  const together = (role) => starts.filter((other) => other === role
    || meets.some((id) => map.reach.get(role).has(id) && map.reach.get(other).has(id)));
  return { map, real, roles, starts, partAsks, known, questions, together };
}

const ownAsks = (edge) => (Array.isArray(edge.asks) ? edge.asks : []).filter((ask) => ask && typeof ask.name === "string");
const conditionOf = (edge) => (edge.when && typeof edge.when === "object" ? edge.when : null);

export const peopleIn = (design, registry) => {
  const { map, roles, starts, questions } = planOf(design, registry);
  const active = roles.filter((id) => map.out.get(id).length || map.late.get(id).length);
  return { roles, starts, active, questions: Object.fromEntries(roles.map((id) => [id, questions(id)])) };
};

// Every question asked before a decision could need its answer, by name.
export function answersIn(design, registry) {
  const { roles, questions } = planOf(design, registry);
  return new Map(roles.flatMap(questions).map((ask) => [ask.name, ask.type]));
}

export function sayCondition(edge) {
  const when = conditionOf(edge);
  if (!when) return "otherwise";
  const verbs = Object.assign({}, ...Object.values(TESTS));
  return `${when.ask || "…"} ${verbs[when.is] ?? "…"} ${sayValue({ from: "fixed", value: when.value })}`;
}

// ── What is still missing, in plain words ──────────────────────────────────

export function problemsOfApp(design, registry) {
  const { map, real, roles, starts, partAsks, known, questions } = planOf(design, registry);
  const found = [];
  const say = (id, text) => found.push({ text, key: map.nodes.get(id)?.key ?? null });
  const name = (id) => `“${labelOf(map.nodes.get(id))}”`;
  if (!starts.length) say(null, "Nobody does anything yet. Add a person and connect them to a step.");

  const types = new Map();
  for (const role of roles) {
    const asked = [...questions(role), ...map.out.get(role).flatMap((edge) => [...ownAsks(edge), ...partAsks(edge)].filter((ask) => !known(ask)))];
    if (questions(role).length > 8) say(role, `${name(role)} is asked too much at once. Ask at most eight things.`);
    for (const ask of asked) {
      if (!ask.name.trim() || ask.name.includes('"')) say(role, `Give every question for ${name(role)} a name without a double quote.`);
      else if (!Object.hasOwn(PATTERN, ask.type)) say(role, `Say what kind of answer “${ask.name}” is.`);
      else if ((types.get(ask.name) ?? ask.type) !== ask.type) say(role, `“${ask.name}” is asked twice, with two kinds of answers.`);
      types.set(ask.name, ask.type);
    }
  }

  for (const node of map.nodes.values()) {
    const { id } = node;
    const out = map.out.get(id);
    const plain = out.filter((edge) => !isRefusal(edge));
    if (node.item?.kind === "decide") {
      const open = plain.filter((edge) => !conditionOf(edge));
      if (plain.length < 2) say(id, `${name(id)} needs at least two ways to go.`);
      else if (open.length !== 1) say(id, `${name(id)} needs exactly one connection for “otherwise”. The others need a condition.`);
      if (plain.some((edge) => isRecord(map.nodes.get(edge.to)))) say(id, `${name(id)} cannot use a record itself. Put a step in between.`);
      for (const edge of plain.filter(conditionOf)) {
        const { ask, is, value } = conditionOf(edge);
        const type = types.get(ask) === "person" ? "text" : types.get(ask);
        const fits = { number: Number.isSafeInteger(value) && value >= 0, text: typeof value === "string" && !value.includes('"'), yesno: typeof value === "boolean" }[type];
        if (!type) say(id, `${name(id)} looks at “${ask ?? ""}”, which nobody is asked.`);
        else if (!Object.hasOwn(TESTS[type], is) || !fits) say(id, `A condition of ${name(id)} is not finished.`);
      }
    }
    for (const edge of [...out, ...map.undo.get(id)]) {
      if (!real.has(edge.to)) continue;
      const action = logicOf(design, edge.to).actions.get(edge.verb);
      if (!action) say(edge.to, `${name(edge.to)} cannot “${edge.verb}”.`);
      for (const ask of action?.asks ?? []) {
        if (known(ask)) continue;
        if (!types.has(ask.name)) say(edge.to, `${name(edge.to)} needs “${ask.name}”, which nobody is asked.`);
        else if (PATTERN[types.get(ask.name)] !== PATTERN[ask.type]) say(edge.to, `${name(edge.to)} needs a different kind of answer for “${ask.name}”.`);
      }
    }
    if (node.type !== "actor" && isRecord(node) && out.some((edge) => isRecord(map.nodes.get(edge.to)))) say(id, `${name(id)} cannot use another record. Put a step in between.`);
    for (const edge of map.late.get(id)) {
      if (node.type !== "actor") say(id, `Only a person can be too late, so check ${name(id)}.`);
      else if (!Number.isSafeInteger(edge.wait) || edge.wait < 1) say(id, `Say how many blocks ${name(id)} gets.`);
      if (isRecord(map.nodes.get(edge.to))) say(id, `Being too late cannot go to a record. Put a step in between.`);
    }
  }

  const owners = new Set([...real].map((id) => logicOf(design, id).setUpBy));
  if (owners.size > 1) say([...real][1], "One person sets up the whole app, so its parts cannot be set up by different people.");

  // A circle without a person in it would go round by itself without end.
  const asks = (id) => map.nodes.get(id).type === "actor";
  const state = new Map();
  const circle = (id) => {
    if (state.get(id) === "open") return id;
    if (state.has(id) || asks(id)) return null;
    state.set(id, "open");
    const hit = map.out.get(id).map((edge) => circle(edge.to)).find(Boolean) ?? null;
    state.set(id, "closed");
    return hit;
  };
  const stuck = [...map.nodes.keys()].map(circle).find(Boolean);
  if (stuck) say(stuck, `${name(stuck)} is in a circle that asks nobody anything, so it would never stop. Put a person in the circle.`);
  return found.filter(({ text }, index) => found.findIndex((other) => other.text === text) === index);
}

// What the running app takes for granted.
export function notesOfApp(design, registry) {
  const { map, real } = planOf(design, registry);
  const yes = [...map.nodes.values()].filter(({ id, type }) => (type === "component" || type === "shared") && !real.has(id));
  return yes.length ? [`Says yes to everything here, because the app has no contract for it yet: ${yes.map(labelOf).join(", ")}.`] : [];
}

// ── Rholang ────────────────────────────────────────────────────────────────

export const quote = (text) => {
  if (text.includes('"')) throw new Error("a text with a double quote cannot be written in Rholang");
  return `"${text}"`;
};
const literal = (value) => (typeof value === "string" ? quote(value) : String(value));
const word = (text) => text.replace(/[^A-Za-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
const comment = (text) => String(text).replace(/\s+/g, " ").trim();
const indent = (lines, by = 1) => lines.map((line) => "  ".repeat(by) + line);
const par = (...blocks) => blocks.filter((block) => block.length)
  .flatMap((block, index, all) => (index < all.length - 1 ? [...block.slice(0, -1), `${block.at(-1)} |`] : block));

export function rholangOfApp(design, registry) {
  const problems = problemsOfApp(design, registry);
  if (problems.length) throw new Error(problems[0].text);
  const { map, real, roles, starts, partAsks, known, questions, together } = planOf(design, registry);
  const nodes = [...map.nodes.values()];
  const names = new Map(nodes.map((node, index) => [node.id, `${isRecord(node) ? "rec" : real.has(node.id) ? "Part" : "box"}${index + 1}_${word(node.id)}`]));
  const boxOf = (id) => (real.has(id) ? `at_${names.get(id)}` : names.get(id));
  const records = nodes.filter(isRecord);
  const boxes = nodes.filter((node) => !isRecord(node));
  const waits = [...map.late.values()].some((edges) => edges.length);
  const places = (id) => map.nodes.get(id).item.capacity;
  const limited = (id) => Number.isInteger(Number(places(id))) && Number(places(id)) > 0;
  const now = (lines) => (waits
    ? ["new blockCh in {", "  blockData!(*blockCh) |", "  for (@now, @_, @_ <- blockCh) {", ...indent(lines, 2), "  }", "}"]
    : ["match 0 { now => {", ...indent(lines), "}}"]);

  // `c` is the case as it was when this box was reached.
  // What follows a log entry waits for it, so the log is in the order of the process.
  const log = (edge, ok = "true", why = '""', next = []) => {
    const put = `@case!(c.set("log", c.get("log") ++ [[${quote(edge.id)}, ${ok}, ${why}]]))`;
    return next.length ? ["for (@c <- @case) {", ...indent(par([put], next)), "}"] : [`for (@c <- @case) { ${put} }`];
  };
  const follow = (edge) => {
    const to = map.nodes.get(edge.to);
    if (to.type !== "actor") return [`${boxOf(edge.to)}!(case, *id, me, ${quote(edge.id)})`];
    return map.news.has(edge.id) ? log(edge) : [`ask!(case, ${quote(edge.to)}, ${quote(edge.id)})`];
  };
  const refuse = (id) => {
    const edges = map.out.get(id).filter(isRefusal);
    return edges.length ? par(...edges.map(follow)) : ["callOff!(case, *id, me)"];
  };
  const onward = (id, edges = map.out.get(id).filter((edge) => !isRefusal(edge) && !isRecord(map.nodes.get(edge.to)))) => {
    const next = edges.length ? par(...edges.map(follow)) : ["Nil"];
    const undo = map.undo.get(id).map((edge) => quote(edge.id)).join(", ");
    if (!undo) return next;
    return [
      "for (@c <- @case) {",
      `  if (c.get("off")) { @case!(c) | undo!(case, *id, me, [${undo}]) } else {`,
      `    @case!(c.set("done", [${undo}] ++ c.get("done"))) |`,
      ...indent(next, 2), "  }", "}",
    ];
  };
  const useRecord = (edge, id, next) => {
    const record = names.get(edge.to);
    const title = quote(`${comment(labelOf(map.nodes.get(edge.to))).replaceAll('"', "'")} is taken`);
    const reads = readsOnly(edge, map.nodes.get(edge.from));
    const done = log(edge, "true", '""', par(next, ...(reads ? [] : [onward(edge.to)].filter((lines) => lines[0] !== "Nil"))));
    if (!limited(edge.to)) {
      return reads ? done : [`for (@held <- ${record}) {`, ...indent(par([`${record}!(held + 1)`], done)), "}"];
    }
    const free = `held.contains(case) or held.size() < ${Number(places(edge.to))}`;
    const no = log(edge, "false", title, refuse(id));
    if (reads) return [`for (@held <<- ${record}) {`, `  if (${free}) {`, ...indent(done, 2), "  } else {", ...indent(no, 2), "  }", "}"];
    return [`for (@held <- ${record}) {`, `  if (${free}) {`, ...indent(par([`${record}!(held.add(case))`], done), 2),
      "  } else {", ...indent(par([`${record}!(held)`], no), 2), "  }", "}"];
  };
  // First the records of a box, one after another, then everything after it.
  const work = (id) => map.out.get(id).filter((edge) => isRecord(map.nodes.get(edge.to)) && !isRefusal(edge))
    .reduceRight((next, edge) => useRecord(edge, id, next), onward(id));

  const argument = (ask) => (known(ask) ? `c.get("who").getOrElse(${quote(ask.name)}, Nil)` : `c.get("data").getOrElse(${quote(ask.name)}, Nil)`);
  const callPart = (edge, yes, no = null) => ["new r in {",
    `  ${names.get(edge.to)}!(${quote(edge.verb)}, *id, [${partAsks(edge).map(argument).join(", ")}], *r) |`,
    "  for (@(ok, why) <- r) {", ...indent(!no ? yes : ["if (ok) {", ...indent(yes), "} else {", ...indent(no), "}"], 2), "  }", "}"];

  const wait = (id) => {
    const edges = map.out.get(id).filter((edge) => !isRefusal(edge));
    const needs = map.into.get(id).filter((edge) => !isRefusal(edge));
    const kind = map.nodes.get(id).item?.kind;
    const arrive = 'c.set("log", c.get("log") ++ [[edge, true, ""]])';
    if (kind === "join") {
      return [`match c.get("wait").getOrElse(${quote(id)}, Set()).add(edge) { here => {`,
        `  if (here.size() < ${needs.length}) { @case!(${arrive}.set("wait", c.get("wait").set(${quote(id)}, here))) } else {`,
        `    @case!(${arrive}.set("wait", c.get("wait").delete(${quote(id)}))) |`, ...indent(work(id), 2), "  }", "}}"];
    }
    if (kind === "first") {
      // The others stop when they arrive. Somebody who was only asked for this is not asked any more.
      const asked = needs.filter((edge) => map.nodes.get(edge.from).type === "actor" && map.out.get(edge.from).every((other) => other.to === id));
      const skip = asked.reduce((set, edge) => `{true: ${set}, false: ${set}.add(${quote(edge.id)})}.get(c.get("open").contains(${quote(edge.from)}))`,
        `Set(${needs.filter((edge) => !asked.includes(edge)).map((edge) => quote(edge.id)).join(", ")})`);
      const open = asked.reduce((left, edge) => `${left}.delete(${quote(edge.from)})`, 'c.get("open")');
      return [`match c.get("skip").getOrElse(${quote(id)}, Set()) { skip => {`,
        `  if (skip.contains(edge)) { @case!(c.set("log", c.get("log") ++ [[edge, false, "somebody else was first"]]).set("skip", c.get("skip").set(${quote(id)}, skip.delete(edge)))) } else {`,
        `    @case!(${arrive}.set("open", ${open}).set("skip", c.get("skip").set(${quote(id)}, ${skip}.delete(edge)))) |`, ...indent(work(id), 2), "  }", "}}"];
    }
    if (kind === "stop") return [`@case!(${arrive}) |`, "callOff!(case, *id, me)"];
    if (kind !== "decide") return [`@case!(${arrive}) |`, ...work(id)];
    const ways = edges.filter(conditionOf);
    const other = edges.find((edge) => !conditionOf(edge));
    const types = answersIn(design, registry);
    const needed = [...new Set(ways.map((edge) => conditionOf(edge).ask))];
    const test = (edge) => {
      const { ask, is, value } = conditionOf(edge);
      return `c.get("data").getOrElse(${quote(ask)}, ${EMPTY[types.get(ask)]}) ${{ is: "==", isNot: "!=", atLeast: ">=", atMost: "<=" }[is]} ${literal(value)}`;
    };
    const row = (at) => [needed.map(() => "true"), ways.map((_, index) => (index < at ? "false" : index === at ? "true" : "_"))].flat().join(", ");
    return [`@case!(${arrive}) |`, "match [", ...needed.map((ask) => `  c.get("data").contains(${quote(ask)}),`),
      ...ways.map((edge, index) => `  ${test(edge)}${index < ways.length - 1 ? "," : ""}`), "] {",
      ...ways.flatMap((edge, index) => [`  [${row(index)}] => { // ${comment(sayCondition(edge))}`, ...indent(onward(id, [edge]), 2), "  }"]),
      `  [${row(ways.length)}] => { // otherwise`, ...indent(onward(id, [other]), 2), "  }",
      "  _ => {", ...indent(log(other, "false", '"an answer this needs was never given"', ["callOff!(case, *id, me)"]), 2), "  }", "}"];
  };

  const boxContract = (node) => {
    const { id } = node;
    const reached = (body) => [`// ${comment(labelOf(node))}`, `contract ${boxOf(id)}(@case, id, @me, @edge) = {`, "  for (@c <- @case) {",
      '    if (c.get("off")) { @case!(c) } else {', ...indent(body, 3), "    }", "  }", "}"];
    if (node.type === "actor") return reached(["@case!(c) |", ...work(id)]);
    if (!real.has(id)) return reached(wait(id));
    const calls = map.into.get(id);
    return reached(["@case!(c) |", "match edge {", ...calls.flatMap((edge) => [`  ${quote(edge.id)} => {`,
      ...indent(callPart(edge, log(edge, "true", '""', work(id)), log(edge, "false", "why", refuse(id))), 2), "  }"]), "}"]);
  };

  const undoing = nodes.flatMap(({ id }) => map.undo.get(id)).map((edge) => {
    const to = map.nodes.get(edge.to);
    const record = names.get(edge.to);
    const next = (ok, why) => log(edge, ok, why, ["undo!(case, *id, me, rest)"]);
    const body = isRecord(to) ? [`for (@held <- ${record}) {`, ...indent(par([`${record}!(${limited(edge.to) ? "held.delete(case)" : "held + 1"})`], next("true", '""'))), "}"]
      : real.has(edge.to) ? ["for (@c <<- @case) {", ...indent(callPart(edge, next("ok", "why"))), "}"] : next("true", '""');
    return [`[${quote(edge.id)} ...rest] => { // ${comment(edge.verb || "undo")}: ${comment(labelOf(to))}`, ...indent(body), "}"];
  });

  // Answers are checked before anything happens: the right kind, and no number below zero.
  const answered = (role, then) => {
    const asks = questions(role);
    const numbers = asks.flatMap((ask, index) => (ask.type === "number" ? [`a${index + 1} >= 0`] : []));
    const body = then(asks.map((ask, index) => `${quote(ask.name)}: a${index + 1}`).join(", "));
    return [`[${quote(role)}, [${asks.map((ask, index) => `a${index + 1} /\\ ${PATTERN[ask.type]}`).join(", ")}]] => {${asks.length ? ` // ${comment(asks.map(({ name }) => name).join(", "))}` : ""}`,
      ...indent(numbers.length ? [`if (${numbers.join(" and ")}) {`, ...indent(body.yes), `} else { ${body.no} | ret!((false, "a number cannot be below zero")) }`] : body.yes), "}"];
  };
  const active = roles.filter((id) => map.out.get(id).length || map.late.get(id).length);
  const starting = starts.flatMap((role) => answered(role, () => ({ no: "Nil", yes: [
    "for (@all <- cases) {", "  new case in {", "    match all.size() + 1 { n => {", "      cases!(all.set(n, *case)) |",
    ...indent(now([`case!({"number": n, "since": now, "open": {${together(role).map((id) => `${quote(id)}: now`).join(", ")}}, "who": {}, "data": {}, "log": [], "wait": {}, "skip": {}, "done": [], "off": false}) |`,
      `App!("act", n, ${quote(role)}, *id, answers, *ret)`]), 3),
    "    }}", "  }", "}"] })));
  const acting = active.flatMap((role) => answered(role, (data) => ({ no: "@case!(c)", yes: [
    `@case!(c.set("open", c.get("open").delete(role)).set("who", c.get("who").set(role, me))${data ? `.set("data", c.get("data").union({${data}}))` : ""}.set("log", c.get("log") ++ [[role, true, "acts"]])) |`,
    `ret!((true, n)) | ${boxOf(role)}!(case, *id, me, "")`] })));
  const lateness = [...map.late.values()].flat();

  const parts = [
    ["cases!({}) |", `roles!({${roles.map((id) => `${quote(id)}: Set()`).join(", ")}})`],
    ...records.map(({ id }) => [`${names.get(id)}!(${limited(id) ? "Set()" : "0"}) // ${comment(labelOf(map.nodes.get(id)))}${limited(id) ? `: ${Number(places(id))} at most` : ""}`]),
    ["// How many cases there have been", 'contract App(@"cases", ret) = {', "  for (@all <<- cases) { ret!(all.size()) }", "}"],
    ["// One case: its answers, who acted, what is open and what happened", 'contract App(@"see", @n, ret) = {', "  for (@all <<- cases) {",
      "    match all.get(n) { Nil => { ret!(Nil) } case => { for (@c <<- @case) { ret!(c) } } }", "  }", "}"],
    ["// What a record holds or a part remembers", 'contract App(@"look", @what, ret) = {', "  match what {",
      ...records.map(({ id }) => `    ${quote(id)} => { for (@held <<- ${names.get(id)}) { ret!(${limited(id) ? "held.size()" : "held"}) } }`),
      ...[...real].map((id) => `    ${quote(id)} => { ${names.get(id)}!("get", *ret) }`), "    _ => { ret!(Nil) }", "  }", "}"],
    ["// Whoever set the app up says which address plays a part", 'contract App(@"name", @role, @{address /\\ String}, id, ret) = {', "  new meCh in {",
      '    revAddr!("fromDeployerId", *id, *meCh) |', "    for (@me <- meCh & @named <- roles) {",
      "      if (me == owner and named.contains(role)) { roles!(named.set(role, named.get(role).add(address))) | ret!((true, role)) }",
      '      else { roles!(named) | ret!((false, "only the person who set this up can do that")) }', "    }", "  }", "}"],
    ["// Begin a new case", 'contract App(@"start", @role, id, @answers, ret) = {', "  match [role, answers] {", ...indent(starting, 2),
      '    _ => { ret!((false, "cannot start that way, or an answer is missing")) }', "  }", "}"],
    ["// Do what is waiting for you in a case", 'contract App(@"act", @n, @role, id, @answers, ret) = {', "  new meCh in {",
      '    revAddr!("fromDeployerId", *id, *meCh) |', "    for (@me <- meCh) {", "      for (@all <<- cases) { for (@named <<- roles) {", "        match all.get(n) {",
      '          Nil => { ret!((false, "there is no such case")) }', "          case => {", "            for (@c <- @case) {",
      '              if (not c.get("open").contains(role)) { @case!(c) | ret!((false, "there is nothing to do here now")) } else {',
      `              if (me == Nil or c.get("who").getOrElse(role, me) != me or not (Set(${starts.map(quote).join(", ")}).contains(role) or named.getOrElse(role, Set()).contains(me))) {`,
      '                @case!(c) | ret!((false, "this is for somebody else to do"))', "              } else {", "                match [role, answers] {",
      ...indent(acting, 9), '                  _ => { @case!(c) | ret!((false, "an answer is missing, or of the wrong kind")) }', "                }", "              }}",
      "            }", "          }", "        }", "      }}", "    }", "  }", "}"],
    lateness.length ? ["// Anybody may point out that somebody took too long", 'contract App(@"late", @n, @role, id, ret) = {', "  new meCh in {",
      '    revAddr!("fromDeployerId", *id, *meCh) |', "    for (@me <- meCh) { for (@all <<- cases) {", "      match all.get(n) {",
      '        Nil => { ret!((false, "there is no such case")) }', "        case => {", ...indent(now(["for (@c <- @case) {",
        '  match [role, c.get("open").get(role)] {', '    [_, Nil] => { @case!(c) | ret!((false, "nobody is being waited for")) }',
        ...active.filter((id) => map.late.get(id).length).flatMap((id) => [`    [${quote(id)}, since] => {`,
          `      if (now < since + ${Math.min(...map.late.get(id).map((edge) => edge.wait))}) { @case!(c) | ret!((false, "there is still time")) } else {`,
          '        @case!(c.set("open", c.get("open").delete(role))) | ret!((true, "too late")) |', ...indent(par(...map.late.get(id).map(follow)), 4), "      }", "    }"]),
        '    _ => { @case!(c) | ret!((false, "there is no time limit")) }', "  }", "}"]), 5),
      "        }", "      }", "    }}", "  }", "}"] : [],
    ["// Somebody has something to do", "contract ask(@case, @role, @edge) = {", ...indent(now(["for (@c <- @case) {",
      '  if (c.get("off")) { @case!(c) } else { @case!(c.set("log", c.get("log") ++ [[edge, true, ""]]).set("open", c.get("open").set(role, now))) }', "}"])), "}"],
    ["// Stop the case, and undo what was done, last things first", "contract callOff(@case, id, @me) = {", "  for (@c <- @case) {",
      '    if (c.get("off")) { @case!(c) } else {', '      @case!(c.set("off", true).set("open", {}).set("done", [])) | undo!(case, *id, me, c.get("done"))', "    }", "  }", "}"],
    ["contract undo(@case, id, @me, @list) = {", "  match list {", ...indent(undoing.flat(), 2), "    _ => { Nil }", "  }", "}"],
    ...boxes.map(boxContract),
    ...[...real].map((id) => [`// ${comment(labelOf(map.nodes.get(id)))}, written from what you said it does`, "new give in {", `  give!(*mem_${names.get(id)}) |`, "  for (state <- give) {", ...indent(partLines(design, id, names.get(id)), 2), "  }", "}"]),
    // Knowing where something is kept is not enough to change it: no contract can turn these back into names.
    ["// Where everything is kept, so that a page can read it from a node without running anything",
      `index!({"owner": owner, "cases": *cases, "roles": *roles, "holds": {${[...records.map(({ id }) => `${quote(id)}: *${names.get(id)}`), ...[...real].map((id) => `${quote(id)}: *mem_${names.get(id)}`)].join(", ")}}})`],
  ];
  const fresh = ["App", "index", "ownerCh", "uriCh", "cases", "roles", "ask", "callOff", "undo", ...boxes.map(({ id }) => boxOf(id)), ...records.map(({ id }) => names.get(id)), ...[...real].flatMap((id) => [names.get(id), `mem_${names.get(id)}`])];
  return `// ${comment(design.app.name) || "An app"}: the whole process, written by Visual RhoBuilder from the drawing.
// Reviewed by nobody yet. An edit made here is not read back into the design.
//
//   App!("start", role, *deployerId, [answers], *ret)      begin; answers (true, case number) or (false, reason)
//   App!("act", case, role, *deployerId, [answers], *ret)  do what is waiting for you
${lateness.length ? '//   App!("late", case, role, *deployerId, *ret)            point out that time is up\n' : ""}//   App!("name", role, address, *deployerId, *ret)         say who plays a part (whoever set this up)
//   App!("see", case, *ret)   App!("cases", *ret)   App!("look", record or part, *ret)
//
// Anybody can start as: ${starts.join(", ")}. Every other part needs a name first.
// Everything in a case can be read by anyone. A deployer id is passed on while a
// deploy runs, to learn who is calling, and is never kept.
new rs(\`rho:registry:insertArbitrary\`), revAddr(\`rho:rev:address\`),${waits ? " blockData(`rho:block:data`)," : ""}
    deployId(\`rho:rchain:deployId\`), deployerId(\`rho:rchain:deployerId\`) in {
  new ${fresh.join(", ")} in {
    revAddr!("fromDeployerId", *deployerId, *ownerCh) |
    for (@owner <- ownerCh) {
${indent(joinParts(parts), 3).join("\n")} |

      rs!(bundle+{*App}, *uriCh) |
      for (@uri <- uriCh) { deployId!([uri, *index]) }
    }
  }
}
`;
}

// Parallel blocks with a bar between them. A comment at the end of a line keeps the bar in front of it.
function joinParts(blocks) {
  return blocks.filter((block) => block.length).flatMap((block, index, all) => {
    if (index === all.length - 1) return block;
    const last = block.at(-1);
    const at = last.indexOf(" // ");
    return [...block.slice(0, -1), at < 0 ? `${last} |` : `${last.slice(0, at)} |${last.slice(at)}`, ...(block.length > 1 ? [""] : [])];
  });
}
