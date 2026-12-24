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
    "blocks/1": [{ blockHash: "aa", blockNumber: 7 }],
    "explore-deploy-by-block-hash": { expr: [int(99_000_000)] },
    deploy: "Success! DeployId is: x",
    ...answers,
  };
  globalThis.fetch = async (url, { body } = {}) => {
    const path = url.slice(`${net.url}/api/`.length);
    const sent = body && JSON.parse(body);
    asked.push([path, sent]);
    const found = known[path] ?? (path.startsWith("v1/deploy-status/") ? known.outcome : undefined);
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
  node({ outcome: { NotProcessed: { status: "Pooled" } } });
  await assert.rejects((await join()).deploy("Nil", 1), /has not answered yet/);
  let times = 0;
  node({ outcome: done([int(1)]), deploy: () => ((times += 1) < 3 ? { status: 429 } : "Success!") });
  assert.equal(await (await join()).deploy("Nil", 1), 1);
  assert.equal(times, 3);
});

test("nobody reads from before their own last change", async () => {
  const asked = node({ outcome: done([int(1)]) });
  const chain = await join();
  const last = () => asked.findLast(([path]) => path === "explore-deploy-by-block-hash")[1].blockHash;
  await chain.balance();
  assert.equal(last(), "aa");
  await chain.deploy("Nil", 1);
  await chain.balance();
  assert.equal(last(), "bb");
});

test("putting an app there fetches test money first, and only when it is needed", async () => {
  const say = [];
  let asked = node({ "explore-deploy-by-block-hash": { expr: [int(0)] }, faucet: { deployId: "d", status: "pending", deployError: null }, outcome: done([list({ ExprUri: { data: URI } })]) });
  assert.equal(await putApp(await join(), design, registry, (line) => say.push(line)), URI);
  assert.match(say[0], /test money/);
  assert.deepEqual(asked.map(([path]) => path).filter((path) => ["faucet", "deploy"].includes(path)), ["faucet", "deploy"]);
  asked = node({ outcome: done([list({ ExprUri: { data: URI } })]) });
  await putApp(await join(), design, registry);
  assert.ok(!asked.some(([path]) => path === "faucet"));
});

test("an app on the network says who may do what, and only plain values reach it", async () => {
  const chain = { address: `1111${"a".repeat(48)}`, balance: async () => 99_000_000, terms: [],
    async ask() { return { block: 4, values: [["people", "owner", { buyer: [], approver: [chain.address], supplier: [] }], ["case", { number: 2 }], ["case", { number: 1 }], ["holds", "budget", 500], ["holds", "payments"]] }; },
    async deploy(term) { chain.terms.push(term); return [true, 1]; } };
  const app = await openApp(chain, URI, design, registry);
  assert.deepEqual(await app.read(), { cases: [{ number: 1 }, { number: 2 }], holds: [["budget", 500]] });
  assert.deepEqual(app.people.map(({ actor }) => actor), ["buyer", "approver"], "anybody may begin, the rest is given out");
  assert.equal(app.block(), 5);
  assert.deepEqual(await app.start({ role: "buyer", inputs: { item: "pens", amount: 3 } }), { ok: true, reason: null, number: 1 });
  assert.match(chain.terms[0], /app!\("start", "buyer", \*id, \["pens", 3\], \*out\)/);
  await assert.rejects(app.start({ role: "buyer", inputs: { item: 'x"!', amount: 3 } }), /double quote/);
  await assert.rejects(app.name({ role: 'a"', address: chain.address }), /double quote/);
  await assert.rejects(openApp(chain, "rho:id:`) | evil", design, registry), /not the address/);
  assert.ok(isApp(URI));
  chain.ask = async () => ({ block: 4, values: [] });
  assert.equal(await app.read(), null, "an app that is not there");
});

test("the node's values become plain ones", () => {
  assert.deepEqual(plainExpr({ ExprMap: { data: { a: { ExprTuple: { data: [{ ExprBool: { data: true } }, text("x")] } }, b: { ExprSet: { data: [] } } } } }), { a: [true, "x"], b: [] });
});
