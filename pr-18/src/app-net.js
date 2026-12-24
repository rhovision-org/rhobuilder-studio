// The drawn app on a test network, for people at different computers.
// The contract there decides everything, as it does in the page; this only
// carries what one person sends and reads what anybody may read.

import { peopleIn, quote, rholangOfApp } from "./app-contract.js";
import { messagesOf, verdictOf } from "./app-run.js";
import { literalOf } from "./runner.js";

const APP = /^rho:id:[a-z0-9]{10,120}$/;
const ADDRESS = /^1111[1-9A-HJ-NP-Za-km-z]{44,56}$/;
export const isApp = (uri) => APP.test(uri ?? "");
export const isAddress = (text) => ADDRESS.test(text ?? "");

// The most a step may cost, in the smallest unit of test money. What is not used
// comes back. Purchase approval took about 100 000 to set up and 40 000 a step.
const SET_UP = 10_000_000;
const STEP = 3_000_000;
const LATEST = 20; // how many cases are read, newest first

// Free test money is fetched when there is too little left, not for every step.
async function pay(chain, limit, say) {
  if (await chain.balance() >= limit) return;
  say("Getting free test money…");
  await chain.fund();
}

/** Put the drawing on the network. Resolves to where it is there. */
export async function putApp(chain, design, registry, say = () => {}) {
  const term = rholangOfApp(design, registry);
  await pay(chain, SET_UP, say);
  say("Sending the app. This can take a minute…");
  const [uri] = await chain.deploy(term, SET_UP);
  return uri;
}

/**
 * Use an app that is on the network, as the person `chain` belongs to. The same
 * shape as startApp() gives, for one person instead of everybody:
 *   me, owner, named   this person's address, the setter's, and who may play what
 *   read()             everything at once: { cases, holds }
 *   name({ role, address })   say who plays a part (only the setter can)
 */
export async function openApp(chain, uri, input, registry, say = () => {}) {
  if (!isApp(uri)) throw new Error("That is not the address of an app.");
  const design = structuredClone(input);
  const { roles, starts, active, questions } = peopleIn(design, registry);
  const message = messagesOf(questions, (ask, value) => literalOf(ask, value, (address) => isAddress(address) && address));
  const parts = [...design.components, ...design.resources].map(({ id }) => id);
  const look = parts.map((id) => `new r in { app!("look", ${quote(id)}, *r) | for (@held <- r) { return!(["holds", ${quote(id)}, held]) } }`);
  const everything = `new return, rl(\`rho:registry:lookup\`), found, cases in {
  rl!(\`${uri}\`, *found) |
  for (app <- found) {
    new r in { app!("people", *r) | for (@(owner, named) <- r) { return!(["people", owner, named]) } } |
    contract cases(@n, @left) = {
      if (n > 0 and left > 0) {
        new r in { app!("see", n, *r) | for (@item <- r) { return!(["case", item]) } } | cases!(n - 1, left - 1)
      }
    } |
    new r in { app!("cases", *r) | for (@n <- r) { cases!(n, ${LATEST}) } }${look.map((line) => ` |\n    ${line}`).join("")}
  }
}`;

  const app = {
    chain, uri, roles, starts, active, questions,
    me: chain.address, owner: null, named: {}, people: [], number: 0,
    block: () => app.number,
    async read() {
      const { values, block } = await chain.ask(everything);
      const [, owner, named] = values.find(([kind]) => kind === "people") ?? [];
      if (!owner) return null;
      app.owner = owner;
      app.named = named;
      app.number = block + 1; // the block the next step will be in
      app.people = active.filter((role) => starts.includes(role) || named[role]?.includes(app.me)).map((actor) => ({ name: app.me, actor }));
      return {
        cases: values.filter(([kind]) => kind === "case").map(([, item]) => item).sort((a, b) => a.number - b.number),
        holds: values.filter(([kind]) => kind === "holds").filter((found) => found.length === 3).map(([, id, value]) => [id, value]), // nothing to tell is left out
      };
    },
  };
  for (const [step, write] of Object.entries(message)) {
    app[step] = async (what) => {
      const send = write(what);
      await pay(chain, STEP, say);
      say("Sending. The network needs a moment to agree…");
      return verdictOf(await chain.deploy(`new rl(\`rho:registry:lookup\`), id(\`rho:rchain:deployerId\`), out(\`rho:rchain:deployId\`), found in {
  rl!(\`${uri}\`, *found) | for (app <- found) { ${send} }
}`, STEP));
    };
  }
  return app;
}
