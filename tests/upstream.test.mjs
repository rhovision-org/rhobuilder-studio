// The upstream tether, exercised against a throwaway local "rhobuilder" repo.
// No network: --upstream-dir points the script at the fake upstream.

import assert from "node:assert/strict";
import { test } from "node:test";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { drift, inspect, main, problems, sync, parseArgs } from "../scripts/upstream.mjs";

const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.invalid", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.invalid" };
const git = (dir, ...args) => execFileSync("git", ["-C", dir, ...args], { env, encoding: "utf8" }).trim();
const sha = (text) => createHash("sha256").update(text).digest("hex");

function commit(dir, files, message) {
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text);
  }
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", message);
  return git(dir, "rev-parse", "HEAD");
}

function fixture() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "studio-upstream-"));
  const upstream = path.join(base, "rhobuilder");
  const studio = path.join(base, "studio");
  fs.mkdirSync(upstream);
  fs.mkdirSync(path.join(studio, "data"), { recursive: true });
  git(upstream, "init", "-q", "-b", "main");
  const reg = '{"v":1}\n';
  const book = '{"b":1}\n';
  const pin = commit(upstream, { "registry/primitives.json": reg, "fixtures/designs/booking.json": book }, "initial");
  fs.writeFileSync(path.join(studio, "data/primitives.json"), reg);
  fs.writeFileSync(path.join(studio, "data/booking.json"), book);
  const sources = {
    schema: "rhobuilder-studio/sources-v1",
    upstream: { repository: "https://github.com/rhovision-org/rhobuilder", commit: pin, retrievedAt: "2026-01-01" },
    vendored: {
      "primitives.json": { upstreamPath: "registry/primitives.json", sha256: sha(reg) },
      "booking.json": { upstreamPath: "fixtures/designs/booking.json", sha256: sha(book) },
    },
  };
  fs.writeFileSync(path.join(studio, "data/SOURCES.json"), JSON.stringify(sources, null, 2) + "\n");
  const opts = (extra = {}) => ({ ...parseArgs(["check", "--upstream-dir", upstream, "--root", studio]), ...extra });
  return { upstream, studio, pin, opts };
}

const quiet = () => {};

test("a fresh pin is aligned", () => {
  const { opts } = fixture();
  assert.deepEqual(problems(inspect(opts())), []);
});

test("upstream commits that touch nothing Visual RhoBuilder consumes are not drift", () => {
  const { upstream, opts } = fixture();
  commit(upstream, { "crates/x.rs": "fn main() {}\n" }, "unrelated");
  const report = inspect(opts());
  assert.equal(report.upstream.behind, 1);
  assert.deepEqual(problems(report), []);
});

test("a consumed file changed upstream is drift, and sync repairs it", () => {
  const { upstream, studio, opts } = fixture();
  const head = commit(upstream, { "fixtures/designs/booking.json": '{"b":2}\n' }, "booking v2");
  const found = problems(inspect(opts()));
  assert.equal(found.length, 1);
  assert.match(found[0], /fixtures\/designs\/booking\.json/);

  const summaryFile = path.join(studio, "summary.md");
  const result = sync(opts({ summaryFile }), quiet);
  assert.deepEqual(result.changed, ["booking.json"]);
  assert.equal(fs.readFileSync(path.join(studio, "data/booking.json"), "utf8"), '{"b":2}\n');
  const sources = JSON.parse(fs.readFileSync(path.join(studio, "data/SOURCES.json"), "utf8"));
  assert.equal(sources.upstream.commit, head);
  assert.match(fs.readFileSync(summaryFile, "utf8"), /booking v2/);
  assert.deepEqual(problems(inspect(opts())), []);
});

test("--allow-drift passes on drift or an unreachable rhobuilder, not on a hand edit", () => {
  const { upstream, studio, opts } = fixture();
  const check = (dir, ...flags) => main(["check", "--upstream-dir", dir, "--root", studio, ...flags]);
  commit(upstream, { "registry/primitives.json": '{"v":2}\n' }, "registry v2");
  assert.match(drift(inspect(opts())), /registry\/primitives\.json/);
  assert.equal(check(upstream), 1);
  assert.equal(check(upstream, "--allow-drift"), 0);
  const gone = path.join(studio, "no-such-checkout");
  assert.equal(check(gone), 1);
  assert.equal(check(gone, "--allow-drift"), 0);

  fs.writeFileSync(path.join(studio, "data/primitives.json"), '{"v":"edited"}\n');
  assert.equal(check(upstream, "--allow-drift"), 1);
  assert.equal(check(gone, "--allow-drift"), 1);
});

test("a hand-edited vendored file fails the check and blocks sync", () => {
  const { studio, opts } = fixture();
  fs.writeFileSync(path.join(studio, "data/primitives.json"), '{"v":"edited"}\n');
  assert.match(problems(inspect(opts())).join("\n"), /edited by hand/);
  assert.throws(() => sync(opts(), quiet), /hand-edited/);
});

test("a recorded copy that rhobuilder never had at the pin fails", () => {
  const { studio, opts } = fixture();
  const fake = '{"v":"forged"}\n';
  fs.writeFileSync(path.join(studio, "data/primitives.json"), fake);
  const file = path.join(studio, "data/SOURCES.json");
  const sources = JSON.parse(fs.readFileSync(file, "utf8"));
  sources.vendored["primitives.json"].sha256 = sha(fake);
  fs.writeFileSync(file, JSON.stringify(sources));
  assert.match(problems(inspect(opts())).join("\n"), /not what rhobuilder had at the pinned commit/);
});

test("sync with nothing consumed changed leaves the pin alone unless --bump", () => {
  const { upstream, studio, pin, opts } = fixture();
  const head = commit(upstream, { "README.md": "hi\n" }, "docs");
  assert.equal(sync(opts(), quiet).pinned, false);
  const read = () => JSON.parse(fs.readFileSync(path.join(studio, "data/SOURCES.json"), "utf8")).upstream.commit;
  assert.equal(read(), pin);
  assert.equal(sync(opts({ bump: true }), quiet).pinned, true);
  assert.equal(read(), head);
});

test("the sync script never writes to the upstream repository", () => {
  const { upstream, opts } = fixture();
  commit(upstream, { "registry/primitives.json": '{"v":2}\n' }, "registry v2");
  const before = git(upstream, "rev-parse", "HEAD") + git(upstream, "status", "--porcelain");
  sync(opts(), quiet);
  assert.equal(git(upstream, "rev-parse", "HEAD") + git(upstream, "status", "--porcelain"), before);
});
