import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { ridePlan, reconcile, updateOwner } from "../src/cooperation.js";

const plan = ridePlan(JSON.parse(readFileSync(new URL("../data/cooperation/design.json", import.meta.url))));
const ops = plan.operations;

// Independent finite-state oracle: 0 absent, 1 incomplete receipt, 2 executed, 3 finalized.
// Build the owner observations without calling the production writer or snapshot helper.
function entry(intent, state, attempt = 1) {
  if (state === 1) return { receipt: null, finality: null };
  const deployId = intent.operationId + "/attempt/" + attempt;
  const blockId = intent.genesis + "/block/" + deployId;
  return {
    receipt: { intent: structuredClone(intent), attempt, deployId, blockId },
    finality: state === 3 ? {
      genesis: intent.genesis, shard: intent.shard, contract: intent.contract,
      interactionId: intent.interactionId, operationId: intent.operationId,
      deployId, blockId, outcome: "model-finalized-success",
    } : null,
  };
}

function inventory(states) {
  const ledgers = Object.fromEntries(Object.keys(plan.networks).map(name => [name, {}]));
  for (const [i, intent] of ops.entries()) {
    if (states[i]) ledgers[intent.network][intent.operationId] = entry(intent, states[i]);
  }
  return ledgers;
}

function oracle(states) {
  const first = states.findIndex(state => state !== 3);
  if (first === -1) return { status: "closed", next: null, count: ops.length };
  if (states.slice(first + 1).some(state => state !== 0))
    return { status: "conflict", next: null, count: first + Number(states[first] === 2) };
  return {
    status: ["ready", "pending-receipt", "pending-finality"][states[first]],
    next: states[first] === 0 ? ops[first].kind : null,
    count: first + Number(states[first] === 2),
  };
}

test("all 4096 six-record observation states agree with the independent prefix oracle", async () => {
  assert.equal(ops.length, 6);
  let closed = 0;
  let cases = 0;
  for (let n = 0; n < 4 ** ops.length; n++) {
    const states = ops.map((_, i) => Math.floor(n / 4 ** i) % 4);
    const ledgers = inventory(states);
    const before = JSON.stringify(ledgers);
    const actual = await reconcile(plan, (network, id, challenge) => ({
      network, ...plan.networks[network], interactionId: id, challenge,
      entries: structuredClone(ledgers[network]),
    }));
    const wanted = oracle(states);
    const label = states.join("");
    assert.equal(actual.status, wanted.status, label);
    assert.equal(actual.next?.kind ?? null, wanted.next, label);
    assert.equal(actual.records.length, wanted.count, label);
    assert.equal(JSON.stringify(ledgers), before, label);
    if (actual.status === "closed") closed++;
    cases++;
  }
  assert.equal(cases, 4096);
  assert.equal(closed, 1);
});

test("each of the six logical operations preserves its original receipt across retry and finalization", () => {
  for (const [i, intent] of ops.entries()) {
    const ledgers = inventory(ops.map((_, j) => j < i ? 3 : 0));
    const network = intent.network;
    const submit = (entries, attempt) => updateOwner(plan, network, entries, intent.actor,
      { action: "submit", intent, attempt });
    const first = submit(ledgers[network], 7);
    assert.deepEqual(first[intent.operationId], entry(intent, 2, 7));
    for (const attempt of [1, 7, 8, 999]) assert.deepEqual(submit(first, attempt), first);
    const final = updateOwner(plan, network, first, "model-owner", { action: "finalize", intent });
    assert.deepEqual(final[intent.operationId], entry(intent, 3, 7));
    assert.deepEqual(submit(final, 42), final);
    assert.deepEqual(updateOwner(plan, network, final, "model-owner",
      { action: "finalize", intent }), final);
  }
});


test("cross-owner observation conflict withholds advancement and closure", async () => {
  // Need is finalized, the foreign offer is not finalized, and acceptance is present.
  // The synthetic observations isolate read-side semantics; no live network is involved.
  const inspect = states => {
    const ledgers = inventory(states);
    return reconcile(plan, (network, id, challenge) => ({
      network, ...plan.networks[network], interactionId: id, challenge,
      entries: structuredClone(ledgers[network]),
    }));
  };
  for (const offer of [0, 1, 2]) {
    const result = await inspect([3, offer, 2, 0, 0, 0]);
    assert.equal(result.status, "conflict");
    assert.equal(result.next, null);
  }
  // A later coherent inventory can be readable; it is not proof of historical order.
  const recovered = await inspect([3, 3, 2, 0, 0, 0]);
  assert.equal(recovered.status, "pending-finality");
  assert.equal(recovered.next, null);
});
