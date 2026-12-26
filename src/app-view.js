// "Try the app": the whole drawing running as one contract, with a to-do list
// for each person. The contract decides everything; this only shows what it
// says and sends what people answer. `page` is the little it needs from the
// rest of the page:
//   design(), registry()   what is drawn now
//   show(light)            light the drawing: { visited, last } or null
//   goTo({ key }), download(name, text)

import { notesOfApp, problemsOfApp, rholangOfApp } from "./app-contract.js";
import { startApp } from "./app-run.js";
import { ASK_TYPES } from "./logic.js";
import { labelOf, mapOf } from "./process.js";

const PACE = 650;

export function createAppView(section, h, page) {
  let app = null; // the running app
  let turn = 0; // a newer start or an edit makes older answers void
  let busy = false;
  let cases = [];
  let memory = [];
  let shown = 0; // the case whose path is on the drawing
  let map = null;
  let line = ""; // the last thing said
  let bad = false;
  const typed = {}; // answers being typed, kept across redraws

  const button = (text, onclick, props = {}) => h("button", { type: "button", className: "button small", onclick, disabled: busy, ...props }, text);
  const title = (id) => (map.nodes.has(id) ? labelOf(map.nodes.get(id)) : id);
  // "buyer 1" is shown as "Buyer 1".
  const personName = (name) => {
    const person = app.people.find((item) => item.name === name);
    return person ? `${title(person.actor)}${name.slice(person.actor.length)}` : name;
  };
  const edges = () => new Map(page.design().graph.edges.map((edge) => [edge.id, edge]));
  const say = (value) => (value === null || value === undefined ? "nothing"
    : typeof value === "boolean" ? (value ? "yes" : "no")
      : Array.isArray(value) ? value.map(say).join(", ") || "nothing"
        : typeof value === "object" ? Object.entries(value).map(([key, item]) => `${personName(key)} ${say(item)}`).join(", ") || "nothing"
          : personName(String(value)));

  // One full stop, unless the last name already ends the sentence.
  const sentence = (...step) => words(...step).replace(/([?!…])\.$/, "$1");

  function words(item, [id, ok, why], edge = edges().get(id)) {
    if (why === "acts") return `${personName(item.who[id] ?? id)} has answered.`;
    if (!edge) return id;
    const to = title(edge.to);
    const verb = edge.verb && edge.verb !== "uses" ? `“${edge.verb}”` : "";
    if (edge.kind === "undo") return ok ? `Undone: ${verb || "what was done"} (${to}).` : `Could not undo ${verb} (${to}): ${why}.`;
    if (!ok) return why === "somebody else was first" ? `${to}: ${why}.` : `${to} says no: ${why}.`;
    if (edge.kind === "late") return `${title(edge.from)} took too long: ${verb || "no answer"}.`;
    if (map.nodes.get(edge.to)?.type === "actor") return `${to} ${map.news.has(edge.id) ? "hears" : "is asked"} ${verb || "about it"}.`;
    return `${verb ? `${verb}: ` : ""}${to}.`;
  }

  const light = (item, upTo = item.log.length) => {
    const steps = item.log.slice(0, upTo).filter(([, , why]) => why !== "acts");
    const [id, ok] = steps.at(-1) ?? [];
    const edge = edges().get(id);
    page.show({ text: line, bad, visited: steps.map(([edgeId]) => edgeId), last: edge ? { edge: id, to: edge.to, ok, name: item.who[item.log[0]?.[0]] ?? "" } : null });
  };

  const wait = (time) => new Promise((resolve) => { setTimeout(resolve, time); });

  // Ask the contract how things are, then play what is new on the drawing.
  async function refresh(mine, number) {
    const before = cases.find((item) => item.number === number)?.log.length ?? 0;
    const fresh = await app.cases();
    const holds = await Promise.all(page.design().components.concat(page.design().resources).map(async ({ id }) => [id, await app.look(id)]));
    if (mine !== turn) return;
    cases = fresh;
    memory = holds.filter(([, value]) => value !== null);
    const item = cases.find((entry) => entry.number === number);
    if (!item) return;
    shown = number;
    for (let at = before + 1; at <= item.log.length; at += 1) {
      if (item.log[at - 1][2] === "acts") continue;
      line = sentence(item, item.log[at - 1]);
      bad = !item.log[at - 1][1];
      light(item, at);
      const status = section.querySelector(".app-line");
      if (status) status.textContent = line;
      await wait(PACE);
      if (mine !== turn) return;
    }
  }

  // One thing at a time: `send` talks to the contract and resolves to its answer.
  async function doing(send, number) {
    if (busy) return;
    const mine = turn;
    busy = true;
    render();
    try {
      const answer = await send();
      if (mine !== turn) return;
      if (answer && !answer.ok) {
        line = `The app says no: ${answer.reason}.`;
        bad = true;
      } else await refresh(mine, answer?.number ?? number);
    } catch (error) {
      if (mine !== turn) return;
      line = error.message;
      bad = true;
    }
    if (mine !== turn) return;
    busy = false;
    render();
  }

  async function begin() {
    stop();
    const mine = turn;
    busy = true;
    line = "Setting up the app…";
    render();
    try {
      map = mapOf(page.design(), page.registry());
      const next = await startApp(page.design(), page.registry());
      if (mine !== turn) return;
      app = next;
      busy = false;
      line = "The app is ready. Somebody can begin.";
      await refresh(mine, 0);
    } catch (error) {
      if (mine !== turn) return;
      busy = false;
      app = null;
      line = `The app could not start: ${error.message}`;
      bad = true;
    }
    render();
  }

  function stop() {
    turn += 1;
    if (app || shown) page.show(null);
    app = null;
    busy = false;
    bad = false;
    cases = [];
    memory = [];
    shown = 0;
    line = "";
  }

  // ── Drawing it ───────────────────────────────────────────────────────────

  function question(ask, key) {
    const label = `${ask.name} (${ASK_TYPES[ask.type]})`;
    const keep = (event) => { typed[key] = event.target.value; };
    if (ask.type === "yesno" || ask.type === "person") {
      const options = ask.type === "yesno" ? [["yes", "yes"], ["no", "no"]] : app.people.map(({ name }) => [name, personName(name)]);
      typed[key] = options.some(([value]) => value === typed[key]) ? typed[key] : options[0]?.[0];
      return h("label", {}, label, h("select", { onchange: keep }, options.map(([value, text]) => new Option(text, value, false, value === typed[key]))));
    }
    return h("label", {}, label, h("input", { type: ask.type === "number" ? "number" : "text", min: 0, step: 1, required: true, value: typed[key] ?? "", oninput: keep,
      ...(ask.type === "text" && { pattern: '[^"]*', title: "Words without a double quote" }) }));
  }

  function task(person, number, heading, send) {
    const asks = app.questions[person.actor];
    const keyOf = (ask) => `${person.name}/${number}/${ask.name}/${ask.type}`;
    return h("form", { className: "task", onsubmit: (event) => {
      event.preventDefault();
      const read = { number: Number, yesno: (value) => value === "yes" };
      const inputs = Object.fromEntries(asks.map((ask) => [ask.name, read[ask.type]?.(typed[keyOf(ask)]) ?? typed[keyOf(ask)]]));
      doing(() => send(inputs), number || undefined);
    } }, h("p", {}, heading), asks.map((ask) => question(ask, keyOf(ask))),
    h("button", { type: "submit", className: "button small primary", disabled: busy }, number ? "Answer" : "Begin"));
  }

  function personCard(person) {
    const role = person.actor;
    const mine = cases.filter((item) => !item.off && role in item.open && (item.who[role] ?? person.name) === person.name);
    const what = (item) => {
      const asked = item.log.map(([id]) => edges().get(id)).filter((edge) => edge?.to === role).at(-1);
      return `Case ${item.number}: ${asked?.verb && asked.verb !== "uses" ? asked.verb : "your turn"}`;
    };
    const heard = cases.flatMap((item) => item.log.filter(([id]) => map.news.has(id) && edges().get(id)?.to === role && (item.who[role] ?? person.name) === person.name)
      .map(([id]) => `Case ${item.number}: ${edges().get(id).verb || "done"}`)).slice(-3);
    const begins = app.starts.includes(role);
    return h("div", { className: "person-card" },
      h("h3", {}, personName(person.name)),
      mine.map((item) => task(person, item.number, what(item), (inputs) => app.act({ person: person.name, role, number: item.number, inputs }))),
      begins && !mine.length && task(person, 0, "Start something new", (inputs) => app.start({ person: person.name, role, inputs })),
      !begins && !mine.length && h("p", { className: "muted" }, "Nothing to do now."),
      heard.length > 0 && h("ul", {}, heard.map((text) => h("li", {}, text))));
  }

  // People who are waited for and have a time limit.
  const limits = (item) => Object.entries(item.open).flatMap(([role, since]) => {
    const waits = (map.late.get(role) ?? []).map((edge) => edge.wait);
    return waits.length ? [{ role, left: since + Math.min(...waits) - app.block() }] : [];
  });

  function caseCard(item) {
    const waiting = Object.keys(item.open).map(title);
    const state = item.off ? "called off" : waiting.length ? `waits for ${waiting.join(" and ")}` : "finished";
    const facts = Object.entries(item.data).map(([name, value]) => `${name}: ${say(value)}`).join(" · ");
    return h("li", { className: `case${item.number === shown ? " shown" : ""}` },
      h("button", { type: "button", className: "text-button", onclick: () => { shown = item.number; line = sentence(item, item.log.at(-1)); bad = !item.log.at(-1)[1]; light(item); render(); } }, `Case ${item.number}: ${state}`),
      facts && h("small", {}, facts),
      limits(item).map(({ role, left }) => (left > 0 ? h("small", {}, `${title(role)} has ${left} block${left === 1 ? "" : "s"} left.`)
        : button(`Say that ${title(role)} is too late`, () => doing(() => app.late({ person: app.people[0].name, role, number: item.number }), item.number)))),
      item.number === shown && h("ol", { className: "trace" }, item.log.map((step) => h("li", { className: step[1] ? "" : "refused" }, sentence(item, step)))));
  }

  function render() {
    const at = [...section.querySelectorAll("input, select, button")].indexOf(document.activeElement);
    const problems = problemsOfApp(page.design(), page.registry());
    const slug = page.design().app.slug || "app";
    const head = h("div", { className: "panel-head" },
      h("div", {}, h("h2", {}, "Try the app"),
        h("p", { className: "panel-note" }, "The whole drawing runs as one contract, on rholo's own interpreter in this page. It is not on a network: nothing is paid, signed or sent.")),
      h("div", { className: "add-row" },
        problems.length === 0 && button(app ? "Start over" : "Start the app", begin, { className: `button${app ? "" : " primary"}` }),
        problems.length === 0 && h("button", { type: "button", className: "button", onclick: () => page.download(`${slug}.rho`, rholangOfApp(page.design(), page.registry())) }, "Download the app")));
    const body = [];
    if (problems.length) {
      body.push(h("p", {}, "Before it can run:"), h("ul", { className: "check-list" }, problems.map(({ text, key }) =>
        h("li", {}, key ? h("button", { type: "button", className: "text-button", onclick: () => page.goTo({ key }) }, text) : text))));
    } else {
      body.push(...notesOfApp(page.design(), page.registry()).map((text) => h("p", { className: "panel-note" }, text)));
      if (line) body.push(h("p", { className: `app-line${bad ? " bad" : ""}`, role: "status" }, line));
    }
    if (app) {
      const timed = [...map.late.values()].some((list) => list.length);
      body.push(h("div", { className: "people" }, app.people.filter(({ name, actor }) => app.active.includes(actor) && (app.starts.includes(actor) || name.endsWith(" 1"))).map(personCard)),
        h("div", { className: "app-facts" },
          h("div", {}, h("h3", {}, "What is going on"), cases.length ? h("ul", { className: "cases" }, [...cases].reverse().map(caseCard)) : h("p", { className: "muted" }, "Nothing yet.")),
          h("div", {},
            memory.length > 0 && h("div", {}, h("h3", {}, "What the app remembers"), h("ul", { className: "cards" }, memory.map(([id, value]) => h("li", { className: "card record" },
              h("strong", {}, title(id)), typeof value === "object" && !Array.isArray(value)
                ? Object.entries(value).map(([name, item]) => h("span", {}, `${name}: ${say(item)}`)) : h("span", {}, recordText(id, value)))))),
            timed && h("div", {}, h("h3", {}, `Time: block ${app.block()}`), button("Let 5 blocks go by", () => { app.wait(5); render(); })))));
    }
    section.replaceChildren(head, ...body.filter(Boolean));
    if (at >= 0) [...section.querySelectorAll("input, select, button")][at]?.focus({ preventScroll: true });
  }

  function recordText(id, value) {
    const places = Number(map.nodes.get(id)?.item.capacity);
    return places > 0 ? `${value} of ${places} taken` : `changed ${value} time${value === 1 ? "" : "s"}`;
  }

  return { render, stop };
}
