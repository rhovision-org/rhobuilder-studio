import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import * as model from "../src/design-model.js";
import { loadEngine } from "../src/engine.js";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url));
const registryText = read("data/primitives.json").toString();
const registry = JSON.parse(registryText);
const engine = await loadEngine(read("engine/engine.wasm"));
const check = (design) => engine(JSON.stringify(design), registryText);
const primitive = (id) => registry.primitives.find((item) => item.id === id);
const fails = (report) => [...report.validation.checks, ...report.reuse.checks].filter((item) => item.status === "fail");

// A design made only with the editor's own operations.
function votingApp() {
  const design = model.emptyDesign();
  Object.assign(design.app, { name: "Village vote", slug: "village-vote", summary: "Neighbours vote on a shared budget." });
  design.uniqueValue = "One vote per household.";
  model.addActor(design, "Neighbour");
  model.addReuse(design, primitive("rcash.transfer-book"));
  model.addResource(design, "ballot box");
  const vote = model.find(design, model.addNew(design, "vote"));
  Object.assign(vote, { whyUnique: "No block counts households.", noRegisteredAlternative: ["rgen.identity-directory"] });
  model.setArms(design, vote, ["open", "cast"]);
  const node = (id) => model.nodesOf(design, registry).find((item) => item.id === id);
  model.connect(design, node("neighbour"), node("vote"), "casts");
  model.connect(design, node("vote"), node("ballot-box"), "fills");
  model.addAcceptance(design);
  Object.assign(design.acceptance[0], { given: "an open vote", when: "a neighbour votes twice", then: "the second is refused", arms: ["vote.cast"] });
  return design;
}

test("a design made in the editor passes rhobuilder and produces its contracts", () => {
  const report = check(votingApp());
  assert.deepEqual(fails(report), []);
  assert.equal(report.ok, true);
  assert.deepEqual(Object.keys(report.files).filter((name) => name.endsWith(".rho")), [
    "contracts/src/00_root.rho", "contracts/src/10_ballot_box.rho", "contracts/src/20_transfer_book.rho", "contracts/src/30_vote.rho",
  ]);
  assert.match(report.files["contracts/src/30_vote.rho"], /contract Vote\(@"get", ret\)/);
});

test("a blank design is refused, and every problem has plain words and somewhere to go", () => {
  const report = check(model.emptyDesign());
  assert.equal(report.ok, false);
  assert.deepEqual(report.files, {});
  for (const problem of fails(report)) {
    const { text, target } = model.explain(problem);
    assert.notEqual(text, problem.detail);
    assert.ok(target, problem.detail);
  }
});

test("rebuilding something rholo has is refused until the existing block is used", () => {
  const design = votingApp();
  model.find(design, "component:vote").kind = "payments";
  const refused = check(design);
  assert.equal(refused.ok, false);
  assert.equal(refused.reuse.conflicts[0].component, "vote");
  model.reuseInstead(design, "vote", refused.reuse.conflicts[0].primitive);
  assert.deepEqual(design.acceptance[0], { ...design.acceptance[0], components: ["vote"], arms: [] });
  assert.equal(check(design).ok, true);
});

test("renaming and removing a part follow everything that points at it", () => {
  const design = votingApp();
  design.studio.layout["component:vote"] = { x: 1, y: 2 };
  const key = model.rename(design, "component:vote", "House Vote");
  assert.equal(key, "component:house-vote");
  assert.deepEqual(design.acceptance[0].arms, ["house-vote.cast"]);
  assert.deepEqual(design.graph.edges.map((edge) => [edge.from, edge.to]), [["neighbour", "house-vote"], ["house-vote", "ballot-box"]]);
  assert.deepEqual(design.studio.layout, { "component:house-vote": { x: 1, y: 2 } });
  assert.equal(check(design).ok, true);
  assert.equal(model.rename(design, key, "ballot box"), key, "a name in use is refused");

  model.remove(design, key);
  assert.deepEqual(design.graph.edges, []);
  assert.deepEqual(design.acceptance[0].arms, []);
  assert.deepEqual(fails(check(design)), []);
});

test("removing an action removes it from the tests, so the design stays valid", () => {
  const design = votingApp();
  model.setArms(design, model.find(design, "component:vote"), ["open"]);
  assert.deepEqual(design.acceptance[0].arms, []);
  assert.deepEqual(fails(check(design)), []);
});

test("opening a rhobuilder design keeps fields the editor does not know", () => {
  const booking = JSON.parse(read("data/booking.json"));
  booking.app.extra = { kept: true };
  const design = model.normalize(booking);
  assert.equal(design.app.extra.kept, true);
  assert.deepEqual(design.remedies, booking.remedies);
  assert.equal(check(design).ok, true);
  const ids = model.nodesOf(design, registry).map((node) => node.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(ids.includes("account"), "a shared rholo vertex is drawn");
  const positions = Object.values(model.positionsOf(design, registry));
  assert.equal(new Set(positions.map((at) => `${at.x},${at.y}`)).size, ids.length, "no two boxes share a place");
});

test("saved positions that are not numbers are ignored", () => {
  const design = model.normalize({ schema: model.SCHEMA, app: {}, studio: { layout: { "actor:a": { x: "<b>", y: 1 }, "actor:b": { x: 5, y: 6 } } } });
  assert.deepEqual(design.studio.layout, { "actor:b": { x: 5, y: 6 } });
});

test("the owner rule is written once and can be taken away", () => {
  const design = model.emptyDesign();
  model.addResource(design, "seat");
  assert.equal(model.raceGuard(design, "seat"), null);
  model.guardResource(design, "seat");
  model.guardResource(design, "seat");
  assert.equal(design.concurrency.length, 1);
  assert.ok(model.raceGuard(design, "seat"));
  model.unguardResource(design, "seat");
  assert.deepEqual(design.concurrency, []);
});

test("a part keeps its readable name and its own logic when it is renamed", () => {
  const design = model.emptyDesign();
  let key = model.addNew(design, "ballot");
  design.studio.logic = { ballot: { remembers: [] } };
  key = model.rename(design, key, "Village Ballot");
  assert.equal(key, "component:village-ballot");
  assert.equal(model.find(design, key).label, "Village Ballot");
  assert.deepEqual(Object.keys(design.studio.logic), ["village-ballot"]);
  model.remove(design, key);
  assert.deepEqual(design.studio.logic, {});
});

test("the engine answers unreadable input instead of trapping", () => {
  assert.match(engine("{", registryText).error, /invalid design JSON/);
  assert.match(engine('{"app":3}', registryText).error, /invalid design JSON/);
  assert.equal(check(votingApp()).ok, true);
});
