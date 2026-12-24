// The drawn app on a test network, for people at different computers.
// The contract there decides everything, as it does in the page; this only
// carries what one person sends and reads what anybody may read.

import { peopleIn, quote, rholangOfApp } from "./app-contract.js";
import { messagesOf, verdictOf } from "./app-run.js";
import { NO_MONEY } from "./network.js";
import { literalOf } from "./runner.js";

const APP = /^rho:id:[a-z0-9]{10,120}$/;
const ADDRESS = /^1111[1-9A-HJ-NP-Za-km-z]{44,56}$/;
const INDEX = /^[0-9a-f]{64}$/;
export const isApp = ({ uri, index }) => APP.test(uri ?? "") && INDEX.test(index ?? "");
export const isAddress = (text) => ADDRESS.test(text ?? "");

// The most a step may cost, in the smallest unit of test money. What is not used
// comes back. Purchase approval took about 100 000 to set up and 40 000 a step.
const SET_UP = 10_000_000;
const STEP = 3_000_000;
const LATEST = 20; // how many cases are read, newest first

// Free test money is fetched the first time, and again when it has run out.
async function pay(chain, term, limit, say, waiting) {
  const fund = async () => {
    say("Getting free test money…");
    await chain.fund();
    chain.purse?.fill();
    say(waiting);
  };
  say(waiting);
  if (chain.purse?.empty()) await fund();
  try {
    return await chain.deploy(term, limit);
  } catch (error) {
    if (error.message !== NO_MONEY) throw error;
    await fund();
    return chain.deploy(term, limit);
  }
}

/** Put the drawing on the network. Resolves to where it is there: { uri, index }. */
export async function putApp(chain, design, registry, say = () => {}) {
  const term = rholangOfApp(design, registry);
  const [uri, index] = await pay(chain, term, SET_UP, say, "Sending the app. This can take a minute…");
  return { uri, index };
}

/**
 * Use an app that is on the network, as the person `chain` belongs to. The same
 * shape as startApp() gives, for one person instead of everybody:
 *   me, owner, named   this person's address, the setter's, and who may play what
 *   read()             everything at once: { cases, holds }
 *   name({ role, address })   say who plays a part (only the setter can)
 */
export async function openApp(chain, { uri, index }, input, registry, say = () => {}) {
  if (!isApp({ uri, index })) throw new Error("That is not the address of an app.");
  const design = structuredClone(input);
  const { roles, starts, active, questions } = peopleIn(design, registry);
  const message = messagesOf(questions, (ask, value) => literalOf(ask, value, (address) => isAddress(address) && address));
  let last = null; // what the last settled block said

  const app = {
    chain, uri, roles, starts, active, questions,
    me: chain.address, owner: null, named: {}, people: [], number: 0,
    block: () => app.number,
    async read() {
      const block = await chain.settled();
      if (last?.hash === block.hash) return last.found;
      const where = await block.look(index);
      if (!where) return null;
      const kept = async (places) => Promise.all(Object.entries(places).map(async ([id, name]) => [id, await block.look(name)]));
      const [named, all, holds] = await Promise.all([block.look(where.roles), block.look(where.cases), kept(where.holds)]);
      const latest = Object.entries(all).sort(([a], [b]) => a - b).slice(-LATEST);
      Object.assign(app, { owner: where.owner, named, number: block.number + 1, // the block the next step will be in
        people: active.filter((role) => starts.includes(role) || named[role]?.includes(app.me)).map((actor) => ({ name: app.me, actor })) });
      last = { hash: block.hash, found: {
        cases: (await kept(Object.fromEntries(latest))).map(([, item]) => item).filter(Boolean).sort((a, b) => a.number - b.number),
        // A record with a limited number of places keeps who has them.
        holds: holds.filter(([, value]) => value !== undefined).map(([id, value]) => [id, Array.isArray(value) ? value.length : value]),
      } };
      return last.found;
    },
  };
  for (const [step, write] of Object.entries(message)) {
    app[step] = async (what) => {
      const send = write(what);
      return verdictOf(await pay(chain, `new rl(\`rho:registry:lookup\`), id(\`rho:rchain:deployerId\`), out(\`rho:rchain:deployId\`), found in {
  rl!(\`${uri}\`, *found) | for (app <- found) { ${send} }
}`, STEP, say, "Sending. The network needs a moment to agree…"));
    };
  }
  return app;
}
