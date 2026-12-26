// The logic of a new part: what it remembers and what each action does, kept
// as plain choices in the design and turned into one Rholang contract. No DOM.
//
// It lives in `studio.logic[component id]`, which rhobuilder ignores:
//
//   { memory:  [{ name, type, start }],
//     actions: { [arm]: { who, asks: [{ name, type }], rules: [...], steps: [...] } } }
//
//   value: { from: "caller" } | { from: "ask" | "memory", name } | { from: "fixed", value }
//   rule:  { what: value, key?: value, is, value: value, otherwise }
//   step:  { do, memory, key?: value, value: value }
//
// The shape of the contract carries the guarantees. All memory is in one cell.
// An action takes it, checks every rule, and puts back either the finished
// change or the untouched original, so two callers can never both act on the
// same old value. Who is calling comes from the deploy, never from an argument.
// Numbers never go below zero.

import { addAcceptance, addNew, connect, find, setMode } from "./design-model.js";

export const MEMORY_TYPES = {
  number: "a number",
  text: "some words",
  yesno: "yes or no",
  list: "a list, each entry once",
  counts: "a count for each name",
  answers: "an answer for each name",
  ratings: "how each person rates each other person",
};
export const ASK_TYPES = { text: "words", number: "a number", yesno: "yes or no", person: "a person" };
export const WHO = { anyone: "anyone", owner: "only whoever set it up" };

// What can be asked of each type, and what the comparison value must be.
export const TESTS = {
  number: { is: "is", isNot: "is not", atLeast: "is at least", atMost: "is at most" },
  text: { is: "is", isNot: "is not" },
  yesno: { is: "is" },
  list: { has: "contains", hasNot: "does not contain", atLeast: "has at least", fewer: "has fewer than" },
};
TESTS.counts = TESTS.number; // the count for one name
TESTS.answers = TESTS.text;
TESTS.ratings = TESTS.number; // what the person asking gave one name
export const CHANGES = {
  number: { set: "becomes", add: "goes up by", subtract: "goes down by" },
  text: { set: "becomes" },
  yesno: { set: "becomes" },
  list: { put: "gets", take: "loses" },
};
CHANGES.counts = CHANGES.number;
CHANGES.answers = CHANGES.text;
CHANGES.ratings = { set: "becomes" };
// These hold one entry for each name, so a rule or change also says whose. A
// rating is kept under whoever gives it, so nobody can rate for somebody else.
export const isKeyed = (type) => ["counts", "answers", "ratings"].includes(type);

export const MAX_ITEMS = 8; // keeps the nesting far below the node's parser limit
const NEW = { number: 0, text: "", yesno: false };

// ── Reading: a shared design can hold anything, so make it well formed ─────

const text = (value) => (typeof value === "string" ? value : "");
const array = (value) => (Array.isArray(value) ? value : []).filter((item) => item && typeof item === "object");
const own = (object, key) => (object && typeof object === "object" && Object.hasOwn(object, key) ? object[key] : undefined);

function readValue(raw) {
  if (raw?.from === "caller") return { from: "caller" };
  if (raw?.from === "ask" || raw?.from === "memory") return { from: raw.from, name: text(raw.name) };
  return { from: "fixed", value: ["string", "number", "boolean"].includes(typeof raw?.value) ? raw.value : "" };
}

function readAction(raw) {
  const key = (item) => (item.key ? { key: readValue(item.key) } : {});
  return {
    who: raw?.who === "owner" ? "owner" : "anyone",
    asks: array(raw?.asks).map((item) => ({ name: text(item.name), type: text(item.type) })),
    rules: array(raw?.rules).map((item) => ({
      what: readValue(item.what), ...key(item), is: text(item.is), value: readValue(item.value), otherwise: text(item.otherwise),
    })),
    steps: array(raw?.steps).map((item) => ({
      do: text(item.do), memory: text(item.memory), ...key(item), value: readValue(item.value),
    })),
  };
}

// The logic of a part, or null if none was written. Always safe to use.
export function logicOf(design, id) {
  const raw = own(design.studio?.logic, id);
  if (!raw || typeof raw !== "object") return null;
  const arms = design.components.find((item) => item.id === id)?.arms ?? [];
  return {
    // The person on the drawing who deploys it, or "" for somebody else.
    setUpBy: design.actors.some((actor) => actor.id === raw.setUpBy) ? raw.setUpBy : "",
    memory: array(raw.memory).map((item) => ({ name: text(item.name), type: text(item.type), start: item.start ?? NEW[item.type] })),
    actions: new Map(arms.map((arm) => [arm, readAction(own(raw.actions, arm))])),
  };
}

export function saveLogic(design, id, logic) {
  design.studio.logic = Object.fromEntries([
    ...Object.entries(design.studio.logic ?? {}).filter(([key]) => key !== id),
    ...(logic ? [[id, { ...(logic.setUpBy && { setUpBy: logic.setUpBy }), memory: logic.memory, actions: Object.fromEntries(logic.actions) }]] : []),
  ]);
}

// ── Checking ───────────────────────────────────────────────────────────────

const identifier = (name) => `in_${name.replace(/[^A-Za-z0-9]/g, "_")}`;
const isCount = (value) => Number.isSafeInteger(value) && value >= 0;
const FITS = { number: isCount, text: (value) => typeof value === "string", yesno: (value) => typeof value === "boolean" };

const memoryType = (logic, name) => logic.memory.find((item) => item.name === name)?.type;

function typeOf(logic, action, value) {
  if (value.from === "caller") return "text";
  if (value.from === "fixed") return { number: "number", string: "text", boolean: "yesno" }[typeof value.value];
  if (value.from === "memory") return memoryType(logic, value.name);
  const type = action.asks.find((item) => item.name === value.name)?.type;
  return type === "person" ? "text" : type;
}

// What a rule or step must be given, once its subject and verb are known.
export function wanted(type, verb) {
  if (type === "list") return ["atLeast", "fewer"].includes(verb) ? "number" : "text";
  return { counts: "number", ratings: "number", answers: "text" }[type] ?? type;
}

// Rholang has no way to write a double quote inside a text.
const hasQuote = (value) => value.includes('"');

// Everything that stops this part from working, in plain words.
export function problemsOf(design, id) {
  const logic = logicOf(design, id);
  if (!logic) return [];
  const found = [];
  const say = (message, action = null) => found.push({ text: message, action });
  const names = (items, what, many, action) => {
    const seen = new Set();
    for (const { name } of items) {
      const same = what === "question" ? identifier(name) : name;
      if (!name.trim()) say(`Give every ${what} a name.`, action);
      else if (hasQuote(name)) say(`“${name}” cannot contain a double quote.`, action);
      else if (seen.has(same)) say(`Two ${many} are called “${name}”, or nearly.`, action);
      seen.add(same);
    }
  };

  names(logic.memory, "thing", "things to remember");
  for (const { name, type, start } of logic.memory) {
    if (!Object.hasOwn(MEMORY_TYPES, type)) say(`Say what kind of thing “${name}” is.`);
    else if (FITS[type] && !FITS[type](start)) say(`“${name}” needs a starting value that is ${type === "number" ? "a whole number, zero or more" : MEMORY_TYPES[type]}.`);
    else if (type === "text" && hasQuote(start)) say(`The starting value of “${name}” cannot contain a double quote.`);
  }

  if (!logic.actions.size) say("List what this part can do first.");
  for (const [arm, action] of logic.actions) {
    if (hasQuote(arm)) say(`“${arm}” cannot contain a double quote.`, arm);
    names(action.asks, "question", "questions", arm);
    for (const ask of action.asks) if (!Object.hasOwn(ASK_TYPES, ask.type)) say(`Say what kind of answer “${ask.name}” is.`, arm);
    if (!action.steps.length) say(`“${arm}” does not change anything yet.`, arm);
    if (Math.max(action.asks.length, action.rules.length, action.steps.length) > MAX_ITEMS) say(`“${arm}” is too long. Split it into two actions.`, arm);

    const need = (value, type, where) => {
      const actual = typeOf(logic, action, value);
      if (value.from !== "fixed" && value.from !== "caller" && !actual) say(`${where} uses “${value.name}”, which does not exist.`, arm);
      else if (actual !== type) say(`${where} needs ${MEMORY_TYPES[type]}.`, arm);
      else if (value.from === "fixed" && type === "number" && !isCount(value.value)) say(`${where} needs a whole number, zero or more.`, arm);
      else if (value.from === "fixed" && type === "text" && hasQuote(value.value)) say(`${where} cannot contain a double quote.`, arm);
      else if (value.from === "fixed" && type === "text" && !value.value.trim()) say(`${where} is missing a value.`, arm);
    };
    const check = (type, table, verb, item, where) => {
      if (!(item.memory ?? item.what.name ?? "x")) return say(`${where} is not finished.`, arm);
      if (!type) return say(`${where} is about something that does not exist.`, arm);
      if (!Object.hasOwn(table[type] ?? {}, verb)) return say(`${where} is not finished.`, arm);
      if (isKeyed(type)) need(item.key ?? { from: "fixed", value: "" }, "text", `The name in ${where.toLowerCase()}`);
      return need(item.value, wanted(type, verb), where);
    };
    action.rules.forEach((rule, index) => {
      check(typeOf(logic, action, rule.what), TESTS, rule.is, rule, `Rule ${index + 1} of “${arm}”`);
      if (hasQuote(rule.otherwise)) say(`The refusal in rule ${index + 1} of “${arm}” cannot contain a double quote.`, arm);
    });
    action.steps.forEach((step, index) => check(memoryType(logic, step.memory), CHANGES, step.do, step, `Change ${index + 1} of “${arm}”`));
  }
  return found;
}

// Where the people of this design rate each other, or null, and where each one's
// own answer is kept if there is a vote too. `ready(id)` says a part really runs.
export function trustOf(design, ready) {
  const parts = design.components.filter(({ id }) => ready(id)).map(({ id }) => ({ id, logic: logicOf(design, id) }));
  const holds = (logic, type) => logic.memory.find((item) => item.type === type)?.name;
  const votes = parts.find(({ logic }) => holds(logic, "answers"));
  for (const { id, logic } of parts) {
    const memory = holds(logic, "ratings");
    for (const [action, { asks, steps }] of memory ? logic.actions : []) {
      const step = steps.find((item) => item.memory === memory && item.key?.from === "ask" && item.value.from === "ask");
      const typeOfAsk = (name) => asks.find((ask) => ask.name === name)?.type;
      if (asks.length !== 2 || !step || typeOfAsk(step.key.name) !== "person" || typeOfAsk(step.value.name) !== "number") continue;
      return {
        ratings: { component: id, memory, action, whom: step.key.name, much: step.value.name },
        votes: votes ? { component: votes.id, memory: holds(votes.logic, "answers") } : null,
      };
    }
  }
  return null;
}

// A finished part for trust, for any design. Whoever acts is taken as one
// participant, by address: a person, a bot, a group or organization, or a federation of them.
export function addTrust(design) {
  const key = addNew(design, "trust");
  const part = find(design, key);
  Object.assign(part, {
    whyUnique: "Ratings belong to whoever gives them, apart from any one app.",
    noRegisteredAlternative: ["rgen.identity-directory"], arms: ["rate"],
  });
  addAcceptance(design);
  Object.assign(design.acceptance.at(-1), {
    given: "two participants", when: "one rates the other",
    then: "the rating is kept under the one who gave it, and nothing else changes", arms: [`${part.id}.rate`],
  });
  const [whom, much] = ["whom", "how much, 0 to 5"].map((name) => ({ from: "ask", name }));
  saveLogic(design, part.id, {
    // Whoever sets up the other parts sets up this one too. It gives them no say.
    setUpBy: design.components.map(({ id }) => logicOf(design, id)?.setUpBy).find(Boolean) ?? "",
    memory: [{ name: "ratings", type: "ratings" }],
    actions: new Map([["rate", {
      who: "anyone",
      asks: [{ name: whom.name, type: "person" }, { name: much.name, type: "number" }],
      rules: [
        { what: whom, is: "isNot", value: { from: "caller" }, otherwise: "you cannot rate yourself" },
        { what: much, is: "atMost", value: { from: "fixed", value: 5 }, otherwise: "a rating goes from 0 to 5" },
      ],
      steps: [{ do: "set", memory: "ratings", key: whom, value: much }],
    }]]),
  });
  // Rating is allowed at any time, so it is not a step of the process.
  for (const actor of design.actors) {
    const edge = connect(design, { type: "actor", id: actor.id, item: actor }, { type: "component", id: part.id, item: part }, "rate");
    setMode(design, edge, "authority");
  }
  return key;
}

// ── In words ───────────────────────────────────────────────────────────────

export function sayValue(value) {
  if (value.from === "caller") return "the person asking";
  if (value.from === "fixed") return typeof value.value === "boolean" ? (value.value ? "yes" : "no") : `${value.value}`;
  return value.name;
}

const sayKeyed = (name, key) => (key ? `${name} for ${sayValue(key)}` : name);

export function sayRule(logic, action, rule) {
  const type = typeOf(logic, action, rule.what);
  const ending = type === "list" && ["atLeast", "fewer"].includes(rule.is) ? " entries" : "";
  return `${sayKeyed(sayValue(rule.what), isKeyed(type) && rule.key)} ${TESTS[type]?.[rule.is] ?? "…"} ${sayValue(rule.value)}${ending}`;
}

export function sayStep(logic, step) {
  const type = memoryType(logic, step.memory);
  return `${sayKeyed(step.memory, isKeyed(type) && step.key)} ${CHANGES[type]?.[step.do] ?? "…"} ${sayValue(step.value)}`;
}

// ── Rholang ────────────────────────────────────────────────────────────────

function quote(value) {
  if (hasQuote(value)) throw new Error("a text with a double quote cannot be written in Rholang");
  return `"${value}"`;
}

const literal = (value) => (typeof value === "string" ? quote(value) : String(value));
const START = { list: "Set()", counts: "{}", answers: "{}", ratings: "{}" };
const PATTERN = { text: "String", person: "String", number: "Int", yesno: "Bool" };

// `state` is the variable holding the memory as it is at this point.
function expression(value, state) {
  if (value.from === "caller") return "me";
  if (value.from === "ask") return identifier(value.name);
  return value.from === "memory" ? `${state}.get(${quote(value.name)})` : literal(value.value);
}

function condition(logic, action, rule) {
  const type = typeOf(logic, action, rule.what);
  const value = expression(rule.value, "s");
  let left = expression(rule.what, "s");
  if (type === "ratings") left += ".getOrElse(me, {})";
  if (isKeyed(type)) left += `.getOrElse(${expression(rule.key, "s")}, ${type === "answers" ? '""' : 0})`;
  if (rule.is === "has") return `${left}.contains(${value})`;
  if (rule.is === "hasNot") return `not ${left}.contains(${value})`;
  if (type === "list") left += ".size()";
  return `${left} ${{ is: "==", isNot: "!=", atLeast: ">=", atMost: "<=", fewer: "<" }[rule.is]} ${value}`;
}

function change(logic, step, state) {
  const name = quote(step.memory);
  const type = memoryType(logic, step.memory);
  const value = expression(step.value, state);
  const whole = `${state}.get(${name})`;
  const key = isKeyed(type) ? expression(step.key, state) : null;
  const current = key ? `${whole}.getOrElse(${key}, 0)` : whole;
  const result = {
    set: value, add: `${current} + ${value}`, subtract: `${current} - ${value}`,
    put: `${whole}.add(${value})`, take: `${whole}.delete(${value})`,
  }[step.do];
  if (type === "ratings") {
    return { guard: null, next: `${state}.set(${name}, ${whole}.set(me, ${whole}.getOrElse(me, {}).set(${key}, ${result})))` };
  }
  return {
    guard: step.do === "subtract" ? `${current} >= ${value}` : null,
    next: `${state}.set(${name}, ${key ? `${whole}.set(${key}, ${result})` : result})`,
  };
}

function actionCase(logic, arm, action) {
  const lines = [];
  const closing = [];
  const put = (line) => lines.push("  ".repeat(closing.length) + line);
  const guard = (test, refusal) => {
    put(`if (${test}) {`);
    closing.push(`} else { state!(s) | ret!((false, ${quote(refusal)})) }`);
  };
  put(`[${quote(arm)}, [${action.asks.map((ask) => `${identifier(ask.name)} /\\ ${PATTERN[ask.type]}`).join(", ")}]] => {`);
  closing.push("}");
  // One row for each rule. The first that is false gives the refusal.
  const rules = [
    ...(action.who === "owner" ? [["me == owner", "only the person who set this up can do that"]] : []),
    ...action.asks.filter((ask) => ask.type === "number").map((ask) => [`${identifier(ask.name)} >= 0`, `${ask.name} cannot be below zero`]),
    ...action.rules.map((rule) => [condition(logic, action, rule), rule.otherwise.trim() || `not allowed: it must be that ${sayRule(logic, action, rule)}`]),
  ];
  if (rules.length) {
    put("match [");
    rules.forEach(([test], index) => put(`  ${test}${index < rules.length - 1 ? "," : ""}`));
    put("] {");
    closing.push("}");
    rules.forEach(([, refusal], index) => {
      const row = rules.map((_, other) => (other === index ? "false" : "_")).join(", ");
      put(`[${row}] => { state!(s) | ret!((false, ${quote(refusal)})) }`);
    });
    put("_ => {");
    closing.push("}");
  }
  let state = "s";
  action.steps.forEach((step, index) => {
    const { guard: test, next } = change(logic, step, state);
    if (test) guard(test, `there is not enough ${step.memory}`);
    state = `s${index + 1}`;
    put(`match ${next} { ${state} => {`);
    closing.push("}}");
  });
  put(`state!(${state}) | ret!((true, "done"))`);
  while (closing.length) {
    const end = closing.pop();
    put(end);
  }
  return lines;
}

const snake = (id) => id.toLowerCase().replace(/[^a-z0-9]/g, "_").replace(/^_+|_+$/g, "") || "component";
const contractFile = (id) => `contracts/src/30_${snake(id)}.rho`;

// The lines that make up a finished part: its memory and its two ways in. They
// need `revAddr` and `owner`, the address of whoever set it up, around them.
export function partLines(design, id, name) {
  if (!logicOf(design, id) || problemsOf(design, id).length) throw new Error(`the logic of ${id} is not finished`);
  const logic = logicOf(design, id);
  const start = logic.memory.map((item) => `${quote(item.name)}: ${START[item.type] ?? literal(item.start)}`).join(", ");
  const cases = [...logic.actions].flatMap(([arm, action]) => actionCase(logic, arm, action));
  return `state!({${start}}) |
contract ${name}(@"get", ret) = {
  for (@s <<- state) { ret!(s) }
} |
contract ${name}(@"health", ret) = {
  for (@_ <<- state) { ret!((true, "ready")) }
} |
contract ${name}(@action, caller, @answers, ret) = {
  new meCh in {
    revAddr!("fromDeployerId", *caller, *meCh) |
    for (@me <- meCh) {
      if (me == Nil) { ret!((false, "no identity")) } else {
        for (@s <- state) {
          match [action, answers] {
${cases.map((line) => `            ${line}`).join("\n")}
            _ => { state!(s) | ret!((false, "unknown action, or the wrong kind of answers")) }
          }
        }
      }
    }
  }
}`.split("\n");
}

// The contract for a part whose logic is complete. `name` is the contract's name.
export function rholangOf(design, id, name) {
  const lines = partLines(design, id, name).map((line) => `      ${line}`).join("\n");
  return `// ${name}: written by Visual RhoBuilder from the choices in design.json.
// Reviewed by nobody yet. An edit made here is not read back into the design.
//
//   ${name}!("get", *ret)                            what it remembers, for anyone to read
//   ${name}!(action, *deployerId, [answers], *ret)   answers (true, "done") or (false, reason)
//
// The caller's deployer id is used once, to learn who is calling, and never kept.
new rs(\`rho:registry:insertArbitrary\`), revAddr(\`rho:rev:address\`),
    deployId(\`rho:rchain:deployId\`), deployerId(\`rho:rchain:deployerId\`) in {
  new ${name}, state, ownerCh, uriCh in {
    revAddr!("fromDeployerId", *deployerId, *ownerCh) |
    for (@owner <- ownerCh) {
${lines} |
      rs!(bundle+{*${name}}, *uriCh) |
      for (@uri <- uriCh) { deployId!([uri]) }
    }
  }
}
`;
}

// rhobuilder's generated files, with its scaffold replaced for every part whose
// logic is complete. `written` maps each such part to its file.
export function withLogic(design, files) {
  const result = { ...files };
  const written = new Map();
  for (const component of design.components) {
    if (component.tag !== "new" || !logicOf(design, component.id) || problemsOf(design, component.id).length) continue;
    const file = contractFile(component.id);
    const name = /new (\w+), state, uriCh in/.exec(files[file] ?? "")?.[1];
    if (!name) continue; // the design has not passed the check, so there is no scaffold
    result[file] = rholangOf(design, component.id, name);
    written.set(component.id, file);
  }
  return { files: result, written };
}
