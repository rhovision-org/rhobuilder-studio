import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import {
  alternateSchedule,
  createSimulation,
  invariantReport,
  runAll,
  summary,
  advance,
} from "../src/simulation.js";

const load = (name) => JSON.parse(readFileSync(new URL(`../data/${name}`, import.meta.url), "utf8"));
const faulty = load("faulty-booking.json");
const safe = load("safe-booking.json");

test("faulty A-first reproduces the double-booking witness", () => {
  const state = runAll(createSimulation(faulty, "A-first"), faulty);
  assert.equal(state.done, true);
  assert.equal(state.outcome, "violation");
  assert.equal(state.capacity, -1);
  assert.deepEqual(state.invariant.booked.sort(), ["A", "B"]);
  assert.equal(state.invariant.ok, false);
  assert.equal(state.activeRace, "R-002");
  assert.equal(state.trace.length, 4);
  assert.deepEqual(state.queue, ["A.check", "B.check", "A.reserve", "B.reserve"]);
});

test("faulty B-first has the same defect under the alternate schedule", () => {
  const state = runAll(createSimulation(faulty, "B-first"), faulty);
  assert.equal(state.outcome, "violation");
  assert.equal(state.capacity, -1);
  assert.deepEqual(state.invariant.booked.sort(), ["A", "B"]);
  assert.deepEqual(state.queue, ["B.check", "A.check", "B.reserve", "A.reserve"]);
});

test("safe A-first grants exactly one winner and refuses the loser", () => {
  const state = runAll(createSimulation(safe, "A-first"), safe);
  assert.equal(state.done, true);
  assert.equal(state.outcome, "safe");
  assert.equal(state.capacity, 0);
  assert.deepEqual(state.invariant.booked, ["A"]);
  assert.equal(state.winner, "A");
  assert.equal(state.guests.A.status, "booked");
  assert.equal(state.guests.B.status, "refused");
  assert.equal(state.violations.length, 0);
  assert.equal(state.activeRace, "R-001");
});

test("safe B-first grants B and refuses A", () => {
  const state = runAll(createSimulation(safe, "B-first"), safe);
  assert.equal(state.outcome, "safe");
  assert.deepEqual(state.invariant.booked, ["B"]);
  assert.equal(state.winner, "B");
  assert.equal(state.guests.A.status, "refused");
});

test("stepwise faulty run exposes both stale checks before the first reserve", () => {
  let state = createSimulation(faulty, "A-first");
  state = advance(state, faulty);
  assert.equal(state.guests.A.checked, true);
  assert.equal(state.capacity, 1);
  state = advance(state, faulty);
  assert.equal(state.guests.B.checked, true);
  assert.equal(state.capacity, 1);
  assert.equal(state.trace.length, 2);
  assert.equal(state.done, false);
  state = advance(state, faulty);
  assert.equal(state.capacity, 0);
  state = advance(state, faulty);
  assert.equal(state.done, true);
  assert.equal(state.outcome, "violation");
});

test("alternateSchedule toggles the two supported schedules", () => {
  assert.equal(alternateSchedule("A-first"), "B-first");
  assert.equal(alternateSchedule("B-first"), "A-first");
});

test("unknown schedules are refused", () => {
  assert.throws(() => createSimulation(faulty, "C-first"), /no schedule/);
});

test("summary and invariant report are explicit about model status", () => {
  const state = runAll(createSimulation(faulty, "A-first"), faulty);
  const summaryState = summary(state);
  assert.equal(summaryState.modelTraceOnly, undefined);
  assert.equal(summaryState.outcome, "violation");
  assert.equal(summaryState.capacity, -1);
  assert.equal(summaryState.activeRace, "R-002");
  assert.equal(invariantReport(state).ok, false);
});
