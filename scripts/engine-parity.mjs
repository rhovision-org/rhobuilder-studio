#!/usr/bin/env node
// Prove the browser engine and the rhobuilder command give the same answer.
//
//   engine-parity.mjs <rhobuilder checkout, CLI built> [engine.wasm]
//
// Compares every check, verdict and conflict of `rhobuilder design check`, and
// every contract file `rhobuilder new` writes, on rhobuilder's own fixtures and
// on designs made with this editor's operations.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as model from "../src/design-model.js";
import { loadEngine } from "../src/engine.js";

const checkout = path.resolve(process.argv[2] ?? "../rhobuilder");
const wasm = process.argv[3] ?? new URL("../engine/engine.wasm", import.meta.url);
const cli = path.join(checkout, "target/debug/rhobuilder");
const registryText = fs.readFileSync(path.join(checkout, "registry/primitives.json"), "utf8");
const registry = JSON.parse(registryText);
const check = await loadEngine(fs.readFileSync(wasm));

const cases = {};
const fixtures = path.join(checkout, "fixtures/designs");
for (const name of fs.readdirSync(fixtures)) cases[name] = JSON.parse(fs.readFileSync(path.join(fixtures, name), "utf8"));
cases["blank"] = model.emptyDesign();
for (const primitive of registry.primitives) {
  for (const tag of ["reuse", "extend"]) {
    const design = model.emptyDesign();
    Object.assign(design.app, { name: "Case", slug: "case", summary: "A case.", networks: ["devnet", "testnet"] });
    design.uniqueValue = "Something “new” \\ with a quote \"";
    model.addActor(design, "guest");
    model.addResource(design, "vote box");
    const key = model.addReuse(design, primitive);
    Object.assign(model.find(design, key), { tag, whyExtend: "to adapt it" });
    const part = model.find(design, model.addNew(design, "panel"));
    Object.assign(part, { whyUnique: "nobody has it", noRegisteredAlternative: ["rsure.claim"], arms: ["open", "close"] });
    const nodes = model.nodesOf(design, registry);
    model.connect(design, nodes[0], nodes[1], "uses");
    model.guardResource(design, "vote-box");
    model.addAcceptance(design);
    Object.assign(design.acceptance[0], { given: "a", when: "b", then: "c", arms: ["panel.open"] });
    cases[`${tag} ${primitive.id}`] = design;
    cases[`new ${primitive.kind}`] = structuredClone(design);
    model.find(cases[`new ${primitive.kind}`], "component:panel").kind = primitive.kind;
  }
}

const run = (...args) => spawnSync(cli, ["--json", ...args], { cwd: checkout, encoding: "utf8", maxBuffer: 1 << 26 });
const work = fs.mkdtempSync(path.join(os.tmpdir(), "engine-parity-"));
let contracts = 0;
let refused = 0;
for (const [name, design] of Object.entries(cases)) {
  const file = path.join(work, "design.json");
  fs.writeFileSync(file, JSON.stringify(design));
  const mine = check(JSON.stringify(design), registryText);
  const theirs = JSON.parse(run("design", "check", "--path", file).stdout);
  assert.equal(mine.ok, theirs.ok, name);
  assert.deepEqual(mine.validation, theirs.validation, name);
  for (const key of ["ok", "verdict", "checks", "conflicts"]) assert.deepEqual(mine.reuse[key], theirs.reuse[key], `${name}: ${key}`);
  if (!mine.ok) { refused += 1; continue; }
  // This slug gets rhobuilder's hand-written contracts; the page says so.
  if (design.app.slug === "bookable-service") continue;

  const target = path.join(work, "app");
  fs.rmSync(target, { recursive: true, force: true });
  const made = run("new", target, "--design", file, "--template", "headless", "--apply", "--force");
  if (mine.contractsError) {
    assert.notEqual(made.status, 0, `${name}: the command succeeded where the engine failed`);
    continue;
  }
  assert.equal(made.status, 0, `${name}: ${made.stdout}${made.stderr}`);
  const written = fs.readdirSync(path.join(target, "contracts/src")).map((entry) => `contracts/src/${entry}`);
  assert.deepEqual(Object.keys(mine.files).sort(), [...written, ".rhobuilder-contracts.json"].sort(), name);
  for (const [entry, text] of Object.entries(mine.files)) {
    assert.equal(text, fs.readFileSync(path.join(target, entry), "utf8"), `${name}: ${entry}`);
    contracts += 1;
  }
}
fs.rmSync(work, { recursive: true, force: true });
assert.ok(contracts > 0 && refused > 0, "the cases must cover both outcomes");
console.log(`same answer on ${Object.keys(cases).length} designs (${refused} refused), ${contracts} contract files identical`);
