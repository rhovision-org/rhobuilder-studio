// The whole drawing as one app, judged by running it on rholo's interpreter.
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { notesOfApp, problemsOfApp, rholangOfApp } from "../src/app-contract.js";
import { startApp } from "../src/app-run.js";
import * as model from "../src/design-model.js";
import { createRun, mapOf, runAll, tryEveryOrder } from "../src/process.js";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url));
const registry = JSON.parse(read("data/primitives.json"));
const interpreter = read("runner/pkg/runner_bg.wasm");
const load = (name) => model.normalize(JSON.parse(read(`data/${name}.json`)));
const start = (design) => {
  assert.deepEqual(problemsOfApp(design, registry), []);
  return startApp(design, registry, interpreter);
};
const steps = (item) => item.log.map(([id, ok]) => (ok ? id : `${id}!`));
const buyer = { person: "buyer 1", role: "buyer" };
const approver = { person: "approver 1", role: "approver" };
const supplier = { person: "supplier 1", role: "supplier" };

// Draw a process from lines like ["from", "to", { ...edge }]. Names say the kind: "p-" a person, "r-" a record.
function draw(lines, kinds = {}) {
  const design = model.emptyDesign();
  for (const id of new Set(lines.flatMap(([from, to]) => [from, to]))) {
    if (id.startsWith("p-")) design.actors.push({ id, capabilities: [] });
    else if (id.startsWith("r-")) design.resources.push({ id, owner: "app", stateCell: "s", lifecycle: [], ...kinds[id] });
    else design.graph.vertices.push({ id, owner: "app", kind: kinds[id] ?? "effect" });
  }
  design.graph.edges = lines.map(([from, to, more], index) => ({ id: `${from}>${to}${more?.n ?? ""}`, from, to, verb: `v${index}`, kind: "call", ...more }));
  return model.normalize(design);
}

test("purchase: a small order needs nobody's yes, and every answer decides the way", async () => {
  const app = await start(load("purchase"));
  assert.deepEqual(await app.start({ ...buyer, inputs: { item: "pens", amount: 100 } }), { ok: true, reason: null, number: 1 });
  let [item] = await app.cases();
  assert.deepEqual(steps(item), ["buyer", "asks", "small", "orders"]);
  assert.deepEqual(Object.keys(item.open), ["supplier"]);
  assert.equal((await app.look("budget")).left, 400);
  await app.act({ ...supplier, number: 1, inputs: { "can deliver": true } });
  [item] = await app.cases();
  assert.deepEqual(steps(item).slice(-3), ["replies", "can", "sent"]);
  assert.deepEqual([item.open, item.off], [{}, false]);
});

test("purchase: going back asks the same buyer again, and calling off gives the money back", async () => {
  const app = await start(load("purchase"));
  await app.start({ ...buyer, inputs: { item: "desk", amount: 300 } });
  assert.match((await app.act({ person: "buyer 2", role: "approver", number: 1, inputs: { approved: true } })).reason, /somebody else/);
  assert.match((await app.act({ ...supplier, number: 1, inputs: { "can deliver": true } })).reason, /nothing to do/);
  await app.act({ ...approver, number: 1, inputs: { approved: false } });
  assert.match((await app.act({ person: "buyer 2", role: "buyer", number: 1, inputs: { item: "desk", amount: 1 } })).reason, /somebody else/);
  assert.equal((await app.act({ ...buyer, number: 1, inputs: { item: "desk", amount: 200 } })).ok, true);
  assert.match((await app.act({ person: "approver 2", role: "approver", number: 1, inputs: { approved: true } })).reason, /somebody else/, "the same approver stays with the case");
  await app.act({ ...approver, number: 1, inputs: { approved: true } });
  assert.equal((await app.look("budget")).left, 300);
  await app.act({ ...supplier, number: 1, inputs: { "can deliver": false } });
  const [item] = await app.cases();
  assert.deepEqual(steps(item).slice(-3), ["replies", "cannot", "give-back"]);
  assert.equal(item.off, true);
  assert.equal((await app.look("budget")).left, 500);
});

test("purchase: too late only after the time is up, and a part's refusal stops the case", async () => {
  const app = await start(load("purchase"));
  await app.start({ ...buyer, inputs: { item: "bike", amount: 400 } });
  const late = { person: "buyer 2", role: "approver", number: 1 };
  app.wait(9);
  assert.match((await app.late(late)).reason, /still time/);
  app.wait(1);
  assert.equal((await app.late(late)).ok, true);
  assert.match((await app.act({ ...approver, number: 1, inputs: { approved: true } })).reason, /nothing to do/);
  await app.start({ ...buyer, inputs: { item: "car", amount: 900 } });
  await app.act({ ...approver, number: 2, inputs: { approved: true } });
  const [first, second] = await app.cases();
  assert.deepEqual([first.off, steps(first).at(-1)], [true, "no-answer"]);
  assert.deepEqual([second.off, steps(second).at(-1), second.log.at(-1)[2]], [true, "yes!", "there is not enough left"]);
  assert.equal((await app.look("budget")).left, 500);
});

test("answers of the wrong kind begin nothing", async () => {
  const app = await start(load("purchase"));
  assert.match((await app.start({ ...buyer, inputs: { item: "pens", amount: -5 } })).reason, /below zero/);
  await assert.rejects(app.start({ ...buyer, inputs: { item: "pens" } }), /whole number/);
  assert.deepEqual(await app.cases(), []);
});

test("the older examples run as apps too", async () => {
  const ticket = await start(load("ticket-sale"));
  for (const person of ["buyer 1", "buyer 2"]) await ticket.start({ person, role: "buyer" });
  const [got, sorry] = await ticket.cases();
  assert.ok(steps(got).includes("ready") && !steps(got).includes("sorry"));
  assert.ok(steps(sorry).includes("sorry") && !steps(sorry).includes("ready"));
  assert.equal(await ticket.look("seat"), 1);
  assert.match(notesOfApp(load("ticket-sale"), registry)[0], /Says yes to everything.*payments/);

  // Even the drawing without an owner rule: the app always checks and takes in one step.
  const booking = await start(load("faulty-booking"));
  for (const role of booking.starts) await booking.start({ person: `${role} 1`, role });
  assert.equal(await booking.look("slot"), 1);

  const vote = await start(load("voting"));
  for (const person of ["neighbour 1", "neighbour 1", "neighbour 2"]) await vote.start({ person, role: "neighbour", inputs: { choice: "tea" } });
  assert.deepEqual((await vote.look("vote")).tally, { tea: 2 });
  assert.deepEqual((await vote.cases()).map(({ off }) => off), [false, true, false]);
});

test("a join waits for two people of one case; first to come takes one and lets the other go", async () => {
  const lines = [["p-a", "meet"], ["p-b", "meet"], ["meet", "end"]];
  const both = await start(draw(lines, { meet: "join" }));
  await both.start({ person: "p-a 1", role: "p-a" });
  let [item] = await both.cases();
  assert.deepEqual([Object.keys(item.open), steps(item).includes("meet>end")], [["p-b"], false]);
  await both.act({ person: "p-b 1", role: "p-b", number: 1 });
  [item] = await both.cases();
  assert.ok(steps(item).includes("meet>end"));

  const either = await start(draw(lines, { meet: "first" }));
  await either.start({ person: "p-b 1", role: "p-b" });
  [item] = await either.cases();
  assert.deepEqual(item.open, {});
  assert.equal(steps(item).filter((id) => id === "meet>end").length, 1);
  assert.equal((await either.act({ person: "p-a 1", role: "p-a", number: 1 })).ok, false);

  // Two ways inside the process: the second arrival stops.
  const race = await start(draw([["p-a", "x"], ["p-a", "y"], ["x", "meet"], ["y", "meet"], ["meet", "end"]], { meet: "first" }));
  await race.start({ person: "p-a 1", role: "p-a" });
  [item] = await race.cases();
  assert.equal(steps(item).filter((id) => id === "meet>end").length, 1);
  assert.equal(steps(item).filter((id) => id.endsWith("!")).length, 1);
});

test("undoing runs backwards, and gives a place in a record back", async () => {
  const design = draw([["p-a", "one"], ["one", "r-seat"], ["one", "two"], ["two", "off"],
    ["one", "r-seat", { kind: "undo", n: 2 }], ["two", "one", { kind: "undo" }]], { off: "stop", "r-seat": { capacity: 1 } });
  model.guardResource(design, "r-seat");
  const app = await start(design);
  for (const person of ["p-a 1", "p-a 2"]) await app.start({ person, role: "p-a" });
  for (const item of await app.cases()) assert.deepEqual(steps(item).slice(-3), ["two>off", "two>one", "one>r-seat2"]);
  assert.equal(await app.look("r-seat"), 0);

  // The model on the graph tells the same story, in every order.
  const run = createRun(design, { double: true });
  assert.equal(tryEveryOrder(run).picks, null);
  const after = runAll(run, "solo");
  assert.equal(after.records["r-seat"].holders.length, 0);
  assert.deepEqual(after.trace.filter(({ kind }) => kind === "undo").map(({ edge }) => edge), ["two>one", "one>r-seat2", "two>one", "one>r-seat2"]);
});

test("the model takes one way out of a decision, and stops going round", () => {
  const design = load("purchase");
  const search = tryEveryOrder(createRun(design, { registry }));
  assert.deepEqual([search.picks, search.complete], [null, true]);
  const run = runAll(createRun(design, { registry }));
  assert.equal(run.done, true);
  assert.ok(run.step < 30);
  const { starters, news } = mapOf(design, registry);
  assert.deepEqual(starters, ["buyer"]);
  assert.deepEqual([...news], ["sent"]);
});

test("a reply in a chain of people is only heard, however it is drawn", () => {
  const design = draw([["p-c", "p-b"], ["p-a", "p-b"], ["p-b", "p-c"], ["p-b", "p-a"]]);
  assert.deepEqual(mapOf(design).starters, ["p-c"], "nothing says who begins, so the first one drawn does");
  design.actors.find(({ id }) => id === "p-a").begins = true;
  design.actors.find(({ id }) => id === "p-c").begins = false;
  const { starters, news } = mapOf(design);
  assert.deepEqual(starters, ["p-a"]);
  assert.deepEqual([...news].sort(), ["p-b>p-a", "p-c>p-b"]);
});

test("what is missing is said before anything runs", () => {
  const said = (change) => {
    const design = load("purchase");
    change(design, (id) => design.graph.edges.find((edge) => edge.id === id));
    const problems = problemsOfApp(design, registry);
    if (problems.length) assert.throws(() => rholangOfApp(design, registry));
    return problems.map(({ text }) => text).join("\n");
  };
  assert.match(said((_, edge) => { delete edge("small").when; }), /exactly one connection for “otherwise”/);
  assert.match(said((_, edge) => { edge("small").when.ask = "colour"; }), /“colour”, which nobody is asked/);
  assert.match(said((_, edge) => { edge("small").when.value = "lots"; }), /not finished/);
  assert.match(said((_, edge) => { edge("asks").asks.pop(); }), /needs “amount”, which nobody is asked/);
  assert.match(said((_, edge) => { edge("orders").verb = "x"; edge("yes").verb = "steal"; }), /cannot “steal”/);
  assert.match(said((_, edge) => { edge("no-answer").wait = 0; }), /how many blocks/);
  assert.match(said((_, edge) => { edge("answers").asks[0].name = 'a"b'; }), /double quote/);
  assert.match(said((design) => { model.connect(design, { id: "deliver", type: "vertex" }, { id: "budget", type: "component" }, "reserve"); }), /^(?!.*circle)/s);
  assert.match(problemsOfApp(draw([["p-a", "x"], ["x", "y"], ["y", "x", { kind: "again" }]]), registry)[0].text, /never stop/);
  assert.match(problemsOfApp(model.emptyDesign(), registry)[0].text, /Nobody does anything/);
});

test("names from the drawing cannot break out of the contract", async () => {
  const design = draw([["p-a", "x"], ["x", "p-a", { verb: 'done" | Nil //' }]]);
  design.app.name = "two\nlines */ // new x in {";
  design.graph.vertices.find(({ id }) => id === "x").label = 'he said "hi"\nNil }';
  const app = await start(design);
  await app.start({ person: "p-a 1", role: "p-a" });
  assert.deepEqual(steps((await app.cases())[0]), ["p-a", "p-a>x", "x>p-a"]);
});

test("joining a box back to one before it means doing it again, and to itself, undoing it", () => {
  const design = draw([["p-a", "x"], ["x", "y"]]);
  const node = (id) => model.nodesOf(design).find((item) => item.id === id);
  const kind = (id) => design.graph.edges.find((edge) => edge.id === id).kind;
  assert.equal(kind(model.connect(design, node("y"), node("x"), "retry")), "again");
  assert.equal(model.connect(design, node("x"), node("x"), "undo"), null);
  model.addNew(design, "part");
  const undo = model.connect(design, node("part"), node("part"), "undo");
  assert.equal(kind(undo), "undo");
  model.setMode(design, "x>y", "late");
  assert.equal(design.graph.edges.find((edge) => edge.id === "x>y").wait, 10);
  model.setMode(design, "x>y", "send");
  assert.deepEqual([kind("x>y"), "wait" in design.graph.edges.find((edge) => edge.id === "x>y")], ["call", false]);
});
