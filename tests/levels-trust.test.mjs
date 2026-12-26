import assert from "node:assert/strict";
import { test } from "node:test";
import { LEVELS, chooseLevel } from "../src/levels.js";
import {
  PEOPLE, SAMPLE_RATINGS, YOU, parseChoices, readVotes, trustLevels, trustedThrough, weighReviews,
} from "../src/trust.js";


test("a new browser starts Simple; a link beats the saved level; junk is ignored", () => {
  assert.deepEqual(LEVELS.map((level) => level.id), ["simple", "advanced", "expert"]);
  assert.equal(chooseLevel(null, null), "simple");
  assert.equal(chooseLevel(null, "expert"), "expert");
  assert.equal(chooseLevel("advanced", "expert"), "advanced");
  assert.equal(chooseLevel("admin", "root"), "simple");
});

test("nobody is trusted until you choose someone", () => {
  const level = trustLevels({ ...SAMPLE_RATINGS, [YOU]: {} }, [YOU]);
  for (const { id } of PEOPLE) assert.equal(level[id], 0);
  assert.deepEqual(weighReviews(level, "faulty", YOU), { good: 0, problem: 0 });
});

test("trust falls by at least one at every step and can be explained", () => {
  const ratings = { ...SAMPLE_RATINGS, [YOU]: { maya: 4 } };
  const level = trustLevels(ratings, [YOU]);
  assert.deepEqual(level, { you: 5, maya: 4, ines: 3, theo: 2, kofi: 1, scan: 0 });
  assert.equal(trustedThrough(ratings, level, "ines"), "maya");
  assert.equal(trustedThrough(ratings, level, "kofi"), "theo");
  assert.equal(trustedThrough(ratings, level, "scan"), null);
  assert.deepEqual(weighReviews(level, "faulty", YOU), { good: 3, problem: 7 });
});

test("each viewer has their own reading of the same ratings", () => {
  const ratings = { ...SAMPLE_RATINGS, [YOU]: { scan: 1 } };
  assert.deepEqual(trustLevels(ratings, [YOU]), { you: 5, scan: 1, ines: 0, maya: 0, theo: 0, kofi: 0 });
  assert.deepEqual(trustLevels(ratings, ["ines"]), { ines: 5, maya: 4, theo: 2, kofi: 1, scan: 0, you: 0 });
});

test("strangers cannot lift each other, and a forged rating is capped", () => {
  const level = trustLevels({ a: { b: 99 }, b: { a: 99 }, you: { c: 99 }, c: { d: 99 } }, ["you"]);
  assert.deepEqual(level, { a: 0, b: 0, you: 5, c: 4, d: 3 });
});

test("saved trust choices are validated", () => {
  assert.deepEqual(parseChoices('{"maya":4,"theo":9,"kofi":"2","__proto__":3,"eve":1}'), { maya: 4 });
  assert.deepEqual(parseChoices("not json"), {});
  assert.deepEqual(parseChoices(null), {});
});

test("the vote counts one each, and trust only weighs what the viewer's own people chose", () => {
  const votes = { a: "park", b: "pool", c: "pool", group: "park" };
  const ratings = { a: { group: 4 }, group: { b: 1 } };
  assert.deepEqual(readVotes(votes, trustLevels(ratings, ["a"]), "a"), { plain: [["park", 2], ["pool", 2]], trusted: [["park", 4], ["pool", 1]] });
  assert.deepEqual(readVotes(votes, trustLevels(ratings, ["c"]), "c"), { plain: [["park", 2], ["pool", 2]], trusted: [] });
});
