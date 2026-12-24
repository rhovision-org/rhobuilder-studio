// "Try the app": the whole drawing running as one contract, with a to-do list
// for each person. The contract decides everything; this only shows what it
// says and sends what people answer. `page` is the little it needs from the
// rest of the page:
//   design(), registry()   what is drawn now
//   show(light)            light the drawing: { visited, last } or null
//   goTo({ key }), download(name, text), copy(text, message), saved { get, set }
//   link(extra)            a link to the drawing, with more after it
//
// The app runs in this page, for trying it out, or on a test network, for
// people at different computers. Then app.me is the person in this browser.

import { notesOfApp, problemsOfApp, rholangOfApp } from "./app-contract.js";
import { isAddress, isApp, openApp, putApp } from "./app-net.js";
import { startApp } from "./app-run.js";
import { ASK_TYPES } from "./logic.js";
import { TESTNET, connect, newSecret } from "./network.js";
import { labelOf, mapOf } from "./process.js";

const PACE = 650;
const LOOK_AGAIN = 8000; // how often the network is asked for news
const SECRET_KEY = "vrb-test-key";
const FUNDED_KEY = "vrb-testnet-funded";
const APPS_KEY = "vrb-testnet-apps";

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
  let asking = false; // about to put the app on the network
  let link = ""; // where others open the running app
  let timer = null;
  const typed = {}; // answers being typed, kept across redraws

  const button = (text, onclick, props = {}) => h("button", { type: "button", className: "button small", onclick, disabled: busy, ...props }, text);
  const title = (id) => (map.nodes.has(id) ? labelOf(map.nodes.get(id)) : id);
  // "buyer 1" is shown as "Buyer 1". On a network a person is an address, and `role` is what they do here.
  const personName = (name, role) => {
    if (app.me && isAddress(name)) {
      const part = role ?? Object.keys(app.named).find((id) => app.named[id].includes(name))
        ?? cases.flatMap((item) => Object.entries(item.who)).find(([, who]) => who === name)?.[0];
      const who = name === app.me ? "you" : `${name.slice(0, 6)}…${name.slice(-4)}`;
      return part ? `${title(part)} (${who})` : who;
    }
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
    if (why === "acts") return `${personName(item.who[id] ?? id, id)} has answered.`;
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
    page.show({ text: line, bad, visited: steps.map(([edgeId]) => edgeId), last: edge ? { edge: id, to: edge.to, ok, name: app.me ? "app" : item.who[item.log[0]?.[0]] ?? "" } : null });
  };

  const wait = (time) => new Promise((resolve) => { setTimeout(resolve, time); });

  // Ask the contract how things are, then play what is new on the drawing.
  async function refresh(mine, number) {
    const known = new Map(cases.map((item) => [item.number, item.log.length]));
    const fresh = await app.read();
    if (mine !== turn) return;
    if (!fresh) throw new Error(`The app is not on the ${app.chain.net.name}. Perhaps it is still on its way: try the link again in a minute.`);
    cases = fresh.cases;
    memory = fresh.holds;
    // Without a number: the case where somebody else did something.
    number ??= cases.findLast((item) => item.log.length !== known.get(item.number))?.number;
    const before = known.get(number) ?? 0;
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
      } else {
        if (app.me) line = "Done.";
        bad = false;
        await refresh(mine, answer?.number ?? number);
      }
    } catch (error) {
      if (mine !== turn) return;
      line = error.message;
      bad = true;
    }
    if (mine !== turn) return;
    busy = false;
    render();
  }

  // ── On a network ─────────────────────────────────────────────────────────

  const progress = (text) => {
    line = text;
    const status = section.querySelector(".app-line");
    if (status) status.textContent = text;
  };

  // The key is made here and stays here. It holds test money only.
  function secret() {
    const kept = page.saved.get(SECRET_KEY);
    if (kept) return kept;
    const made = newSecret();
    page.saved.set(SECRET_KEY, made);
    return made;
  }

  const myApps = () => {
    try { return JSON.parse(page.saved.get(APPS_KEY)) ?? []; } catch { return []; }
  };

  // Put the drawing on the network, or open an app that is already there.
  async function onNetwork(there) {
    stop();
    const mine = turn;
    busy = true;
    line = `Asking the ${TESTNET.name}…`;
    render();
    const say = (text) => { if (mine === turn) progress(text); };
    try {
      map = mapOf(page.design(), page.registry());
      const chain = await connect({ secret: secret() });
      // Whether this key ever got test money on this chain.
      chain.purse = { empty: () => page.saved.get(FUNDED_KEY) !== chain.genesis, fill: () => page.saved.set(FUNDED_KEY, chain.genesis) };
      if (mine !== turn) return;
      if (there && !chain.genesis.startsWith(there.chain)) throw new Error(`The ${TESTNET.name} was started afresh since this app was put there, so the app is gone. Whoever has the drawing can put it there again.`);
      const design = structuredClone(page.design());
      const { uri, index } = there ?? await putApp(chain, design, page.registry(), say);
      const where = await page.link(`&app=${uri}&index=${index}&chain=${chain.genesis.slice(0, 16)}`, design);
      if (!there) {
        const entry = { name: design.app.name || "An app", at: new Date().toISOString(), link: where };
        page.saved.set(APPS_KEY, JSON.stringify([entry, ...myApps()].slice(0, 8)));
      }
      if (mine !== turn) return;
      app = await openApp(chain, { uri, index }, design, page.registry(), say);
      link = where;
      await refresh(mine, 0);
      if (mine !== turn) return;
      line = there ? "This app is on the testnet. You are using the real one." : "The app is on the testnet. Send the link to the people who will use it.";
      timer = setInterval(news, LOOK_AGAIN);
    } catch (error) {
      if (mine !== turn) return;
      app = null;
      line = error.message;
      bad = true;
    }
    busy = false;
    render();
  }

  // Other people act too. Look for that now and then, while somebody is looking at the page.
  let looking = false;
  async function news() {
    if (busy || looking || document.hidden) return;
    const mine = turn;
    looking = true;
    const now = () => JSON.stringify([cases, memory, app.named, app.number]);
    const before = now();
    try {
      await refresh(mine);
      if (mine === turn && !busy && now() !== before) render();
    } catch (error) {
      if (mine === turn && !busy) progress(error.message);
    }
    looking = false;
  }

  function networkOffer() {
    return h("div", { className: "network-box" },
      h("h3", {}, "Put it on the testnet?"),
      h("ul", {},
        h("li", {}, `People can then use this app together, each from their own computer. It goes to the ${TESTNET.name} (${new URL(TESTNET.url).host}), and it cannot be taken back or changed there.`),
        h("li", {}, "Anybody can read everything that is written in it. Do not use real names, secrets or anything private."),
        h("li", {}, "It is paid with free test money, which is worth nothing. This browser makes its own test key for that and keeps it. You need no wallet."),
        h("li", {}, "The testnet is for trying things out. It can be wiped at any time, and nobody has reviewed this app.")),
      h("div", { className: "add-row" },
        button("Put it there", () => { asking = false; onNetwork(); }, { className: "button primary" }),
        button("Not now", () => { asking = false; render(); }, { className: "button" })));
  }

  function networkBox() {
    const others = app.roles.filter((role) => !app.starts.includes(role) && app.active.includes(role));
    const mineToName = app.owner === app.me;
    const copyAddress = button("Copy my address", () => page.copy(app.me, "Address copied."));
    const add = (role, address) => doing(async () => {
      if (!isAddress(address)) throw new Error("That is not an address. It begins with 1111. The other person finds it on their page, under “Copy my address”.");
      const answer = await app.name({ role, address });
      if (answer.ok) typed[`name/${role}`] = "";
      return answer;
    });
    return h("div", { className: "network-box" },
      h("div", { className: "add-row" },
        h("strong", {}, "On the testnet"),
        button("Copy the link for others", () => page.copy(link, "Link copied. Whoever opens it uses this same app.")), copyAddress),
      h("p", { className: "panel-note" }, `Your address here: ${app.me}`),
      others.length > 0 && h("div", {}, h("h3", {}, "Who may do what"),
        h("p", { className: "panel-note" }, mineToName ? "Ask people for their address, and give each part to somebody. A part once given cannot be taken away."
          : "Whoever put the app here gives out the parts. To get one, send them your address."),
        h("ul", { className: "parts" }, others.map((role) => h("li", {}, h("strong", {}, title(role)), " ",
          h("span", {}, (app.named[role] ?? []).map((name) => (name === app.me ? "you" : `${name.slice(0, 6)}…${name.slice(-4)}`)).join(", ") || "nobody yet"),
          mineToName && h("form", { className: "add-row", onsubmit: (event) => { event.preventDefault(); add(role, (typed[`name/${role}`] ?? "").trim()); } },
            h("input", { type: "text", placeholder: "their address, 1111…", "aria-label": `Address of a ${title(role)}`, value: typed[`name/${role}`] ?? "", oninput: (event) => { typed[`name/${role}`] = event.target.value; } }),
            h("button", { type: "submit", className: "button small", disabled: busy }, "Give"),
            !(app.named[role] ?? []).includes(app.me) && button("I do this myself", () => add(role, app.me))))))));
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
    clearInterval(timer);
    asking = false;
    link = "";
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
    if (ask.type === "yesno" || (ask.type === "person" && !app.me)) {
      const options = ask.type === "yesno" ? [["yes", "yes"], ["no", "no"]] : app.people.map(({ name }) => [name, personName(name)]);
      typed[key] = options.some(([value]) => value === typed[key]) ? typed[key] : options[0]?.[0];
      return h("label", {}, label, h("select", { onchange: keep }, options.map(([value, text]) => new Option(text, value, false, value === typed[key]))));
    }
    return h("label", {}, label, h("input", { type: ask.type === "number" ? "number" : "text", min: 0, step: 1, required: true, value: typed[key] ?? "", oninput: keep,
      ...(ask.type === "person" && { placeholder: "their address, 1111…" }), ...(ask.type === "text" && { pattern: '[^"]*', title: "Words without a double quote" }) }));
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
      h("h3", {}, personName(person.name, role)),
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
        : button(`Say that ${title(role)} is too late`, () => doing(() => app.late({ person: app.people[0]?.name, role, number: item.number }), item.number)))),
      item.number === shown && h("ol", { className: "trace" }, item.log.map((step) => h("li", { className: step[1] ? "" : "refused" }, sentence(item, step)))));
  }

  function render() {
    const at = [...section.querySelectorAll("input, select, button")].indexOf(document.activeElement);
    const problems = problemsOfApp(page.design(), page.registry());
    const slug = page.design().app.slug || "app";
    const head = h("div", { className: "panel-head" },
      h("div", {}, h("h2", {}, app?.me ? "The app on the testnet" : "Try the app"),
        h("p", { className: "panel-note" }, app?.me ? "This is the real app, on a public test network. What you do here others see, and it is paid with test money that is worth nothing."
          : "The whole drawing runs as one contract, on rholo's own interpreter in this page. That is not a network: nothing is paid, signed or sent, until you put it on the testnet.")),
      h("div", { className: "add-row" },
        problems.length === 0 && button(app?.me ? "Try it in this page" : app ? "Start over" : "Start the app", begin, { className: `button${app ? "" : " primary"}` }),
        problems.length === 0 && !app?.me && button("Put it on the testnet", () => { asking = true; render(); section.querySelector(".network-box")?.scrollIntoView({ block: "nearest" }); }, { className: "button" }),
        problems.length === 0 && h("button", { type: "button", className: "button", onclick: () => page.download(`${slug}.rho`, rholangOfApp(page.design(), page.registry())) }, "Download the app")));
    const body = [];
    if (problems.length) {
      body.push(h("p", {}, "Before it can run:"), h("ul", { className: "check-list" }, problems.map(({ text, key }) =>
        h("li", {}, key ? h("button", { type: "button", className: "text-button", onclick: () => page.goTo({ key }) }, text) : text))));
    } else {
      body.push(...notesOfApp(page.design(), page.registry()).map((text) => h("p", { className: "panel-note" }, text)));
      if (line) body.push(h("p", { className: `app-line${bad ? " bad" : ""}`, role: "status" }, line));
    }
    if (asking && !problems.length) body.push(networkOffer());
    if (app?.me) body.push(networkBox());
    if (app) {
      const timed = [...map.late.values()].some((list) => list.length);
      body.push(h("div", { className: "people" }, app.people.filter(({ name, actor }) => app.active.includes(actor) && (app.me || app.starts.includes(actor) || name.endsWith(" 1"))).map(personCard)),
        h("div", { className: "app-facts" },
          h("div", {}, h("h3", {}, "What is going on"), cases.length ? h("ul", { className: "cases" }, [...cases].reverse().map(caseCard)) : h("p", { className: "muted" }, "Nothing yet.")),
          h("div", {},
            memory.length > 0 && h("div", {}, h("h3", {}, "What the app remembers"), h("ul", { className: "cards" }, memory.map(([id, value]) => h("li", { className: "card record" },
              h("strong", {}, title(id)), typeof value === "object" && !Array.isArray(value)
                ? Object.entries(value).map(([name, item]) => h("span", {}, `${name}: ${say(item)}`)) : h("span", {}, recordText(id, value)))))),
            timed && h("div", {}, h("h3", {}, `Time: block ${app.block()}`), app.me ? h("p", { className: "panel-note" }, "On the testnet a new block comes only when somebody, anybody, does something there.") : button("Let 5 blocks go by", () => { app.wait(5); render(); })))));
    }
    const apps = app?.me ? [] : myApps();
    if (apps.length) {
      body.push(h("div", { className: "my-apps" }, h("h3", {}, "Put on the testnet from this browser"),
        h("ul", {}, apps.map(({ name, at, link: href }) => h("li", {}, h("a", { href }, name), h("small", {}, ` ${new Date(at).toLocaleString()}`))))));
    }
    section.replaceChildren(head, ...body.filter(Boolean));
    if (at >= 0) [...section.querySelectorAll("input, select, button")][at]?.focus({ preventScroll: true });
  }

  function recordText(id, value) {
    const places = Number(map.nodes.get(id)?.item.capacity);
    return places > 0 ? `${value} of ${places} taken` : `changed ${value} time${value === 1 ? "" : "s"}`;
  }

  /** Open an app somebody put on the network, from the end of a link: "&app=…&index=…&chain=…". */
  function open(extra) {
    const wanted = new URLSearchParams(extra);
    const there = { uri: wanted.get("app"), index: wanted.get("index"), chain: wanted.get("chain") ?? "" };
    if (!isApp(there) || !/^[0-9a-f]{16}$/.test(there.chain)) throw new Error("It is damaged or cut short.");
    section.scrollIntoView({ block: "start" });
    return onNetwork(there);
  }

  return { render, stop, open };
}
