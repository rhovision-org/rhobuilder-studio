// The parts of a connection that the running app needs: what a person is asked,
// which way a decision goes, and how long to wait. Draws and edits only.

import { answersIn } from "./app-contract.js";
import { ASK_TYPES, MAX_ITEMS, TESTS } from "./logic.js";

const FRESH = { number: 0, text: "", yesno: true };

export function flowForm(design, registry, edge, from, h, edit) {
  const change = (make) => edit((next) => make(next.graph.edges.find((item) => item.id === edge.id)));
  const select = (label, options, value, onchange) => h("select", { "aria-label": label, onchange: (event) => onchange(event.target.value) },
    !options.some(([key]) => key === value) && new Option("choose…", "", true, true),
    options.map(([key, text]) => new Option(text, key, false, key === value)));

  if (edge.kind === "late") {
    return h("label", { className: "flow-row" }, "after", h("input", { type: "number", min: 1, step: 1, value: edge.wait ?? "", "aria-label": "Blocks to wait",
      onchange: (event) => change((item) => { item.wait = Number(event.target.value); }) }), "blocks");
  }
  if (["authority", "undo", "recovery"].includes(edge.kind)) return null;

  if (from.item?.kind === "decide") {
    const types = answersIn(design, registry);
    const when = edge.when ?? null;
    const type = types.get(when?.ask) === "person" ? "text" : types.get(when?.ask);
    const set = (patch) => change((item) => { item.when = { ...item.when, ...patch }; });
    const names = [["", "otherwise"], ...[...types.keys()].map((name) => [name, `if ${name}`])];
    if (when && !types.has(when.ask)) names.push([when.ask, `if ${when.ask} (nobody is asked)`]);
    return h("div", { className: "flow-row" },
      select("When to go this way", names, when?.ask ?? "", (name) => change((item) => {
        const kind = types.get(name) === "person" ? "text" : types.get(name);
        if (name) item.when = { ask: name, is: Object.keys(TESTS[kind])[0], value: FRESH[kind] };
        else delete item.when;
      })),
      when && type && select("Compare", Object.entries(TESTS[type]), when.is, (is) => set({ is })),
      when && type === "yesno" && select("Answer", [["yes", "yes"], ["no", "no"]], when.value ? "yes" : "no", (value) => set({ value: value === "yes" })),
      when && type && type !== "yesno" && h("input", { type: type === "number" ? "number" : "text", min: 0, step: 1, value: when.value ?? "", "aria-label": "Value",
        onchange: (event) => set({ value: type === "number" ? Number(event.target.value) : event.target.value }) }),
      types.size === 0 && h("small", {}, "Ask a person something first."));
  }

  if (from.type !== "actor") return null;
  const asks = edge.asks ?? [];
  return h("div", { className: "flow-asks" },
    asks.map((ask, index) => h("div", { className: "flow-row" }, "asks",
      h("input", { type: "text", value: ask.name, "aria-label": "Question", placeholder: "amount",
        onchange: (event) => change((item) => { item.asks[index].name = event.target.value.trim(); }) }),
      select("Kind of answer", Object.entries(ASK_TYPES), ask.type, (type) => change((item) => { item.asks[index].type = type; })),
      h("button", { type: "button", className: "button small ghost", "aria-label": `Remove the question ${ask.name}`,
        onclick: () => change((item) => { item.asks.splice(index, 1); if (!item.asks.length) delete item.asks; }) }, "×"))),
    asks.length < MAX_ITEMS && h("button", { type: "button", className: "text-button",
      onclick: () => change((item) => { (item.asks ??= []).push({ name: "", type: "text" }); }) }, "+ Ask something here"));
}
