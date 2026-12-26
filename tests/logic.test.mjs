// The generated Rholang is judged by running it on rholo's interpreter, the
// same build the page uses, not by looking at its text.
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import * as model from "../src/design-model.js";
import { loadEngine } from "../src/engine.js";
import * as logic from "../src/logic.js";
import { callOf, createRun, step } from "../src/process.js";
import { SETTER, startRun } from "../src/runner.js";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url));
const registryText = read("data/primitives.json").toString();
const engine = await loadEngine(read("engine/engine.wasm"));
const interpreter = read("runner/pkg/runner_bg.wasm");
const voting = () => model.normalize(JSON.parse(read("data/voting.json")));

const filesOf = (design) => {
  const report = engine(JSON.stringify(design), registryText);
  assert.equal(report.ok, true, JSON.stringify(report));
  return report.files;
};
const start = (design) => {
  for (const { id } of design.components) assert.deepEqual(logic.problemsOf(design, id), []);
  return startRun(design, filesOf(design), interpreter);
};

const fixed = (value) => ({ from: "fixed", value });
const memory = (name) => ({ from: "memory", name });
const ask = (name) => ({ from: "ask", name });
const caller = { from: "caller" };

// A design with one new part that has exactly this logic.
function part(remembers, actions) {
  const design = voting();
  const vote = design.components[0];
  model.remove(design, "component:trust");
  model.setArms(design, vote, Object.keys(actions));
  design.studio.logic = {
    vote: { memory: remembers, actions: Object.fromEntries(Object.entries(actions).map(([arm, action]) => [arm, { who: "anyone", asks: [], rules: [], steps: [], ...action }])) },
  };
  return design;
}

test("the voting example runs: one vote each, only while it is open", async () => {
  const run = await start(voting());
  assert.deepEqual(run.parts, ["vote", "trust"]);
  const act = (person, action, choice) => run.act({ person, component: "vote", action, inputs: { choice } });
  for (const person of ["member 1", "organiser 2", SETTER]) {
    assert.equal((await act(person, "close")).reason, "only the person who set this up can do that");
  }

  const first = await act("member 1", "cast", "park");
  assert.deepEqual(first.before, { open: true, tally: {}, voters: [], votes: {} });
  assert.deepEqual(first.after, { open: true, tally: { park: 1 }, voters: ["member 1"], votes: { "member 1": "park" } });
  assert.deepEqual([first.ok, first.reason, first.actor], [true, null, "member"]);

  const again = await act("member 1", "cast", "pool");
  assert.deepEqual([again.ok, again.reason], [false, "you have already voted"]);
  assert.deepEqual(again.after, first.after, "a refusal changes nothing");

  assert.deepEqual((await act("member 2", "cast", "park")).after.tally, { park: 2 });
  assert.equal((await act("organiser 1", "close")).ok, true, "the drawing says the organiser sets it up");
  assert.equal((await act("organiser 1", "cast", "park")).reason, "the vote is not open");
});

test("two requests sent together cannot both take the last place", async () => {
  const run = await start(part([{ name: "guests", type: "list" }], {
    join: { rules: [{ what: memory("guests"), is: "fewer", value: fixed(1), otherwise: "full" }], steps: [{ do: "put", memory: "guests", value: caller }] },
  }));
  const both = await Promise.all(["member 1", "member 2"].map((person) => run.act({ person, component: "vote", action: "join" })));
  assert.deepEqual(both.map(({ ok }) => ok).sort(), [false, true]);
  assert.equal((await run.memory("vote")).guests.length, 1);
});

test("two requests inside one deploy are still taken one at a time", async () => {
  const { default: init, Runner } = await import("../runner/pkg/runner.js");
  await init({ module_or_path: interpreter });
  const world = await Runner.create();
  const design = part([{ name: "guests", type: "list" }, { name: "taken", type: "number", start: 0 }], {
    join: { rules: [{ what: memory("taken"), is: "atMost", value: fixed(0), otherwise: "full" }], steps: [{ do: "add", memory: "taken", value: fixed(1) }] },
  });
  const files = logic.withLogic(design, filesOf(design)).files;
  const deploy = async (term) => JSON.parse(await world.deploy(term, "a"));
  const [{ list: [uri] }] = (await deploy(files["contracts/src/30_vote.rho"])).replies;
  const { replies } = await deploy(`new rl(\`rho:registry:lookup\`), id(\`rho:rchain:deployerId\`), out(\`rho:rchain:deployId\`), c in {
    rl!(\`${uri}\`, *c) | for (part <- c) { part!("join", *id, [], *out) | part!("join", *id, [], *out) | part!("join", *id, [], *out) } }`);
  assert.deepEqual(replies.map((reply) => reply.tuple[0]).sort(), [false, false, true]);
});

test("every kind of memory, test and change does what its words say", async () => {
  const run = await start(part([
    { name: "stock left", type: "number", start: 5 }, { name: "title", type: "text", start: "é “new”" },
    { name: "on", type: "yesno", start: true }, { name: "members", type: "list" }, { name: "owed", type: "counts" },
  ], {
    take: { asks: [{ name: "how many", type: "number" }], steps: [{ do: "subtract", memory: "stock left", value: ask("how many") }, { do: "add", memory: "owed", key: caller, value: ask("how many") }] },
    name: { asks: [{ name: "title", type: "text" }], rules: [{ what: memory("title"), is: "isNot", value: ask("title"), otherwise: "same" }], steps: [{ do: "set", memory: "title", value: ask("title") }] },
    invite: { who: "owner", asks: [{ name: "who", type: "person" }], steps: [{ do: "put", memory: "members", value: ask("who") }] },
    leave: { rules: [{ what: memory("members"), is: "has", value: caller, otherwise: "" }], steps: [{ do: "take", memory: "members", value: caller }] },
    twice: { steps: [{ do: "add", memory: "stock left", value: fixed(1) }, { do: "add", memory: "stock left", value: memory("stock left") }] },
    pay: { asks: [{ name: "much", type: "number" }], rules: [{ what: memory("owed"), key: caller, is: "atLeast", value: ask("much"), otherwise: "too much" }], steps: [{ do: "subtract", memory: "owed", key: caller, value: ask("much") }] },
    toggle: { asks: [{ name: "to", type: "yesno" }], steps: [{ do: "set", memory: "on", value: ask("to") }, { do: "set", memory: "owed", key: fixed("x"), value: fixed(9) }] },
  }));
  const act = (action, inputs, person = "member 1") => run.act({ person, component: "vote", action, inputs });
  const took = await act("take", { "how many": 3 });
  assert.deepEqual([took.after["stock left"], took.after.owed], [2, { "member 1": 3 }]);
  const short = await act("take", { "how many": 3 });
  assert.deepEqual([short.ok, short.reason, short.after], [false, "there is not enough stock left", took.after]);
  assert.equal((await act("take", { "how many": -1 })).reason, "how many cannot be below zero");
  assert.equal((await act("name", { title: "é “new”" })).reason, "same");
  assert.equal((await act("name", { title: "b \\ // c" })).after.title, "b \\ // c");
  assert.equal((await act("leave", {}, "member 2")).reason, "not allowed: it must be that members contains the person asking");
  assert.equal((await act("invite", { who: "member 2" })).ok, false);
  assert.deepEqual((await act("invite", { who: "member 2" }, SETTER)).after.members, ["member 2"]);
  assert.deepEqual((await act("leave", {}, "member 2")).after.members, []);
  assert.equal((await act("twice")).after["stock left"], 6, "each change sees the one before it");
  assert.equal((await act("pay", { much: 4 })).reason, "too much");
  assert.deepEqual((await act("pay", { much: 1 })).after.owed, { "member 1": 2 });
  const off = await act("toggle", { to: false });
  assert.deepEqual([off.after.on, off.after.owed.x], [false, 9]);
  await assert.rejects(act("name", { title: 'a", "b' }), /without a double quote/);
  assert.equal(await act("nothing"), null);
});

test("the contract refuses callers who go around the page", async () => {
  const { default: init, Runner } = await import("../runner/pkg/runner.js");
  await init({ module_or_path: interpreter });
  const world = await Runner.create();
  const design = voting();
  const { files } = logic.withLogic(design, filesOf(design));
  const deploy = async (term, person) => JSON.parse(await world.deploy(term, person));
  const [{ list: [uri] }] = (await deploy(files["contracts/src/30_vote.rho"], SETTER)).replies;
  const send = async (message, person = "x") => (await deploy(
    `new rl(\`rho:registry:lookup\`), id(\`rho:rchain:deployerId\`), out(\`rho:rchain:deployId\`), c in { rl!(\`${uri}\`, *c) | for (part <- c) { ${message} } }`, person)).replies;
  const refused = async (message, reason, person) => assert.deepEqual((await send(message, person))[0].tuple, [false, reason], message);
  const before = await send('part!("get", *out)');
  await refused(`part!("close", "${world.address(SETTER)}", [], *out)`, "no identity");
  await refused('part!("close", Nil, [], *out)', "no identity");
  await refused('part!("close", *id, [], *out)', "only the person who set this up can do that");
  await refused('part!("close", *id, [1], *out)', "unknown action, or the wrong kind of answers", SETTER);
  await refused('part!("cast", *id, [1], *out)', "unknown action, or the wrong kind of answers");
  await refused('part!("steal", *id, [], *out)', "unknown action, or the wrong kind of answers");
  assert.deepEqual(await send('part!("set", {}, *out)'), [], "the scaffold's open set call is gone");
  assert.deepEqual(await send('part!("get", *out)'), before);
  assert.deepEqual((await send('part!("health", *out)'))[0].tuple, [true, "ready"]);
});

test("the largest action allowed still fits the interpreter's parser", async () => {
  const most = (make) => Array.from({ length: logic.MAX_ITEMS }, (_, index) => make(index));
  const run = await start(part([{ name: "n", type: "counts" }], {
    fill: { steps: [{ do: "set", memory: "n", key: caller, value: fixed(20) }] },
    big: {
      who: "owner", asks: most((index) => ({ name: `a${index}`, type: "number" })),
      rules: most((index) => ({ what: ask(`a${index}`), is: "atMost", value: fixed(1), otherwise: "no" })),
      steps: most((index) => ({ do: "subtract", memory: "n", key: caller, value: ask(`a${index}`) })),
    },
  }));
  await run.act({ person: SETTER, component: "vote", action: "fill" });
  const event = await run.act({ person: SETTER, component: "vote", action: "big", inputs: Object.fromEntries(most((index) => [`a${index}`, 1])) });
  assert.deepEqual([event.ok, event.after], [true, { n: { [SETTER]: 20 - logic.MAX_ITEMS } }]);
});

test("unfinished logic is explained and keeps rhobuilder's scaffold", () => {
  const design = part([{ name: "n", type: "number", start: -1 }, { name: "n", type: "text" }, { name: "q\"", type: "zzz" }], {
    a: {}, b: { rules: [{ what: memory("gone"), is: "is", value: fixed(1) }], steps: [{ do: "add", memory: "n", value: ask("gone") }, { do: "add", memory: "n", value: fixed("two") }] },
  });
  const said = logic.problemsOf(design, "vote").map(({ text }) => text);
  for (const words of ["“n” needs a starting value", "Two things to remember are", "double quote", "“a” does not change anything yet", "Rule 1 of “b” is about something", "Change 1 of “b” uses “gone”", "Change 2 of “b” needs a number"]) {
    assert.ok(said.some((line) => line.includes(words)), `${words}\n${said.join("\n")}`);
  }
  const files = filesOf(design);
  assert.deepEqual(logic.withLogic(design, files), { files, written: new Map() });
  assert.throws(() => logic.rholangOf(design, "vote", "Vote"), /not finished/);
});

test("logic from a damaged or hostile link is read safely", () => {
  for (const bad of [null, 3, [], {}, { memory: 3, actions: [] }, { memory: [null, { name: {} }], actions: { cast: { asks: "x", rules: [{}], steps: [{ do: "constructor", memory: "__proto__" }] } } }]) {
    const design = voting();
    design.studio.logic = { vote: bad };
    const problems = logic.problemsOf(design, "vote");
    if (logic.logicOf(design, "vote")) assert.ok(problems.length);
  }
  const quoted = voting();
  quoted.studio.logic.vote.actions.cast.rules[0].otherwise = '")) | state!("gone';
  assert.match(logic.problemsOf(quoted, "vote")[0].text, /double quote/);
});

test("reading and saving logic changes nothing", () => {
  const design = voting();
  const before = structuredClone(design.studio.logic);
  logic.saveLogic(design, "vote", logic.logicOf(design, "vote"));
  design.studio.logic.vote.memory = design.studio.logic.vote.memory.map((item) => (item.start === undefined ? { name: item.name, type: item.type } : item));
  assert.deepEqual(design.studio.logic, before);
  assert.equal(logic.sayRule(logic.logicOf(design, "vote"), before.vote.actions.cast, before.vote.actions.cast.rules[1]), "voters does not contain the person asking");
});

test("the person who sets a part up follows a new name, and is forgotten with that person", () => {
  const design = voting();
  model.rename(design, "actor:organiser", "Village clerk");
  assert.equal(logic.logicOf(design, "vote").setUpBy, "village-clerk");
  model.remove(design, "actor:village-clerk");
  assert.equal(logic.logicOf(design, "vote").setUpBy, "");
});

test("on the graph, whoever is passed the work asks as themselves", () => {
  const design = voting();
  design.graph.edges = [
    { id: "a", from: "member", to: "organiser", verb: "tells" }, { id: "b", from: "organiser", to: "vote", verb: "close" },
  ];
  const run = step(createRun(design, { double: false }));
  assert.deepEqual(callOf(run), { person: "organiser", actor: "organiser", component: "vote", action: "close" });
});

test("anyone rates anyone, a group like a person, only in their own name", async () => {
  const design = voting();
  const run = await start(design);
  const trust = logic.trustOf(design, () => true);
  assert.deepEqual(trust, {
    ratings: { component: "trust", memory: "ratings", action: "rate", whom: "whom", much: "how much, 0 to 5" },
    votes: { component: "vote", memory: "votes" },
  });
  const rate = (person, whom, much) => run.act({ person, component: "trust", action: "rate", inputs: { whom, "how much, 0 to 5": much } });
  const vote = await run.act({ person: "garden-group 1", component: "vote", action: "cast", inputs: { choice: "park" } });
  await rate("member 1", "garden-group 1", 4);
  await rate("garden-group 1", "member 2", 3);
  const { after: { ratings } } = await rate("member 1", "garden-group 1", 2);
  assert.deepEqual(ratings, { "member 1": { "garden-group 1": 2 }, "garden-group 1": { "member 2": 3 } });
  assert.equal((await rate("member 1", "member 1", 5)).reason, "you cannot rate yourself");
  assert.equal((await rate("member 1", "member 2", 6)).reason, "a rating goes from 0 to 5");
  assert.deepEqual((await run.memory("trust")).ratings, ratings, "a refusal changes nothing");
  assert.deepEqual(await run.memory("vote"), vote.after, "ratings never reach the vote");
});

test("trust can be added to any design", async () => {
  const design = voting();
  model.remove(design, "component:trust");
  design.studio.logic.vote.memory.pop();
  design.studio.logic.vote.actions.cast.steps.pop();
  assert.equal(logic.trustOf(design, () => true), null);
  assert.equal(logic.addTrust(design), "component:trust");
  assert.equal(logic.trustOf(design, () => true).votes, null);
  assert.deepEqual((await start(design)).parts, ["vote", "trust"]);
});

test("a rule can ask about somebody's answer or your own rating", async () => {
  const run = await start(part([{ name: "said", type: "answers" }, { name: "stars", type: "ratings" }], {
    say: { asks: [{ name: "what", type: "text" }], rules: [{ what: memory("said"), key: caller, is: "is", value: fixed("no"), otherwise: "already said" }], steps: [{ do: "set", memory: "said", key: caller, value: ask("what") }] },
    first: { steps: [{ do: "set", memory: "said", key: caller, value: fixed("no") }] },
    star: { asks: [{ name: "who", type: "person" }], rules: [{ what: memory("stars"), key: ask("who"), is: "atMost", value: fixed(0), otherwise: "once only" }], steps: [{ do: "set", memory: "stars", key: ask("who"), value: fixed(1) }] },
  }));
  const act = (person, action, inputs) => run.act({ person, component: "vote", action, inputs });
  assert.equal((await act("member 1", "say", { what: "yes" })).ok, false, "nothing said yet is not “no”");
  await act("member 1", "first");
  assert.equal((await act("member 1", "say", { what: "yes" })).ok, true);
  assert.equal((await act("member 1", "say", { what: "yes" })).reason, "already said");
  assert.equal((await act("member 1", "star", { who: "member 2" })).ok, true);
  assert.equal((await act("member 1", "star", { who: "member 2" })).reason, "once only");
  assert.equal((await act("organiser 1", "star", { who: "member 2" })).ok, true, "each one's ratings are their own");
});
