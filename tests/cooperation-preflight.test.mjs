import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { inspectNetwork, probe } from "../scripts/cooperation/preflight.mjs";
const profiles = JSON.parse(readFileSync(new URL("../data/cooperation/live-networks.json", import.meta.url)));

function fixture(profile, change = {}) {
  const replies = {
    "/api/v1/status": { networkId: profile.networkId, shardId: profile.shardId,
      version: { node: "fixture" }, latestBlockNumber: 8, acceptsDeploys: true, degraded: "normal" },
    "/api/blocks/0/0": [{ blockNumber: 0, blockHash: profile.genesisBlockHash, shardId: profile.shardId, bonds: [] }],
    "/api/last-finalized-block": { blockInfo: { blockNumber: 7 } },
    ...change,
  };
  return async url => structuredClone(replies[new URL(url).pathname]);
}

test("read-only preflight requires exact genesis identity and consistent heights", async () => {
  const p = profiles.Playground;
  assert.equal((await inspectNetwork(p, fixture(p))).finalizedHeight, 7);
  for (const change of [
    { "/api/blocks/0/0": [{ blockNumber: 0, blockHash: "reset", shardId: p.shardId }] },
    { "/api/blocks/0/0": [] },
    { "/api/blocks/0/0": [{ blockNumber: 0, blockHash: p.genesisBlockHash, shardId: "/wrong" }] },
    { "/api/last-finalized-block": { blockNumber: 9 } },
    { "/api/last-finalized-block": {} },
    { "/api/v1/status": { networkId: "replacement", shardId: p.shardId } },
  ]) await assert.rejects(inspectNetwork(p, fixture(p, change)));
});

test("two distinct public identities never imply permission or successful signed deploy", async () => {
  const read = url => {
    const p = Object.values(profiles).find(p => url.startsWith(p.endpoint + "/"));
    assert.ok(p);
    return fixture(p)(url);
  };
  const result = await probe(read);
  assert.equal(result.distinctIdentities, true);
  assert.equal(result.readyForLiveSubmission, false);
  assert.equal(result.liveCooperativeClosure, "NOT OBSERVED");
  const unavailable = await probe(url => {
    if (url.startsWith(profiles.Testnet.endpoint)) throw new Error("offline");
    return read(url);
  });
  assert.equal(unavailable.distinctIdentities, false);
  assert.equal(unavailable.failures.Testnet, "offline");
  assert.equal(unavailable.readyForLiveSubmission, false);
});
