import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startOwner, client } from "../scripts/cooperation/transport.mjs";
import { ridePlan, reconcile, snapshot, updateOwner } from "../src/cooperation.js";
import { replay } from "../scripts/cooperation/demo.mjs";

const load = name => JSON.parse(readFileSync(new URL("../data/cooperation/" + name, import.meta.url)));
const plan = ridePlan(load("design.json"));
const expected = load("expected-trace.json");
const [need, offer, acceptance, confirmation] = plan.operations;

function owners(count = 4) {
  const ledgers = { Playground: {}, Testnet: {} };
  function write(intent, action, actor = intent.actor, attempt = 1) {
    const owner = intent.network;
    ledgers[owner] = updateOwner(plan, owner, ledgers[owner], actor, { intent, action, attempt });
  }
  for (const op of plan.operations.slice(0, count)) {
    write(op, "submit");
    write(op, "finalize", "model-owner");
  }
  const read = (network, id, challenge) => snapshot(plan, network, structuredClone(ledgers[network]), challenge);
  return { ledgers, write, read };
}

test("uninterrupted and interrupted HTTP replays recover the same six owner records", async () => {
  const normal = await replay("normal");
  const lost = await replay("lostReply");
  assert.deepEqual(normal.records, lost.records);
  assert.deepEqual(lost.records.map(({ receipt }) => {
    const { kind, actor, network, operationId, referencedRecord } = receipt.intent;
    return { kind, actor, network, operationId, parent: referencedRecord?.operationId ?? null };
  }), expected);
  assert.equal(lost.status, "closed");
});

test("receipt recovery is read-only and remains pending until matching model finality", async () => {
  const { write, read, ledgers } = owners(3);
  write(confirmation, "submit");
  const before = structuredClone(ledgers);
  const a = await reconcile(plan, read);
  assert.equal(a.status, "pending-finality");
  assert.equal(a.next, null);
  assert.deepEqual(a, await reconcile(plan, read));
  assert.deepEqual(ledgers, before);
  write(confirmation, "submit", "Bob", 9);
  assert.deepEqual(ledgers, before);
  write(confirmation, "finalize", "model-owner");
  assert.equal((await reconcile(plan, read)).next.kind, "fulfillment");
});

test("wrong domain, actor, operation, payload and local predecessor are refused without effects", () => {
  const { write, ledgers } = owners(0);
  for (const intent of [
    { ...need, genesis: "reset" }, { ...need, interactionId: "another ride" },
    { ...need, network: "Testnet" }, { ...need, operationId: offer.operationId },
    { ...need, message: "substitution" }, { ...need, contract: "another contract" },
    { ...need, shard: "/elsewhere" }, { ...need, actor: "Bob" }, acceptance,
  ]) assert.throws(() => write(intent, "submit"));
  assert.throws(() => write(need, "submit", "Bob"), /Unauthorized/);
  assert.throws(() => write(need, "finalize", "Alice"), /Unauthorized/);
  assert.deepEqual(ledgers, { Playground: {}, Testnet: {} });
});

test("an authoritative read withholds the next action on stale, unavailable or inconsistent data", async t => {
  const { read } = owners(6);
  for (const [label, expectedStatus, change] of [
    ["wrong genesis", "conflict", v => { v.genesis = "replacement"; }],
    ["wrong interaction", "conflict", v => { v.interactionId = "other"; }],
    ["old response", "stale", v => { v.challenge = "old request"; }],
    ["owner offline", "unavailable", () => { throw new Error("offline"); }],
    ["missing predecessor", "conflict", v => { delete v.entries[acceptance.operationId]; }],
    ["finality without receipt", "conflict", v => { v.entries[confirmation.operationId].receipt = null; }],
    ["unexpected duplicate", "conflict", v => { v.entries.extra = v.entries[confirmation.operationId]; }],
    ["actor substitution", "conflict", v => { v.entries[confirmation.operationId].receipt.intent.actor = "Alice"; }],
    ["forged reference", "conflict", v => { v.entries[confirmation.operationId].receipt.intent.referencedRecord.contract = "other"; }],
    ["wrong deploy finality", "conflict", v => { v.entries[confirmation.operationId].finality.deployId = "previous"; }],
    ["wrong block finality", "conflict", v => { v.entries[confirmation.operationId].finality.blockId = "previous"; }],
    ["premature fulfillment", "conflict", v => { v.entries[confirmation.operationId].finality = null; }],
  ]) await t.test(label, async () => {
    const answer = await reconcile(plan, (network, id, challenge) => {
      const view = read(network, id, challenge);
      if (network === "Playground") change(view);
      return view;
    });
    assert.equal(answer.status, expectedStatus);
    assert.equal(answer.next, null);
  });
});

test("incomplete confirmation lookup blocks both resubmission and fulfillment", async () => {
  const { ledgers, read } = owners(4);
  ledgers.Playground[confirmation.operationId] = { receipt: null, finality: null };
  const answer = await reconcile(plan, read);
  assert.equal(answer.status, "pending-receipt");
  assert.equal(answer.next, null);
});

test("a reply and one owner's finality alone cannot close a ride", async () => {
  const { ledgers, read } = owners(6);
  const last = plan.operations.at(-1);
  ledgers.Playground[last.operationId].finality = null;
  assert.equal((await reconcile(plan, read)).status, "pending-finality");
  delete ledgers.Testnet[offer.operationId];
  assert.equal((await reconcile(plan, read)).status, "conflict");
});

test("one HTTP owner serializes concurrent attempts and refuses a read-only writer", async () => {
  const dir = await mkdtemp(join(tmpdir(), "studio-concurrent-"));
  let owner;
  try {
    owner = await startOwner("Playground", join(dir, "owner.sqlite"));
    const connection = client({ Playground: owner.descriptor });
    const submit = attempt => ({ action: "submit", intent: need, attempt });
    await assert.rejects(connection.write("reader", submit(1)), /Unauthorized/);
    await assert.rejects(connection.read("Playground", "other ride", "fresh"), /Unknown interaction/);
    const [first, second] = await Promise.all([1, 2].map(n => connection.write("Alice", submit(n))));
    assert.deepEqual(first, second);
    const inventory = await connection.read("Playground", plan.interactionId, "fresh");
    assert.deepEqual(Object.values(inventory.entries), [first]);
  } finally {
    if (owner) await owner.stop();
    await rm(dir, { recursive: true, force: true });
  }
});
