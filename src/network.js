// A small client for a rholo node's web API: read, sign, send, and wait for the
// answer. Signing is done by rholo's own code (runner/), in this browser. The
// secret key never leaves it; only signatures do.
//
// Only for test networks, where money is worth nothing.

import { loadInterpreter } from "./runner.js";

export const TESTNET = { name: "RChain testnet", url: "https://testnet.rhobot.net", shard: "/testnet" };

const PRICE = 1; // the least the testnet takes
const SECRET = /^[0-9a-f]{64}$/;
const BLOCK = /^[0-9a-f]{64}$/i;

export function newSecret() {
  return [...crypto.getRandomValues(new Uint8Array(32))].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

// The node's values ({ ExprMap: { data } } and so on) as plain ones. It leaves out Nil.
export function plainExpr(expr) {
  const [[kind, { data }]] = Object.entries(expr);
  if (["ExprInt", "ExprBool", "ExprString", "ExprUri"].includes(kind)) return data;
  if (["ExprList", "ExprTuple", "ExprSet"].includes(kind)) return data.map(plainExpr);
  if (kind === "ExprMap") return Object.fromEntries(Object.entries(data).map(([key, value]) => [key, plainExpr(value)]));
  return "…";
}

/**
 * Talk to a node as the holder of `secret`. Resolves to
 *   address, genesis     who this is, and which chain it is (the hash of its first block)
 *   ask(term)            run a term that changes nothing: { values, block }
 *   balance()            test money, in the smallest unit
 *   fund()               ask the network for free test money, and wait for it
 *   deploy(term, limit)  sign, send and wait: the one value the term sent on its deploy id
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

  // The block with this person's last change, so that nobody reads from before it.
  let mine = { blockNumber: -1 };

  // Reads at the newest block. The network settles on a block only when more of
  // them follow, and on a quiet one that can take until somebody else acts.
  async function ask(term) {
    const [newest] = await call("blocks/1");
    const at = newest.blockNumber > mine.blockNumber ? newest : mine;
    const answer = await call("explore-deploy-by-block-hash", { term, blockHash: at.blockHash, usePreStateHash: false });
    if (!Array.isArray(answer?.expr)) throw new Error(`The ${net.name} could not read that: ${String(answer).slice(0, 200)}`);
    return { values: answer.expr.map(plainExpr), block: at.blockNumber };
  }

  async function balance() {
    const { values } = await ask(`new return, vault(\`rho:rchain:revVault\`) in { vault!("getBalance", "${address}", *return) }`);
    return Number.isSafeInteger(values[0]) ? values[0] : 0;
  }

  // Wait until a block holds the deploy, and say what came of it.
  async function outcome(id) {
    for (let turn = 0; turn < tries; turn += 1) {
      let state = null;
      try {
        state = await call(`v1/deploy-status/${id}`);
      } catch { /* one lost question does not undo the deploy */ }
      if (state?.ProcessedWithError) throw new Error(sayError(state.ProcessedWithError.deployError));
      if (state?.ProcessedWithSuccess) return state.ProcessedWithSuccess;
      await rest();
    }
    throw new Error(`The ${net.name} has not answered yet. It may still happen: look again in a minute before trying again.`);
  }

  async function fund() {
    const drip = await call("faucet", { address });
    if (drip.status === "failed" || !drip.deployId) throw new Error(`No test money came: ${drip.deployError ?? "the network did not say why"}.`);
    mine = (await outcome(drip.deployId)).block;
  }

  async function deploy(term, limit) {
    const now = await status();
    if (now.acceptsDeploys === false) throw new Error(`The ${net.name} takes nothing new at the moment. Try again later.`);
    const signed = sign(secret, term, net.shard, genesis, Date.now(), limit, PRICE, Math.max(0, now.latestBlockNumber - 1));
    const reply = await call("deploy", JSON.parse(signed));
    if (!/success/i.test(JSON.stringify(reply))) throw new Error(`The ${net.name} did not take it: ${String(reply).slice(0, 200)}`);
    const { deployResult, block } = await outcome(JSON.parse(signed).signature);
    mine = block;
    if (deployResult.length !== 1) throw new Error("the contract did not answer");
    return plainExpr(deployResult[0]);
  }

  return { net, address, genesis, ask, balance, fund, deploy };
}

function sayError(text) {
  if (/insufficient|pre-?charge/i.test(text)) return "There is not enough test money for this.";
  if (/phlo/i.test(text)) return "This took more work than was paid for.";
  return `The network could not do it: ${String(text).slice(0, 200)}`;
}
