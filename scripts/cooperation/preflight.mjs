// Public read-only readiness probe. No wallet, signer, faucet or deploy interface.
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const profiles = JSON.parse(readFileSync(new URL("../../data/cooperation/live-networks.json", import.meta.url)));

export async function inspectNetwork(profile, read) {
  const [status, genesis, finalized] = await Promise.all([
    read(profile.endpoint + "/api/v1/status"),
    read(profile.endpoint + "/api/blocks/0/0"),
    read(profile.endpoint + "/api/last-finalized-block"),
  ]);
  if (!Array.isArray(genesis) || genesis.length !== 1 || genesis[0].blockNumber !== 0)
    throw new Error("Missing unique genesis block");
  const observed = {
    endpoint: profile.endpoint,
    networkId: status.networkId,
    shardId: status.shardId,
    genesisBlockHash: genesis[0].blockHash,
    nodeVersion: status.version?.node,
    latestHeight: status.latestBlockNumber,
    finalizedHeight: finalized?.blockInfo?.blockNumber ?? finalized?.blockNumber,
    acceptsDeploys: status.acceptsDeploys,
    degraded: status.degraded,
    genesisBondCount: Array.isArray(genesis[0].bonds) ? genesis[0].bonds.length : null,
  };
  for (const key of ["networkId", "shardId", "genesisBlockHash"]) {
    if (observed[key] !== profile[key]) throw new Error("Identity mismatch: " + key);
  }
  if (genesis[0].shardId !== profile.shardId) throw new Error("Genesis shard mismatch");
  if (!Number.isSafeInteger(observed.latestHeight) || !Number.isSafeInteger(observed.finalizedHeight) ||
      observed.finalizedHeight < 0 || observed.latestHeight < observed.finalizedHeight)
    throw new Error("Missing or inconsistent heights");
  return observed;
}

export async function probe(read = async url => {
  const response = await fetch(url, { method: "GET", redirect: "error", signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error("HTTP " + response.status + " for " + url);
  return response.json();
}) {
  const observations = {};
  const failures = {};
  await Promise.all(Object.entries(profiles).map(async ([name, profile]) => {
    try { observations[name] = await inspectNetwork(profile, read); }
    catch (error) { failures[name] = error.message; }
  }));
  const distinct = Object.keys(observations).length === 2 &&
    observations.Playground.networkId !== observations.Testnet.networkId &&
    observations.Playground.shardId !== observations.Testnet.shardId &&
    observations.Playground.genesisBlockHash !== observations.Testnet.genesisBlockHash;
  return {
    schema: "studio.live-preflight/v1",
    mode: "public read-only observation",
    observedAt: new Date().toISOString(),
    distinctIdentities: distinct,
    observations, failures,
    signedDeploys: "NOT OBSERVED",
    liveCooperativeClosure: "NOT OBSERVED",
    readyForLiveSubmission: false,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = await probe();
  console.log(JSON.stringify(result, null, 2));
  if (!result.distinctIdentities) process.exitCode = 1;
}
