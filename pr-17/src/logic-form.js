// The form for writing what a new part does. It draws and edits; src/logic.js
// decides what is valid. `edit(change)` belongs to the page: it runs a function
// that changes the design in place, then saves and redraws.

import * as logic from "./logic.js";

const folded = new Set(); // actions the reader closed, kept across redraws

function h(tag, props = {}, ...children) {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (name.startsWith("on")) element.addEventListener(name.slice(2), value);
    else if (name in element) element[name] = value;
    else element.setAttribute(name, value);
  }
  element.append(...children.flat(Infinity).filter(Boolean));
  return element;
}

const pick = (label, options, value, change) => {
  const known = options.some(([key]) => key === value);
  return h("select", { "aria-label": label, onchange: (event) => change(event.target.value) },
    !known && new Option("choose…", "", true, true),
    options.map(([key, text]) => new Option(text, key, false, key === value)));
};
const entry = (label, value, change, props = {}) =>
  h("input", { type: "text", "aria-label": label, value, onchange: (event) => change(event.target.value), ...props });
const button = (text, onclick, props = {}) => h("button", { type: "button", className: "button small", onclick, ...props }, text);
const cross = (label, onclick) => button("×", onclick, { className: "button small ghost", "aria-label": label });

const YES_NO = [["yes", "yes"], ["no", "no"]];
const START = { number: 0, text: "", yesno: false };
const fixed = (type) => ({ from: "fixed", value: START[type] ?? "" });

const refOf = (value) => (value.from === "caller" ? "caller" : `${value.from}:${value.name}`);
const fromRef = (ref) => (ref === "caller" ? { from: "caller" } : { from: ref.slice(0, ref.indexOf(":")), name: ref.slice(ref.indexOf(":") + 1) });

// A fixed value of one type.
function fixedInput(label, type, value, change) {
  if (type === "yesno") return pick(label, YES_NO, value === true ? "yes" : value === false ? "no" : "", (answer) => change(answer === "yes"));
  if (type === "number") {
    return entry(label, typeof value === "number" ? value : "", (text) => change(text.trim() === "" ? "" : Number(text)), { type: "number", min: 0, step: 1 });
  }
  return entry(label, typeof value === "string" ? value : "", change);
}

// Everything of the wanted type this action can refer to.
function sources(part, action, type) {
  return [
    ...(type === "text" ? [["caller", "the person asking"]] : []),
    ...action.asks.filter((ask) => (ask.type === "person" ? "text" : ask.type) === type).map((ask) => [`ask:${ask.name}`, `${ask.name} (asked)`]),
    ...part.memory.filter((item) => item.type === type).map((item) => [`memory:${item.name}`, item.name]),
  ];
}

function valueInput(label, part, action, type, value, change) {
  const options = sources(part, action, type);
  const typed = value.from === "fixed";
  if (type === "yesno") {
    const chosen = typed ? { true: "yes", false: "no" }[value.value] ?? "" : refOf(value);
    return [pick(label, [...YES_NO, ...options], chosen, (ref) => change(ref.includes(":") ? fromRef(ref) : { from: "fixed", value: ref === "yes" }))];
  }
  if (!options.length && typed) return [fixedInput(label, type, value.value, (next) => change({ from: "fixed", value: next }))];
  return [
    pick(label, [["fixed", "this:"], ...options], typed ? "fixed" : refOf(value), (ref) => change(ref === "fixed" ? fixed(type) : fromRef(ref))),
    typed && fixedInput(`${label}, typed in`, type, value.value, (next) => change({ from: "fixed", value: next })),
  ];
}

// The parts of a rule or change that follow from what it is about.
function reshape(item, table, type, verb, before) {
  const verbs = Object.hasOwn(table, type ?? "") ? Object.keys(table[type]) : [];
  item[verb] = verbs.includes(item[verb]) ? item[verb] : verbs[0];
  if (logic.isKeyed(type)) item.key ??= { from: "caller" };
  else delete item.key;
  const wanted = logic.wanted(type, item[verb]);
  if (before !== wanted) item.value = type === "list" && wanted === "text" ? { from: "caller" } : wanted === "number" ? { from: "fixed", value: 1 } : fixed(wanted);
}

export function logicForm(design, id, edit) {
  const part = logic.logicOf(design, id);
  const arms = design.components.find((item) => item.id === id)?.arms ?? [];
  // Always change the design passed in, never this drawing's copy of it.
  const update = (change) => edit((current) => {
    const next = logic.logicOf(current, id) ?? { setUpBy: "", memory: [], actions: new Map() };
    change(next);
    logic.saveLogic(current, id, next);
  });

  if (!part) {
    return h("section", { className: "logic-form" }, h("h3", {}, "What it does"),
      arms.length
        ? [h("p", { className: "panel-note" }, "Nothing yet. Say what it remembers and what each action changes, and you can run it."),
          button("Write what it does", () => update(() => {}), { className: "button small primary" })]
        : h("p", { className: "panel-note" }, "First list what this part can do."));
  }

  const problems = logic.problemsOf(design, id);
  const typeOfMemory = (name) => part.memory.find((item) => item.name === name)?.type;

  const memoryRow = (item, index) => {
    const change = (apply) => update((next) => apply(next.memory[index], next));
    return h("div", { className: "logic-row" },
      entry(`Name of remembered thing ${index + 1}`, item.name, (name) => change((target, next) => renameIn(next, "memory", target.name, target.name = name.trim())), { placeholder: "name" }),
      pick(`Kind of ${item.name || "thing"}`, Object.entries(logic.MEMORY_TYPES), item.type, (type) => change((target) => { target.type = type; target.start = START[type]; })),
      Object.hasOwn(START, item.type) && [h("span", {}, "starts as"),
        fixedInput(`Starting value of ${item.name}`, item.type, item.start, (start) => change((target) => { target.start = start; }))],
      cross(`Stop remembering ${item.name}`, () => update((next) => { next.memory.splice(index, 1); })));
  };

  const actionCard = ([arm, action]) => {
    const change = (apply) => update((next) => apply(next.actions.get(arm), next));
    const key = `${id}/${arm}`;
    const troubles = problems.filter((problem) => problem.action === arm).length;

    const askRow = (ask, index) => h("div", { className: "logic-row" },
      entry(`Question ${index + 1} of ${arm}`, ask.name, (name) => change((target) => {
        const old = target.asks[index].name;
        target.asks[index].name = name.trim();
        renameIn({ actions: new Map([[arm, target]]) }, "ask", old, name.trim());
      }), { placeholder: "name" }),
      pick(`Kind of answer ${index + 1} of ${arm}`, Object.entries(logic.ASK_TYPES), ask.type, (type) => change((target) => { target.asks[index].type = type; })),
      cross(`Stop asking for ${ask.name}`, () => change((target) => { target.asks.splice(index, 1); })));

    // One line of "only if" or "then": what it is about, the verb, the value.
    const line = (item, index, list, table, verb, about, name) => {
      const { ref, type: named, options, set } = about(item);
      const type = Object.hasOwn(table, named ?? "") ? named : undefined;
      const wanted = logic.wanted(type, item[verb]);
      const alter = (apply) => change((target) => {
        const mine = target[list][index];
        apply(mine);
        reshape(mine, table, set.type(mine), verb, wanted);
      });
      return h("div", { className: "logic-card" }, h("div", { className: "logic-row" },
        pick(`${name}: what`, options, ref, (next) => alter((mine) => set.ref(mine, next))),
        logic.isKeyed(type) && [h("span", {}, "for"), valueInput(`${name}: whose`, part, action, "text", item.key ?? fixed("text"), (next) => alter((mine) => { mine.key = next; }))],
        type && pick(`${name}: how`, Object.entries(table[type]), item[verb], (next) => alter((mine) => { mine[verb] = next; })),
        type && valueInput(`${name}: value`, part, action, wanted, item.value, (next) => alter((mine) => { mine.value = next; })),
        cross(`Remove ${name.toLowerCase()}`, () => change((target) => { target[list].splice(index, 1); }))),
      list === "rules" && h("div", { className: "logic-row" }, h("span", {}, "or say"),
        entry(`${name}: refusal`, item.otherwise, (next) => change((target) => { target.rules[index].otherwise = next; }), { placeholder: "why it was refused" })));
    };

    const subjects = [...sources(part, action, "text"), ...["number", "yesno", "list", "counts", "answers", "ratings"].flatMap((type) => sources(part, action, type))];
    const typeOfRef = (value) => (value.from === "caller" ? "text" : value.from === "memory" ? typeOfMemory(value.name)
      : { person: "text" }[action.asks.find((ask) => ask.name === value.name)?.type] ?? action.asks.find((ask) => ask.name === value.name)?.type);
    const ruleAbout = (rule) => ({
      ref: refOf(rule.what), type: typeOfRef(rule.what), options: subjects,
      set: { ref: (mine, next) => { mine.what = fromRef(next); }, type: (mine) => typeOfRef(mine.what) },
    });
    const stepAbout = (step) => ({
      ref: step.memory, type: typeOfMemory(step.memory), options: part.memory.map((item) => [item.name, item.name]),
      set: { ref: (mine, next) => { mine.memory = next; }, type: (mine) => typeOfMemory(mine.memory) },
    });
    const blank = { from: "fixed", value: "" };
    const more = (list, text, item) => action[list].length < logic.MAX_ITEMS
      && button(text, () => change((target) => { target[list].push(structuredClone(item)); }), { className: "button small ghost" });

    return h("details", {
      className: "logic-action", open: !folded.has(key),
      ontoggle: (event) => (event.target.open ? folded.delete(key) : folded.add(key)),
    }, h("summary", {}, arm, troubles > 0 && h("span", { className: "bad" }, ` · ${troubles} to finish`)),
    h("div", { className: "logic-row" }, h("span", {}, "Who may do it?"),
      pick(`Who may ${arm}`, Object.entries(logic.WHO), action.who, (who) => change((target) => { target.who = who; }))),
    h("h4", {}, "It asks for"), action.asks.map(askRow), more("asks", "+ Question", { name: "", type: "text" }),
    h("h4", {}, "Only if"),
    action.rules.map((rule, index) => line(rule, index, "rules", logic.TESTS, "is", ruleAbout, `Rule ${index + 1} of ${arm}`)),
    more("rules", "+ Rule", { what: { from: "memory", name: "" }, is: "", value: blank, otherwise: "" }),
    h("h4", {}, "Then"),
    part.memory.length
      ? [action.steps.map((step, index) => line(step, index, "steps", logic.CHANGES, "do", stepAbout, `Change ${index + 1} of ${arm}`)),
        more("steps", "+ Change", { do: "", memory: "", value: blank })]
      : h("p", { className: "panel-note" }, "Add something to remember first."));
  };

  return h("section", { className: "logic-form" },
    [...part.actions.values()].some((action) => action.who === "owner") && [h("h3", {}, "Who sets it up"),
      h("div", { className: "logic-row" }, pick("Who sets it up", [["", "somebody not on the drawing"],
        ...design.actors.map((actor) => [actor.id, actor.label || actor.id])], part.setUpBy, (actor) => update((next) => { next.setUpBy = actor; }))),
      h("p", { className: "panel-note" }, "In a run this person puts the part in place. On a network it is whoever deploys it.")],
    h("h3", {}, "What it remembers"), part.memory.map(memoryRow),
    button("+ Something to remember", () => update((next) => { next.memory.push({ name: "", type: "number", start: 0 }); }), { className: "button small ghost" }),
    h("p", { className: "panel-note" }, "Anyone can read this. Never put a secret in it."),
    h("h3", {}, "What each action does"), [...part.actions].map(actionCard),
    problems.length > 0
      ? h("div", { className: "notice" }, h("p", {}, "Left to do before it can run:"), h("ul", {}, problems.map(({ text }) => h("li", {}, text))))
      : h("p", { className: "good" }, "This part is ready to run."));
}

// A new name for something remembered or asked, everywhere it is used.
function renameIn(part, from, old, name) {
  if (!old) return;
  const move = (value) => { if (value?.from === from && value.name === old) value.name = name; };
  for (const action of part.actions.values()) {
    for (const item of [...action.rules, ...action.steps]) {
      [item.what, item.key, item.value].forEach(move);
      if (from === "memory" && item.memory === old) item.memory = name;
    }
  }
}
