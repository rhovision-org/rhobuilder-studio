import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { GROUPS, TOPICS } from "../src/help-topics.js";
import { LEVELS } from "../src/levels.js";

const read = (path) => fs.readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const page = read("index.html");
const shown = Object.values(TOPICS).flatMap((topic) => topic.steps);
const everyText = Object.values(TOPICS).flatMap(({ intro, note, list, steps }) =>
  [intro, note, ...(list?.[1] ?? []), ...steps.map((step) => step.text)].filter(Boolean));

test("every topic is in the menu once, and every link between topics works", () => {
  const listed = GROUPS.flatMap((group) => group.topics);
  assert.deepEqual([...listed].sort(), Object.keys(TOPICS).sort());
  for (const { then, level } of Object.values(TOPICS)) {
    for (const id of then) assert.ok(TOPICS[id], id);
    if (level) assert.ok(LEVELS.some((item) => item.id === level), level);
  }
});

test("Show me points at something that is on the page", () => {
  for (const { show } of shown.filter((step) => step.show)) {
    assert.match(show, /^[#.][\w-]+$/);
    assert.ok(page.includes(`${show[0] === "#" ? "id" : "class"}="${show.slice(1)}"`), show);
  }
});

test("every name in bold is really written on the page", () => {
  const sources = page + ["app", "app-view", "design-model", "flow-form", "levels", "trust-view"].map((name) => read(`src/${name}.js`)).join("");
  const elsewhere = ["Devnet", "Testnet", "Mainnet"]; // networks, not buttons
  for (const text of everyText) {
    assert.equal(text.split("**").length % 2, 1, `unfinished bold: ${text}`);
    for (const [, name] of text.matchAll(/\*\*(.+?)\*\*/g)) {
      assert.ok(elsewhere.includes(name) || sources.includes(name), `“${name}” is not on the page`);
    }
  }
});
