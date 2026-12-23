// Deterministic, offline model of the booking witness.
//
// This is a model trace, not Rholo execution evidence.  The same module runs
// in the browser and in Node tests.  No wallet, key, network or chain code is
// imported here.

export const EDGE_KINDS = ["data", "causal", "resource", "authority", "exclusion", "recovery"];

export const EDGE_LABELS = {
  data: "Data",
  causal: "Causal",
  resource: "Resource",
  authority: "Authority",
  exclusion: "Exclusion",
  recovery: "Recovery",
};

const clone = (value) => JSON.parse(JSON.stringify(value));

function guestState() {
  return { status: "idle", checked: false, booked: false };
}

export function createSimulation(design, schedule = "A-first") {
  if (!design?.simulation?.schedules?.[schedule]) {
    throw new Error(`design ${design?.studio?.id || "?"} has no schedule ${schedule}`);
  }
  const initialCapacity =
    Number(design.resources?.find((resource) => resource.id === "slot")?.capacity) || 1;
  const mode = String(design.simulation.mode || "unknown");
  return {
    designId: design.studio?.id || design.app?.slug || "design",
    mode,
    schedule,
    queue: [...design.simulation.schedules[schedule]],
    step: 0,
    initialCapacity,
    capacity: initialCapacity,
    guests: { A: guestState(), B: guestState() },
    owner: { status: mode === "owner-mediated" ? "idle" : "unused" },
    provider: { status: mode === "owner-mediated" ? "awaiting requests" : "not consulted" },
    winner: null,
    trace: [],
    violations: [],
    activeRace: null,
    done: false,
    outcome: "running",
    invariant: null,
  };
}

function roleFor(state, actor) {
  if (actor === "A" || actor === "B") return state.guests[actor];
  if (actor === "owner") return state.owner;
  return state.provider;
}

function recompute(state, design) {
  const booked = Object.entries(state.guests)
    .filter(([, guest]) => guest.booked)
    .map(([id]) => id);
  const capacityOk = state.capacity >= 0 && state.capacity <= 1;
  const singleWinner = booked.length <= 1;
  const ok = capacityOk && singleWinner;
  state.invariant = {
    ok,
    capacity: state.capacity,
    booked,
    checks: [
      {
        id: "capacity",
        label: "capacity <= 1",
        ok: capacityOk,
        detail: `capacity ${state.capacity}`,
      },
      {
        id: "single-winner",
        label: "one winner per slot",
        ok: singleWinner,
        detail: booked.length ? `booked: ${booked.join(", ")}` : "no reservations",
      },
    ],
  };
  if (!ok) {
    state.outcome = "violation";
    state.activeRace = "R-002";
    if (!state.violations.some((violation) => violation.id === "R-002")) {
      state.violations.push({
        id: "R-002",
        title: "Stale check-then-act",
        detail: `capacity ${state.capacity}; ${booked.length} reservations`,
      });
    }
  } else if (state.done) {
    state.outcome = "safe";
    state.activeRace = design.simulation.mode === "owner-mediated" ? "R-001" : null;
  }
  if (state.done) state.provider.status = state.provider.status === "not consulted" ? "not consulted" : "complete";
}

export function advance(state, design) {
  if (state.done) return clone(state);
  const next = clone(state);
  const eventId = next.queue[next.step];
  const event = design.simulation.events[eventId];
  if (!event) throw new Error(`missing simulation event ${eventId}`);

  const actor = event.actor;
  const role = roleFor(next, actor);
  if (event.kind === "check") {
    role.checked = true;
    role.status = "checked";
  } else if (event.kind === "reserve") {
    next.capacity -= 1;
    role.booked = true;
    role.status = "booked";
  } else if (event.kind === "request") {
    role.status = "waiting";
    next.owner.status = "receiving requests";
    next.provider.status = "requests pending";
  } else if (event.kind === "grant") {
    if (next.capacity > 0) {
      next.capacity -= 1;
      next.guests[event.guest].booked = true;
      next.guests[event.guest].status = "booked";
      next.winner = event.guest;
      next.owner.status = `granted ${event.guest}`;
      next.provider.status = `awarded ${event.guest}`;
    } else {
      next.owner.status = "grant refused: no capacity";
      next.violations.push({ id: "grant-overflow", title: "owner granted without capacity" });
    }
  } else if (event.kind === "refuse") {
    next.guests[event.guest].status = "refused";
    next.owner.status = `refused ${event.guest}`;
    next.provider.status = `refused ${event.guest}`;
  }

  next.step += 1;
  next.trace.push({
    n: next.step,
    event: eventId,
    actor,
    kind: event.kind,
    text: event.trace || event.label,
    detail: event.label,
  });
  next.done = next.step >= next.queue.length;
  recompute(next, design);
  return next;
}

export function runAll(state, design) {
  let next = state;
  while (!next.done) next = advance(next, design);
  return next;
}

export function alternateSchedule(schedule) {
  return schedule === "A-first" ? "B-first" : "A-first";
}

export function invariantReport(state) {
  return (
    state.invariant || {
      ok: false,
      capacity: state.capacity,
      booked: [],
      checks: [],
    }
  );
}

export function summary(state) {
  return {
    designId: state.designId,
    mode: state.mode,
    schedule: state.schedule,
    step: state.step,
    total: state.queue.length,
    capacity: state.capacity,
    booked: state.invariant?.booked ?? [],
    winner: state.winner,
    outcome: state.outcome,
    done: state.done,
    activeRace: state.activeRace,
    violations: state.violations,
  };
}
