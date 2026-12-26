// A small client for a rholo node's web API: read, sign, send, and wait for the
// answer. Signing is done by rholo's own code (runner/), in this browser. The
// secret key never leaves it; only signatures do.
//
// Only for test networks, where money is worth nothing.

import { loadInterpreter } from "./runner.js";

export const TESTNET = { name: "RChain testnet", url: "https://testnet.rhobot.net", shard: "/testnet" };

const PRICE = 1; // the least the testnet takes
export const NO_MONEY = "There is not enough test money for this.";
const SECRET = /^[0-9a-f]{64}$/;
const BLOCK = /^[0-9a-f]{64}$/i;

export function newSecret() {
  return [...crypto.getRandomValues(new Uint8Array(32))].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

// The node's values ({ ExprMap: { data } } and so on) as plain ones. It leaves out Nil.
// A private name comes out as its number, which is good for looking there and nothing else.
export function plainExpr(expr) {
  const [[kind, { data }]] = Object.entries(expr);
  if (["ExprInt", "ExprBool", "ExprString", "ExprUri"].includes(kind)) return data;
  if (["ExprList", "ExprTuple", "ExprSet"].includes(kind)) return data.map(plainExpr);
  if (kind === "ExprMap") return Object.fromEntries(Object.entries(data).map(([key, value]) => [key, plainExpr(value)]));
  return data?.UnforgPrivate?.data ?? "…";
}

/**
 * Talk to a node as the holder of `secret`. Resolves to
 *   address, genesis     who this is, and which chain it is (the hash of its first block)
 *   settled()            what everybody agrees on: { hash, number, look(name) }. `number` is the
 *                        newest block's.
 *                        look() gives what is kept at a private name there, or undefined
 *   fund()               ask the network for free test money, and wait until it is settled
 *   deploy(term, limit)  sign, send and wait until it is settled: the one value
 *                        the term sent on its deploy id
 * `pause` is only shortened in tests.
 */
export async function connect({ secret, net = TESTNET, source, pause = 2000, tries = 60 }) {
  if (!SECRET.test(secret)) throw new Error("This browser's test key is damaged.");
  const { address_of: addressOf, sign_deploy: sign } = await loadInterpreter(source);
  const address = addressOf(secret);
  const rest = () => new Promise((resolve) => { setTimeout(resolve, pause); });

  async function call(path, body, again = 3) {
    let response;
    try {
      response = await fetch(`${net.url}/api/${path}`, { cache: "no-store", signal: AbortSignal.timeout(30_000),
        ...(body !== undefined && { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) });
    } catch {
      throw new Error(`The ${net.name} does not answer. Check the connection, or try again later.`);
    }
    const text = await response.text();
    let answer;
    try { answer = JSON.parse(text); } catch { answer = text; }
    if (response.status === 429 && again) { // asked too often; it was not looked at
      await rest();
      return call(path, body, again - 1);
    }
    if (response.status === 429) throw new Error(`The ${net.name} is busy. Try again in a moment.`);
    if (!response.ok) throw new Error(`The ${net.name} says no: ${String(answer?.error ?? answer?.message ?? text).slice(0, 200)}`);
    return answer;
  }

  async function status() {
    const now = await call("status");
    if (now.shardId !== net.shard) throw new Error(`This is not the ${net.name}: it calls itself “${now.shardId}”.`);
    return now;
  }

  await status();
  const { shards } = await call("v1/shards");
  const genesis = shards?.find(({ shardId }) => shardId === net.shard)?.genesisHash;
  if (!BLOCK.test(genesis ?? "")) throw new Error(`The ${net.name} does not say which chain it is.`);

  // Reads only what the network has settled. What is merely in a block can still
  // be set aside when the validators put their blocks together.
  // Each validator makes its own block of every height, and the last settled one
  // knows nothing of the others beside it. They come together where a block of the
  // next height begins, so that is where to look. On a quiet network nothing more
  // may be settled for days.
  // It only looks things up. Asking a node to run a term to find something out
  // needs more than a small one has to spare.
  async function settled() {
    const { blockInfo: last } = await call("last-finalized-block");
    const recent = await call("blocks/10");
    const next = recent.find(({ blockNumber }) => blockNumber === last.blockNumber + 1);
    const { blockHash } = next ?? last;
    return { hash: blockHash, number: Math.max(last.blockNumber, ...recent.map(({ blockNumber }) => blockNumber)),
      async look(name) {
        const { expr } = await call("data-at-name-by-block-hash", { name: { ExprUnforg: { data: { UnforgPrivate: { data: name } } } }, blockHash, usePreStateHash: Boolean(next) });
        return expr.length ? plainExpr(expr[0]) : undefined;
      } };
  }

  // Wait until the network has settled a deploy, and say what came of it. To go
  // on before that is not only unsure: rholo c3e15ee8 stopped for everybody when
  // test money was spent before it was settled.
  async function outcome(id) {
    let stage;
    for (let turn = 0; turn < tries; turn += 1) {
      try {
        ({ stage } = await call(`v1/deploy-settlement/${id}`));
        if (stage === "finalizedSuccess" || stage === "finalizedError") {
          const state = await call(`v1/deploy-status/${id}`);
          if (state.ProcessedWithError) return { error: sayError(state.ProcessedWithError.deployError) };
          if (state.ProcessedWithSuccess) return { result: state.ProcessedWithSuccess.deployResult };
        }
      } catch { /* one lost question does not undo the deploy */ }
      await rest();
    }
    throw new Error(stage === "includedUnfinalized"
      ? `The ${net.name} has it, but has not settled it yet. Look again in a minute before trying again.`
      : `The ${net.name} has not answered yet. It may still happen: look again in a minute before trying again.`);
  }

  async function fund() {
    let drip;
    try {
      drip = await call("faucet", { address });
    } catch (error) {
      if (/already funded/.test(error.message)) return; // it came earlier, and is settled
      throw error;
    }
    const failed = drip.status === "failed" || !drip.deployId ? drip.deployError ?? "the network did not say why" : (await outcome(drip.deployId)).error;
    if (failed) throw new Error(`No test money came: ${failed}`);
  }

  async function deploy(term, limit) {
    const now = await status();
    if (now.acceptsDeploys === false) throw new Error(`The ${net.name} takes nothing new at the moment. Try again later.`);
    const signed = sign(secret, term, net.shard, genesis, Date.now(), limit, PRICE, Math.max(0, now.latestBlockNumber - 1));
    const reply = await call("deploy", JSON.parse(signed));
    if (!/success/i.test(JSON.stringify(reply))) throw new Error(`The ${net.name} did not take it: ${String(reply).slice(0, 200)}`);
    const { result, error } = await outcome(JSON.parse(signed).signature);
    if (error) throw new Error(error);
    if (result.length !== 1) throw new Error("the contract did not answer");
    return plainExpr(result[0]);
  }

  return { net, address, genesis, settled, fund, deploy };
}

function sayError(text) {
  if (/insufficient|pre-?charge/i.test(text)) return NO_MONEY;
  if (/phlo/i.test(text)) return "This took more work than was paid for.";
  return `The network could not do it: ${String(text).slice(0, 200)}`;
}
