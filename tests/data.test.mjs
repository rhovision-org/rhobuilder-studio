import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";

const load = (name) => JSON.parse(readFileSync(new URL(`../data/${name}`, import.meta.url), "utf8"));
const sha256 = (name) =>
  createHash("sha256")
    .update(readFileSync(new URL(`../data/${name}`, import.meta.url)))
    .digest("hex");

const primitives = load("primitives.json");
const booking = load("booking.json");
const faulty = load("faulty-booking.json");
const safe = load("safe-booking.json");
const sources = load("SOURCES.json");

test("vendored upstream files match their recorded source hashes", () => {
  assert.equal(sha256("primitives.json"), sources.vendored["primitives.json"].sha256);
  assert.equal(sha256("booking.json"), sources.vendored["booking.json"].sha256);
  assert.equal(sources.upstream.repository, "https://github.com/rhovision-org/rhobuilder");
  assert.match(sources.upstream.commit, /^[0-9a-f]{40}$/);
});

test("the registry palette has 16 unique primitives and the booking primitive", () => {
  assert.equal(primitives.schema, "rhobuilder.registry/v1");
  assert.equal(primitives.primitives.length, 16);
  const ids = primitives.primitives.map((primitive) => primitive.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(ids.includes("rshare.booking"));
  assert.ok(ids.includes("rcash.account-factory"));
  assert.ok(ids.includes("rsure.policy"));
});

test("booking fixture remains the upstream rhobuilder.design/v1 fixture", () => {
  assert.equal(booking.schema, "rhobuilder.design/v1");
  assert.equal(booking.app.slug, "bookable-service");
  assert.ok(booking.components.some((component) => component.primitive === "rshare.booking"));
  assert.ok(booking.components.some((component) => component.primitive === "rcash.account-factory"));
});

for (const [label, design] of [
  ["faulty", faulty],
  ["safe", safe],
]) {
  test(`${label} design references only registered primitives and valid graph endpoints`, () => {
    assert.equal(design.schema, "rhobuilder.design/v1");
    assert.equal(design.studio.derivedFrom, "booking.json");
    const registryIds = new Set(primitives.primitives.map((primitive) => primitive.id));
    for (const component of design.components) {
      assert.ok(registryIds.has(component.primitive), `${component.id} -> ${component.primitive}`);
    }
    const vertices = new Set(design.graph.vertices.map((vertex) => vertex.id));
    for (const edge of design.graph.edges) {
      assert.ok(vertices.has(edge.from), `edge ${edge.id} from`);
      assert.ok(vertices.has(edge.to), `edge ${edge.id} to`);
      assert.ok(["data", "causal", "resource", "authority", "exclusion", "recovery"].includes(edge.kind));
    }
    for (const race of design.races) {
      for (const edgeId of race.edges) {
        assert.ok(design.graph.edges.some((edge) => edge.id === edgeId), `${race.id} edge ${edgeId}`);
      }
    }
    assert.ok(design.simulation.schedules["A-first"]);
    assert.ok(design.simulation.schedules["B-first"]);
    for (const eventId of Object.values(design.simulation.schedules).flat()) {
      assert.ok(design.simulation.events[eventId], `missing event ${eventId}`);
    }
  });
}

test("the faulty model names R-001 as expected contention and R-002 as the defect", () => {
  assert.deepEqual(
    faulty.races.map((race) => [race.id, race.severity]),
    [
      ["R-001", "expected"],
      ["R-002", "violation"],
    ],
  );
});

test("the safe model carries the owner-mediated pattern and marks R-002 repaired", () => {
  assert.equal(safe.safePattern.id, "owner-mediated");
  assert.equal(safe.safePattern.repairs[0], "R-002");
  assert.equal(safe.races.find((race) => race.id === "R-002").severity, "resolved");
});

test("the demo interface includes a direct feedback issue link", () => {
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  assert.match(html, /id="add-issue"/);
  assert.match(html, /rhobuilder-studio\/issues\/new/);
  assert.match(html, /id="footer-add-issue"/);
});

test("Studio hands off to the RhoBuilder gateway instead of signing in itself", () => {
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  // The gateway host documented in rhobuilder deploy/rev-gateway/README.md.
  for (const id of ["open-in-rhobuilder", "footer-open-in-rhobuilder"]) {
    assert.match(html, new RegExp(`id="${id}"[^>]*href="https://build\\.rholo\\.org/"|href="https://build\\.rholo\\.org/"[^>]*id="${id}"`, "s"));
  }
  // Studio stays wallet-free: no key, signing or wallet code in the page or app.
  const app = readFileSync(new URL("../src/app.js", import.meta.url), "utf8");
  for (const text of [html, app]) {
    assert.doesNotMatch(text, /eth_requestAccounts|privateKey|secp256k1|signMessage/);
  }
});
