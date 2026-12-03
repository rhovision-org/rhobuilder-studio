import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { client, startOwner } from "./transport.mjs";
import { reconcile, ridePlan } from "../../src/cooperation.js";

const fixture = file => JSON.parse(readFileSync(new URL("../../data/cooperation/" + file, import.meta.url)));
const plan = ridePlan(fixture("design.json"));
const inputs = fixture("replays.json");

async function freshRead(descriptors) {
  const owners = Object.fromEntries(Object.entries(descriptors).map(([name, { url, capabilities }]) =>
    [name, { url, capabilities: { reader: capabilities.reader } }]));
  const child = fork(new URL("./fresh-client.mjs", import.meta.url), { stdio: ["ignore", "ignore", "inherit", "ipc"] });
  try {
    const exited = once(child, "exit");
    const result = once(child, "message", { signal: AbortSignal.timeout(10000) });
    child.send({ owners, interactionId: plan.interactionId });
    const [value] = await result;
    assert.equal((await exited)[0], 0);
    return value;
  } finally { if (child.exitCode === null) child.kill(); }
}

export async function replay(scenario) {
  const input = inputs[scenario];
  if (!input) throw new Error("Choose normal or lostReply");
  const dir = await mkdtemp(join(tmpdir(), "studio-ride-"));
  const processes = {};
  const descriptors = {};
  const events = [];
  async function start(name) {
    processes[name] = await startOwner(name, join(dir, name + ".sqlite"));
    descriptors[name] = processes[name].descriptor;
  }
  try {
    for (const name of Object.keys(plan.networks)) await start(name);
    let session = client(descriptors);
    const observe = () => reconcile(plan, session.read);
    const finalize = intent => session.write("model-owner", { action: "finalize", intent });
    async function record(kind) {
      const current = await observe();
      assert.equal(current.next?.kind, kind);
      await session.write(current.next.actor, { action: "submit", intent: current.next, attempt: 1 });
      await finalize(current.next);
    }
    if (scenario === "normal") {
      for (const kind of input.steps) await record(kind);
    } else {
      for (const kind of input.stepsBeforeRestart) await record(kind);
      const confirmation = (await observe()).next;
      assert.equal(confirmation.kind, input.dropAfter);
      await assert.rejects(session.write("Bob", { action: "submit", intent: confirmation, attempt: 1, dropReply: true }), /fetch failed/);
      events.push("submission reply lost");
      session = null;
      const recovered = await freshRead(descriptors);
      assert.equal(recovered.status, input.expectedOnRestart);
      assert.equal(recovered.next, null);
      const original = recovered.records.at(-1).receipt;
      assert.deepEqual(original.intent, confirmation);
      events.push("fresh read-only client recovered executed confirmation");
      session = client(descriptors);
      await processes.Playground.stop();
      assert.equal((await observe()).status, "unavailable");
      events.push("Playground unavailable");
      await start("Playground");
      const reopened = await freshRead(descriptors);
      assert.deepEqual(reopened, recovered);
      events.push("replacement owner recovered identical receipt from disk");
      // Deliberate duplicate probe, separate from read-only reconciliation.
      const duplicate = await session.write("Bob", { action: "submit", intent: confirmation, attempt: 2 });
      assert.deepEqual(duplicate.receipt, original);
      await finalize(confirmation);
      const ready = await freshRead(descriptors);
      assert.equal(ready.next?.kind, input.expectedAfterFinality);
      assert.equal(ready.records.filter(row => row.receipt.intent.kind === input.dropAfter).length, input.expectedConfirmations);
      events.push("duplicate retained first deploy; Bob may fulfill");
      await record("fulfillment");
      await record("acknowledgment");
    }
    const result = await freshRead(descriptors);
    assert.equal(result.status, input.expectedEnd ?? input.expected);
    return { mode: "model trace", transport: "two loopback HTTP owners with separate SQLite files",
      scenario, events, ...result };
  } finally {
    await Promise.all(Object.values(processes).map(owner => owner.stop()));
    await rm(dir, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(JSON.stringify(await replay(process.argv[2] || "lostReply"), null, 2));
}
