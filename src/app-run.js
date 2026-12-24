// Runs the whole drawing as one app on rholo's interpreter in this page
// (src/app-contract.js writes it). No network, wallet, fees or blocks: people
// are stand-ins, and block numbers move only when the page says so.

import { peopleIn, quote, rholangOfApp } from "./app-contract.js";
import { logicOf } from "./logic.js";
import { SETTER, openWorld } from "./runner.js";

const PRELUDE = "rl(`rho:registry:lookup`), id(`rho:rchain:deployerId`), out(`rho:rchain:deployId`)";

/** What people ask of the app, as the message to send. The same in this page and on a network. */
export function messagesOf(questions, literal) {
  const answers = (role, inputs) => questions[role].map((ask) => literal(ask, inputs[ask.name])).join(", ");
  return {
    start: ({ role, inputs = {} }) => `app!("start", ${quote(role)}, *id, [${answers(role, inputs)}], *out)`,
    act: ({ role, number, inputs = {} }) => `app!("act", ${number}, ${quote(role)}, *id, [${answers(role, inputs)}], *out)`,
    late: ({ role, number }) => `app!("late", ${number}, ${quote(role)}, *id, *out)`,
    name: ({ role, address }) => `app!("name", ${quote(role)}, ${quote(address)}, *id, *out)`,
  };
}

/** The app says (true, a case number) or (false, a reason). */
export const verdictOf = ([ok, result]) => (ok ? { ok, reason: null, number: Number.isInteger(result) ? result : null } : { ok, reason: result, number: null });

/**
 * Set the app up and return it. Every person's answers go through the contract,
 * which decides; nothing here moves a case along.
 *
 *   start({ person, role, inputs }), act({ person, role, number, inputs })
 *   late({ person, role, number })      each { ok, reason, number }
 *   cases()   every case: { number, open, who, data, log, off, since }
 *   look(id)  what a record or a part holds
 *   read()    all of that at once: { cases, holds: [[id, value]] }
 *   wait(n)   let n blocks go by
 */
export async function startApp(input, registry, source) {
  const design = structuredClone(input); // edits after this do not reach the app
  const { people, deploy, literal, address, setBlock } = await openWorld(design, source);
  const { roles, starts, active, questions } = peopleIn(design, registry);
  const owner = design.components.map(({ id }) => logicOf(design, id)?.setUpBy).find(Boolean);
  const setter = owner ? `${owner} 1` : SETTER;
  let block = 1;
  setBlock(block);
  const [uri] = await deploy(rholangOfApp(design, registry), setter);
  const call = (send, person) =>
    deploy(`new ${PRELUDE}, found in { rl!(\`${uri}\`, *found) | for (app <- found) { ${send} } }`, person);
  const message = messagesOf(questions, literal);
  const change = async (send, person) => verdictOf(await call(send, person));
  // Everybody on the drawing gets their part, two people each.
  for (const { name, actor } of people) {
    if (actor && active.includes(actor)) await change(message.name({ role: actor, address: address(name) }), setter);
  }

  return {
    people: people.filter(({ actor }) => actor), roles, starts, active, questions, setter,
    block: () => block,
    start: async ({ person, ...rest }) => change(message.start(rest), person),
    act: async ({ person, ...rest }) => change(message.act(rest), person),
    late: async ({ person, ...rest }) => change(message.late(rest), person),
    async cases() {
      const count = await call('app!("cases", *out)', setter);
      const all = [];
      for (let n = 1; n <= count; n += 1) all.push(await call(`app!("see", ${n}, *out)`, setter));
      return all;
    },
    async read() {
      const holds = [];
      for (const { id } of [...design.components, ...design.resources]) holds.push([id, await this.look(id)]);
      return { cases: await this.cases(), holds: holds.filter(([, value]) => value !== null) };
    },
    look: (id) => call(`app!("look", "${id}", *out)`, setter),
    wait(blocks) {
      block += blocks;
      setBlock(block);
    },
  };
}
