// The client for a test network, against a stand-in node that answers as rholo does.
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { readFileSync } from "node:fs";
import { isApp, openApp, putApp } from "../src/app-net.js";
import * as model from "../src/design-model.js";
import { connect, newSecret, plainExpr } from "../src/network.js";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url));
const registry = JSON.parse(read("data/primitives.json"));
const source = read("runner/pkg/runner_bg.wasm");
const design = model.normalize(JSON.parse(read("data/purchase.json")));
const net = { name: "test net", url: "https://node.invalid", shard: "/testnet" };
const secret = "11".repeat(32);
const genesis = "ab".repeat(32);
const URI = "rho:id:abcdefghijklmnop";
const INDEX = "cd".repeat(32);
const name = (data) => ({ ExprUnforg: { data: { UnforgPrivate: { data } } } });
const int = (data) => ({ ExprInt: { data } });
const text = (data) => ({ ExprString: { data } });
const list = (...data) => ({ ExprList: { data } });

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

// `answers` are by path; a function gets the body. Everything asked is kept.
function node(answers = {}) {
  const asked = [];
  const known = {
    status: { shardId: "/testnet", latestBlockNumber: 8, acceptsDeploys: true },
    "v1/shards": { shards: [{ shardId: "/testnet", genesisHash: genesis }] },
    "last-finalized-block": { blockInfo: { blockHash: "aa", blockNumber: 7 } },
    "blocks/10": [{ blockHash: "cc", blockNumber: 9 }, { blockHash: "bb", blockNumber: 8 }, { blockHash: "aa", blockNumber: 7 }, { blockHash: "beside", blockNumber: 7 }],
    "data-at-name-by-block-hash": { expr: [int(3)] },
    deploy: "Success! DeployId is: x",
    ...answers,
  };
  globalThis.fetch = async (url, { body } = {}) => {
    const path = url.slice(`${net.url}/api/`.length);
    const sent = body && JSON.parse(body);
    asked.push([path, sent]);
    const at = (start) => path.startsWith(start);
    if (at("v1/deploy-status/")) known.last = typeof known.outcome === "function" ? known.outcome() : known.outcome;
    const found = known[path] ?? (at("v1/deploy-status/") ? known.last : at("v1/deploy-settlement/") ? { stage: known.stage?.() ?? "finalizedSuccess" } : undefined);
    const answer = typeof found === "function" ? found(sent) : found;
    return new Response(JSON.stringify(answer), { status: Number.isInteger(answer?.status) ? answer.status : answer === undefined ? 404 : 200 });
  };
  return asked;
}
const join = (more) => connect({ secret, net, source, pause: 1, tries: 3, ...more });
const done = (deployResult, blockNumber = 9) => ({ ProcessedWithSuccess: { deployResult, block: { blockHash: "bb", blockNumber } } });

test("a key gives one address, and a deploy is signed for one chain only", async () => {
  const asked = node({ outcome: done([int(5)]) });
  const chain = await join();
  assert.match(chain.address, /^1111/);
  assert.equal((await join()).address, chain.address);
  assert.notEqual((await join({ secret: newSecret() })).address, chain.address);
  assert.equal(await chain.deploy("Nil", 1000), 5);
  const [, sent] = asked.find(([path]) => path === "deploy");
  assert.deepEqual([sent.data.term, sent.data.phloLimit, sent.data.phloPrice, sent.data.shardId, sent.data.validAfterBlockNumber, sent.sigAlgorithm],
    ["Nil", 1000, 1, "/testnet", 7, "secp256k1"]);
  assert.ok(!JSON.stringify(asked).includes(secret), "the key itself is never sent");
  const { sign_deploy: sign } = await import("../runner/pkg/runner.js");
  const signature = (chainHash) => JSON.parse(sign(secret, "Nil", "/testnet", chainHash, 1, 1000, 1, 7)).signature;
  assert.equal(signature(genesis), signature(genesis));
  assert.notEqual(signature(genesis), signature("cd".repeat(32)));
});

test("another chain, a damaged key and a silent node are said plainly", async () => {
  node({ status: { shardId: "/other" } });
  await assert.rejects(join(), /not the test net/);
  node();
  await assert.rejects(join({ secret: "00" }), /damaged/);
  globalThis.fetch = async () => { throw new TypeError("offline"); };
  await assert.rejects(join(), /does not answer/);
});

test("what a deploy came to: a failure, no answer yet, and asking too often", async () => {
  node({ outcome: { ProcessedWithError: { deployError: "Computation ran out of phlogistons." } } });
  await assert.rejects((await join()).deploy("Nil", 1), /more work than was paid/);
  node({ stage: () => "pooled" });
  await assert.rejects((await join()).deploy("Nil", 1), /has not answered yet/);
  node({ stage: () => "includedUnfinalized", outcome: done([int(1)]) });
  await assert.rejects((await join()).deploy("Nil", 1), /has not settled it yet/, "being in a block is not enough");
  let times = 0;
  node({ outcome: done([int(1)]), deploy: () => ((times += 1) < 3 ? { status: 429 } : "Success!") });
  assert.equal(await (await join()).deploy("Nil", 1), 1);
  assert.equal(times, 3);
});

test("only what the network has settled is read, and money is spent only after it is", async () => {
  const stages = ["pooled", "includedUnfinalized", "finalizedSuccess"];
  let asked = node({ faucet: { deployId: "d", status: "pending" }, stage: () => stages.shift(), outcome: done([]) });
  const chain = await join();
  assert.equal(await (await chain.settled()).look(INDEX), 3);
  assert.deepEqual(asked.at(-1)[1], { name: name(INDEX), blockHash: "bb", usePreStateHash: true }, "where all blocks of the settled height come together");
  assert.equal((await chain.settled()).number, 9);
  assert.ok(!asked.some(([path]) => path.startsWith("explore")), "a small node never runs a term just to read");
  await chain.fund();
  assert.deepEqual(stages, [], "it waited for all of them");
  asked = node({ "blocks/10": [{ blockHash: "aa", blockNumber: 7 }] });
  await (await chain.settled()).look(INDEX);
  assert.deepEqual([asked.at(-1)[1].blockHash, asked.at(-1)[1].usePreStateHash], ["aa", false], "nothing came after it yet");
  asked = node({ faucet: () => ({ status: 400, error: "faucet: address is already funded in finalized state" }) });
  await chain.fund();
  asked = node({ faucet: { deployId: "d", status: "failed", deployError: "empty" } });
  await assert.rejects(chain.fund(), /No test money came: empty/);
});

test("putting an app there fetches test money the first time, and when it has run out", async () => {
  const put = done([list({ ExprUri: { data: URI } }, name(INDEX))]);
  const drip = { faucet: { deployId: "d", status: "pending", deployError: null } };
  const paid = (asked) => asked.map(([path]) => path).filter((path) => ["faucet", "deploy"].includes(path));
  const say = [];
  let empty = true;
  const purse = { empty: () => empty, fill: () => { empty = false; } };
  let asked = node({ ...drip, outcome: put });
  const chain = Object.assign(await join(), { purse });
  assert.deepEqual(await putApp(chain, design, registry, (line) => say.push(line)), { uri: URI, index: INDEX });
  assert.ok(say.some((line) => /test money/.test(line)));
  assert.deepEqual(paid(asked), ["faucet", "deploy"]);
  asked = node({ ...drip, outcome: put });
  await putApp(chain, design, registry);
  assert.deepEqual(paid(asked), ["deploy"]);
  let turn = 0;
  asked = node({ ...drip, outcome: () => ((turn += 1) === 1 ? { ProcessedWithError: { deployError: "Insufficient funds" } } : put) });
  await putApp(chain, design, registry);
  assert.deepEqual(paid(asked), ["deploy", "faucet", "deploy"]);
});

test("an app on the network says who may do what, and only plain values reach it", async () => {
  const me = `1111${"a".repeat(48)}`;
  const kept = { [INDEX]: { owner: "owner", roles: "r", cases: "c", holds: { budget: "b", seats: "s", gone: "g" } },
    r: { buyer: [], approver: [me], supplier: [] }, c: { 10: "ten", 9: "nine" }, ten: { number: 10 }, nine: { number: 9 }, b: 500, s: ["x", "y"] };
  let hash = "h1";
  const chain = { address: me, terms: [],
    async settled() { return { hash, number: 4, look: async (place) => kept[place] }; },
    async deploy(term) { chain.terms.push(term); return [true, 1]; } };
  const app = await openApp(chain, { uri: URI, index: INDEX }, design, registry);
  assert.deepEqual(await app.read(), { cases: [{ number: 9 }, { number: 10 }], holds: [["budget", 500], ["seats", 2]] });
  assert.deepEqual(app.people.map(({ actor }) => actor), ["buyer", "approver"], "anybody may begin, the rest is given out");
  assert.equal(app.block(), 5);
  assert.deepEqual(await app.start({ role: "buyer", inputs: { item: "pens", amount: 3 } }), { ok: true, reason: null, number: 1 });
  assert.match(chain.terms[0], /app!\("start", "buyer", \*id, \["pens", 3\], \*out\)/);
  await assert.rejects(app.start({ role: "buyer", inputs: { item: 'x"!', amount: 3 } }), /double quote/);
  await assert.rejects(app.name({ role: 'a"', address: me }), /double quote/);
  await assert.rejects(openApp(chain, { uri: "rho:id:`) | evil", index: INDEX }, design, registry), /not the address/);
  assert.ok(isApp({ uri: URI, index: INDEX }));
  delete kept[INDEX];
  hash = "h2";
  assert.equal(await app.read(), null, "an app that is not there");
});

test("the node's values become plain ones", () => {
  assert.deepEqual(plainExpr({ ExprMap: { data: { a: { ExprTuple: { data: [{ ExprBool: { data: true } }, text("x")] } }, b: { ExprSet: { data: [] } } } } }), { a: [true, "x"], b: [] });
});
