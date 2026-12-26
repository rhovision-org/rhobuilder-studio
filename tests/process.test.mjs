import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import * as model from "../src/design-model.js";
import { ORDERS, callOf, createRun, pick, runAll, starters, step, story, tryEveryOrder } from "../src/process.js";

const load = (name) => model.normalize(JSON.parse(readFileSync(new URL(`../data/${name}.json`, import.meta.url), "utf8")));
const kinds = (run) => run.trace.map((event) => event.kind);

// person -> part -> record, the shape people draw first
function small({ capacity } = {}) {
  const design = model.emptyDesign();
  model.addActor(design, "voter");
  model.addNew(design, "ballot");
  model.addResource(design, "votes");
  if (capacity) design.resources[0].capacity = capacity;
  const [voter, ballot, votes] = ["voter", "ballot", "votes"].map((id) => model.nodesOf(design).find((node) => node.id === id));
  model.connect(design, voter, ballot, "vote");
  model.connect(design, ballot, votes, "adds");
  return design;
}

test("look then take promises one seat twice, whoever goes first", () => {
  for (const order of ["together", "reversed"]) {
    const run = runAll(createRun(load("faulty-booking")), order);
    assert.equal(run.outcome, "problem");
    assert.equal(run.records.slot.holders.length, 2);
    assert.match(story(run), /^Oops!/);
    const firstTake = kinds(run).indexOf("change");
    assert.equal(kinds(run).slice(0, firstTake).filter((kind) => kind === "look").length, 2);
  }
});

test("one after another hides the defect, and trying every order finds it", () => {
  const design = load("faulty-booking");
  const lucky = runAll(createRun(design), "solo");
  assert.equal(lucky.outcome, "ok");
  const search = tryEveryOrder(createRun(design));
  assert.ok(search.picks);
  assert.match(story(lucky, search), /In another order it goes wrong/);
  const replayed = search.picks.reduce((run, index) => step(run, index), createRun(design));
  assert.equal(replayed.problems[0].record, "slot");
});

test("the owner rule repairs the same graph in every order", () => {
  const fixed = load("faulty-booking");
  model.guardResource(fixed, "slot");
  for (const design of [fixed, load("safe-booking")]) {
    const search = tryEveryOrder(createRun(design));
    assert.equal(search.complete, true);
    assert.equal(search.picks, null);
    for (const order of Object.keys(ORDERS)) {
      const run = runAll(createRun(design), order);
      assert.equal(run.outcome, "ok");
      assert.equal(run.records.slot.holders.length, 1);
    }
  }
});

test("side by side, a join and a refusal: one ticket, one refund, in every order", () => {
  const design = load("ticket-sale");
  assert.equal(tryEveryOrder(createRun(design, { double: true })).picks, null);
  const run = runAll(createRun(design, { double: true }));
  assert.equal(run.outcome, "ok");
  const at = (edge) => run.trace.filter((event) => event.edge === edge).map((event) => event.person);
  assert.deepEqual(at("ready"), ["buyer#1"]);
  assert.deepEqual(at("sorry"), ["buyer#2"]);
});

test("a record everybody may change loses a change without the rule and none with it", () => {
  const design = small();
  assert.match(runAll(createRun(design, { double: true })).problems[0].text, /The change by voter 1 is lost/);
  assert.equal(runAll(createRun(design)).outcome, "ok");
  model.guardResource(design, "votes");
  const run = runAll(createRun(design, { double: true }));
  assert.equal(run.outcome, "ok");
  assert.equal(run.records.votes.version, 2);
});

test("a part's own answer decides whether the process goes on", () => {
  const start = createRun(small());
  assert.deepEqual(callOf(start), { person: "voter", actor: "voter", component: "ballot", action: "vote" });
  const refused = step(start, 0, { ok: false, reason: "voting is closed", source: "test" });
  assert.equal(refused.done, true);
  assert.equal(refused.last.source, "test");
  assert.match(refused.last.text, /voting is closed/);
  assert.equal(refused.records.votes.version, 0);
  const allowed = step(start, 0, { ok: true, before: 0, after: 1 });
  assert.equal(allowed.last.after, 1);
  assert.equal(allowed.done, false);
  assert.equal(start.step, 0, "a step never changes the run it starts from");
});

test("somebody who waits for a message does not start, and a reply does not start them again", () => {
  const design = model.emptyDesign();
  for (const name of ["asker", "helper"]) model.addActor(design, name);
  const node = (id) => model.nodesOf(design).find((item) => item.id === id);
  model.connect(design, node("asker"), node("helper"), "asks");
  assert.deepEqual(starters(design), ["asker"]);
  model.connect(design, node("helper"), node("asker"), "answers");
  const run = runAll(createRun(design));
  assert.equal(run.done, true);
  assert.ok(run.step <= 4);
});

test("a loop, an empty design and a join that never fills all come to an end", () => {
  assert.equal(createRun(model.emptyDesign()).outcome, "empty");
  assert.match(story(createRun(model.emptyDesign())), /Connect a person/);

  const design = small();
  const node = (id) => model.nodesOf(design).find((item) => item.id === id);
  model.connect(design, node("ballot"), node("ballot"), "again");
  model.addStep(design, "join");
  model.addStep(design, "effect");
  model.connect(design, node("ballot"), node("wait-for-all"), "done");
  model.connect(design, node("step"), node("wait-for-all"), "never");
  const run = runAll(createRun(design));
  assert.equal(run.outcome, "stuck");
  assert.match(story(run), /never got everything it waits for/);
});

test("permissions carry nothing, and an out-of-range pick changes nothing", () => {
  const run = runAll(createRun(load("safe-booking")));
  assert.ok(!run.visited.includes("provider-authority"));
  assert.equal(step(run, 0), run);
  const start = createRun(load("safe-booking"));
  assert.equal(step(start, 99), start);
  assert.equal(pick(start, "together"), 0);
});

test("the design says how many people come, unless the run says otherwise", () => {
  const design = model.emptyDesign();
  model.addActor(design, "voter");
  model.addNew(design, "ballot");
  model.connect(design, ...["voter", "ballot"].map((id) => model.nodesOf(design).find((node) => node.id === id)), "vote");
  const people = (options) => Object.keys(createRun(design, options).people);
  assert.deepEqual(people(), ["voter"]);
  design.actors[0].people = 3;
  assert.deepEqual(people(), ["voter#1", "voter#2", "voter#3"]);
  assert.deepEqual(people({ double: false }), ["voter"]);
  design.actors[0].people = 1e9;
  assert.equal(people().length, model.MAX_CROWD);
  design.actors[0].people = "many";
  assert.deepEqual(people(), ["voter"]);
});
