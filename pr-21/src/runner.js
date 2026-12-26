// Run the logic of a design's new parts on rholo's own interpreter, compiled to
// WebAssembly (runner/). It runs in this page's memory: no network, no wallet,
// no fees and no blocks. It is a try-out, not evidence of anything on rholo.

import { crowdOf } from "./design-model.js";
import { logicOf, withLogic } from "./logic.js";

let ready;

/** The compiled module. `source` is only needed outside a browser, where it cannot be fetched. */
export function loadInterpreter(source) {
  return (ready ??= load(source).catch(() => {
    ready = null; // a failed download may be tried again
    throw new Error("rholo's interpreter could not be loaded. Check the connection and try again.");
  }));
}

async function load(source) {
  const module = await import("../runner/pkg/runner.js");
  await module.default(source && { module_or_path: source });
  return module;
}

export const SETTER = "whoever set it up";
export const SOURCE = "run by rholo's interpreter in your browser, not on a network";

// At least two of each person in the design, so that "once each" can be tried.
export function peopleOf(design) {
  const actors = design.actors.length ? design.actors : [{ id: "person" }];
  return [
    { name: SETTER, actor: null },
    ...actors.flatMap((actor) => Array.from({ length: crowdOf(actor, true) }, (_, index) =>
      ({ name: `${actor.id} ${index + 1}`, actor: design.actors.length ? actor.id : null }))),
  ];
}

// The interpreter's answers as plain values. Addresses become people again.
export function plain(value, names) {
  if (typeof value === "string") return names.get(value) ?? value;
  if (value === null || typeof value !== "object") return value;
  if (value.int !== undefined) return Number.isSafeInteger(Number(value.int)) ? Number(value.int) : value.int;
  if (value.map) return Object.fromEntries(value.map.map(([key, item]) => [plain(key, names), plain(item, names)]));
  const items = value.list ?? value.tuple ?? value.set;
  return items ? items.map((item) => plain(item, names)) : "…";
}

/** An answer as Rholang. `addressOf(person)` gives the person's address, if there is such a person. */
export function literalOf(ask, value, addressOf) {
  if (ask.type === "person") {
    const address = addressOf(value);
    if (!address) throw new Error(`“${ask.name}” needs a person who can use this app.`);
    return `"${address}"`;
  }
  if (ask.type === "number" && !Number.isSafeInteger(value)) throw new Error(`“${ask.name}” needs a whole number.`);
  if (ask.type === "yesno" && typeof value !== "boolean") throw new Error(`“${ask.name}” needs yes or no.`);
  if (ask.type === "text" && (typeof value !== "string" || value.includes('"'))) throw new Error(`“${ask.name}” needs words without a double quote.`);
  return ask.type === "text" ? `"${value}"` : String(value);
}

const PRELUDE = "rl(`rho:registry:lookup`), id(`rho:rchain:deployerId`), out(`rho:rchain:deployId`)";

/**
 * One private world with the people of a design in it. `deploy(term, person)`
 * resolves to the one answer a term gives on its deploy id. `literal(ask, value)`
 * writes an answer to a question as Rholang.
 */
export async function openWorld(design, source) {
  const { Runner } = await loadInterpreter(source);
  const world = await Runner.create();
  const people = peopleOf(design);
  const names = new Map(people.map(({ name }) => [world.address(name), name]));
  let last = Promise.resolve();

  // One at a time, as deploys in a block are.
  const deploy = (term, person) => {
    const next = last.then(async () => {
      const { replies, error } = JSON.parse(await world.deploy(term, person));
      if (error) throw new Error(error);
      if (replies.length !== 1) throw new Error("the contract did not answer");
      return plain(replies[0], names);
    });
    last = next.catch(() => {});
    return next;
  };

  const literal = (ask, value) => literalOf(ask, value, (name) => people.some((person) => person.name === name) && world.address(name));

  return { people, deploy, literal, address: (name) => world.address(name), setBlock: (number) => world.set_block(number) };
}

/**
 * Start a run. `files` are rhobuilder's generated files for this design.
 * Only parts with finished logic are installed; `run.parts` names them.
 *
 * act() performs one action and resolves to one event:
 *   { person, actor, component, action, inputs, ok, reason, before, after, source }
 * or to null if the part has no finished logic or no such action. `before` and
 * `after` are what the part remembers. A refusal leaves them equal.
 */
export async function startRun(input, files, source) {
  const design = structuredClone(input); // edits after this do not reach the run
  const { people, deploy, literal } = await openWorld(design, source);
  const { files: contracts, written } = withLogic(design, files);
  const uris = new Map();
  const call = (component, send, person) =>
    deploy(`new ${PRELUDE}, found in { rl!(\`${uris.get(component)}\`, *found) | for (part <- found) { ${send} } }`, person);
  const read = (component) => call(component, 'part!("get", *out)', SETTER);

  for (const [id, file] of written) {
    const { setUpBy } = logicOf(design, id);
    uris.set(id, (await deploy(contracts[file], setUpBy ? `${setUpBy} 1` : SETTER))[0]);
  }

  const asksOf = (component, action) => (uris.has(component) && logicOf(design, component).actions.get(action)?.asks) || null;

  return {
    people,
    parts: [...uris.keys()],
    memory: read,
    // The questions an action asks, for building a form. Null: it cannot be run.
    asks: asksOf,
    async act({ person, component, action, inputs = {} }) {
      const asks = asksOf(component, action);
      if (!asks) return null;
      const who = people.find(({ name }) => name === person);
      if (!who) throw new Error(`${person} is not in this run.`);
      const answers = asks.map((ask) => literal(ask, inputs[ask.name])).join(", ");
      const before = await read(component);
      const [ok, reason] = await call(component, `part!("${action}", *id, [${answers}], *out)`, person);
      return { person, actor: who.actor, component, action, inputs, ok, reason: ok ? null : reason, before, after: await read(component), source: SOURCE };
    },
  };
}
