# Visual RhoBuilder

**Demo v0.1 — draw how an app works, run it step by step on the same graph, and get a design rhobuilder accepts.**

Live demo: **https://visual.rholo.org/**

Owner: **@jimscarver**. This repository is the dedicated visual surface for RhoBuilder designs. It consumes
RhoBuilder through stable seams and does not add crates, renderer ABIs or publication protocols to
the core builder.

![Visual RhoBuilder demo](docs/demo.png)

## One graph: draw it, run it, check it

The page opens on a process graph. Everything happens on that graph.

1. **Run it.** Press **Play** and watch people move through the process. The first example lets two
   guests look at one seat before either takes it, so both are promised it. **Make it fair** adds the rule
   that one owner checks and changes the seat in a single step, and runs it again.
2. **Draw your own.** **Make your own** starts empty. Add people, steps, records, new parts and the building
   blocks that already exist on rholo, and drag from one to another to connect them.
3. **Try to break it.** Send two of each person, change who goes first, click a waiting circle to let that
   person go next, or let **Try every order** look for an order that goes wrong and play it back.
4. **Check it.** The page says what is left to do, in plain words. The check is rhobuilder's own
   (`design check`: the validation and the reuse gate), compiled to WebAssembly from a pinned commit.
5. **Take it further.** The **Rholang** tab shows the same starting contracts `rhobuilder new` writes.
   **Save design.json** for the `rhobuilder` command, or **Copy link** to send the whole design to somebody.
   **Open** reads any `rhobuilder.design/v1` file and keeps fields it does not know.

Every run on the drawing is a **model trace only, not Rholo execution evidence**. The page does not prove an app,
and the generated contracts are scaffolds until you write what the new parts do. Drawing and trying out need no
wallet, key, chain or server, and designs stay in the browser. Only **Put it on the testnet** uses a network.

### How a run works

- Every person who is not waiting for somebody else starts at once.
- A box first uses the records it is connected to, then sends to all its other connections in parallel.
  After a refusal it sends only along "only if refused" connections.
- **Wait for all** continues when every connection into it has delivered.
- A record whose owner decides is checked and changed in one step. Without that rule it takes two steps,
  look and then change, and somebody else can come in between. The rule is a `concurrency` entry in the design.
- **Try every order** explores the orders up to a limit and says when it did not finish.

| File | Part |
|---|---|
| `index.html`, `styles.css`, `src/app.js` | the page |
| `src/process.js` | runs any design step by step, no DOM |
| `src/design-model.js` | editing operations on the design document, no DOM |
| `src/engine.js`, `engine/engine.wasm` | rhobuilder in the browser |
| `engine/` | the wrapper's source and the pinned commit (`npm run engine:build` rebuilds it) |
| `scripts/engine-parity.mjs` | compares the engine with the `rhobuilder` command; runs in CI |

`engine/` contains rhobuilder code and is licensed AGPL-3.0-only ([engine/LICENSE](engine/LICENSE)). The
rest of the repository stays MIT.

## Draw a whole app and try it

The whole drawing runs as one decentralized app, in the style of an orchestration designer such as BizTalk but without a
server in the middle. Open the example **Purchase approval**, press **Start the app**, and answer as the buyer, the
approver and the supplier. The drawing lights up along the way each case takes.

| On the drawing | In the running app |
|---|---|
| Person | The work waits for that person. Whoever sets the app up names who plays each part; anybody can begin. Questions on their connections become a form. |
| Decide | Takes one way, by what people answered. One way is "otherwise". |
| Wait for all / First to come | Goes on when everything has arrived, or with whichever comes first. |
| "goes back and repeats" | Asks an earlier person again, in the same case. Every circle must have a person in it. |
| "if it takes too long" | After a number of blocks anybody may point out that a person is too late. Nothing on a chain happens by itself. |
| "to undo it if called off", Call it off | When a case is called off, or something is refused and the drawing does not say what then, what was done is undone, last things first. |
| Record | Checked and taken in one step, always. |
| New part with logic | The same contract as below, called by the process. |

**Download the app** gives the Rholang that runs. Each box is a contract on a private name and each connection a message,
so nobody has to move things along. It is run by rholo's own interpreter in the page: that is not a network, and nobody has
reviewed the contract. **Play** and **Try every order** still use the model trace, which does not know people's answers and so
treats every way out of a decision as possible.

Not covered yet: real money, existing rholo blocks (they say yes to everything, and the page says which), private answers
(everything in a case can be read by anyone), and a process inside a process.

### Put it on the testnet

**Put it on the testnet** (next to **Start the app**, at every level) sends the same contract to rholo's public test network,
[testnet.rhobot.net](https://github.com/rhovision-org/rholo/blob/dev/docs/src/node/testnet.md), so that people can use the app
from different computers.

1. Press it, read what it means, and press **Put it there**. The page gets free test money and sends the app.
2. **Copy the link for others** gives a link with the drawing and the app's address. Whoever opens it uses that same app.
   Anybody with the link can begin.
3. The other parts are given out by whoever put the app there. People press **Copy my address** and send it to them, and they
   paste it under **Who may do what**. The contract checks this, not the page.
4. Each person sees what waits for them, and the page looks for news every few seconds.

Every browser makes its own key for this and keeps it in its own storage. Only signatures leave the browser, and each is
valid on this one chain only. The key is for test money: clearing the browser's data loses it, and with it the person's parts.
Everything in an app can be read by anybody. An app on the network cannot be changed or taken back, a part once given cannot be
taken away, and the testnet can be wiped at any time. A changed drawing is a new app. The link's drawing is not checked against
the contract, so open links only from people you trust. There is no mainnet and no real money here.

| File | Part |
|---|---|
| `src/app-contract.js` | what is missing from a drawing, and the Rholang it becomes |
| `src/app-run.js` | the running app: begin, act, too late, look |
| `src/network.js` | the client for a rholo node: signs with rholo's own code, sends, and waits for the answer |
| `src/app-net.js` | the same app on a network, for one person at a time |
| `src/app-view.js`, `app-view.css` | the to-do list for each person |
| `src/flow-form.js` | questions, conditions and time limits on a connection |

The new settings are extra fields of the design file (`asks`, `when` and `wait` on a connection, `begins` on a person).
rhobuilder ignores them.

## Write what a new part does

A new part starts as an empty contract. Its form asks, in plain choices, what the part remembers and, for each
action, who may do it, what must be true first and what changes. No Rholang is typed.

- The choices become one Rholang contract that takes the place of rhobuilder's scaffold for that part
  (`contracts/src/30_*.rho`). Download it over the scaffold after `rhobuilder new`.
- The contract keeps everything in one cell. An action either finishes completely or is refused with a reason
  and changes nothing, so two people cannot both take the last place. It learns who is asking from the deploy,
  not from what the caller says. Numbers cannot go below zero, and anyone can read what a part remembers.
- Press **Play** and the part answers people on the graph, run by **rholo's own interpreter**, compiled to
  WebAssembly from a pinned commit, inside the page. If an action asks something, the page asks you. That shows
  what the contract does. It is not a network: no blocks, fees, signatures or other contracts, and it
  proves nothing about a deployment.

**Try every order** does not ask the contracts: there every part says yes.

Not covered yet: calling another part from inside a part, existing rholo blocks, moving money, and reading back a
contract edited by hand. Records on the drawing keep rhobuilder's scaffold, which lets anyone change them, so keep
what matters inside the part.

| File | Part |
|---|---|
| `src/logic.js` | the choices, what is missing from them, and the Rholang they become |
| `src/logic-form.js`, `logic-form.css` | the form |
| `src/runner.js`, `runner/pkg/` | running a design's parts |
| `runner/` | the interpreter's wrapper and the pinned rholo commit (`npm run runner:build` rebuilds it) |
| `data/voting.json` | a vote of a group or organization, with trust beside it |
| `data/trust.json` | trust alone, among a person, a group, an organization and a federation |

## Part of the RhoVision collective intelligence

RhoVision's vision is collective intelligence: autonomous people, and the bots that speak for them,
thinking and deciding together with no central server, so that a group is smarter than any one of its
members. **Autonomy is the key.** You own your identity, your story, your room and your vote; the
collective is what forms between members who stay themselves. **Trust is built, not assumed:** members vouch for each other, and those ratings form trust networks that weigh what each one says. **There is anonymity in numbers:** groups are people, and what a group shares outward is counts, statistics and results, protecting each member's privacy; anonymous voting within groups is planned for QuantumOS and for public or private chains. EIES research found four things a collective intelligence needs: **privacy, anonymity, autonomy and messaging**. Success follows Einstein's formula, A = x + y + z: work hard (easily), play hard, and keep your mouth shut. Whatever we say in public is a commitment open to criticism, so we speak freely in groups we trust. Personal goals and habits stay private ([success frameworks](https://github.com/rhovision-org/quantum-os/blob/main/docs/success-frameworks.md)). Joining it takes five moves:
**make your bot**, **open your room**, **invite people**, **form groups**, and **query your groups**.
[MyBot.md](https://github.com/rhovision-org/quantum-logical-framework/blob/main/MyBot.md#the-path-into-the-collective) walks through all five, starting with the bot.

**Where Visual RhoBuilder fits:** a group deciding to build something should see what it is agreeing to. Visual RhoBuilder shows an app design, its dependencies and its races in the browser, before anything is deployed and with no wallet.

| Repository | Live | Its part in the collective |
|---|---|---|
| [quantum-os](https://github.com/rhovision-org/quantum-os) | [rhovision-org.github.io/quantum-os](https://rhovision-org.github.io/quantum-os/) | **Your room.** Peer-to-peer rooms where you invite people, form groups, poll and decide, with AI agents as members. Your bot runs here |
| [quantum-logical-framework](https://github.com/rhovision-org/quantum-logical-framework) | [rhovision-org.github.io/quantum-logical-framework](https://rhovision-org.github.io/quantum-logical-framework/) | **The logic underneath**, machine-checked in Lean. Home of [MyBot.md](https://github.com/rhovision-org/quantum-logical-framework/blob/main/MyBot.md), the guide to making your bot |
| [rhogov](https://github.com/rhovision-org/rhogov) | [rhovision-org.github.io/rhogov](https://rhovision-org.github.io/rhogov/) | **Groups that outlast a room**: membership, liquid democracy, trust and councils on chain |
| [rholo](https://github.com/rhovision-org/rholo) | [rholo.org](https://rholo.org) | **The record**: the chain node that keeps what a group decides when it has to last. Opt-in; rooms work without it |
| [BYOID](https://github.com/rhovision-org/BYOID) | [rhovision-org.github.io/BYOID](https://rhovision-org.github.io/BYOID/) | **Your identity**, owned by you and carried into every room, group and app |
| [rhobuilder](https://github.com/rhovision-org/rhobuilder) | [rhovision-org.github.io/rhobuilder](https://rhovision-org.github.io/rhobuilder/) | **Your group's apps**: design the new part of a rholo app and reuse what already exists |
| **visual-rhobuilder** (this repository) | [visual.rholo.org](https://visual.rholo.org/) | **See an app design** and its races before anything is deployed, with no wallet |
| [r-gen](https://github.com/rhovision-org/r-gen) | [rhovision-org.github.io/r-gen](https://rhovision-org.github.io/r-gen/) | **Work a community judges together**: claims, validations and provenance (CoEngineers and Ingenesist) |
| [rhovision-org.github.io](https://github.com/rhovision-org/rhovision-org.github.io) | [rhovision-org.github.io](https://rhovision-org.github.io/) | **Rholang documentation**, the language the collective's contracts are written in |
| [jimscarver.github.io](https://github.com/jimscarver/jimscarver.github.io) | [jimscarver.com](https://jimscarver.com/) | **Jim's site.** Talk to Jimbot, the first bot, at [jimscarver.com/talk](https://jimscarver.com/talk/) |

## Quick start

```sh
git clone https://github.com/rhovision-org/visual-rhobuilder.git
cd visual-rhobuilder
python3 -m http.server 8080
# open http://localhost:8080/
```

Or use the live GitHub Pages demo above.

### Build the deployable artifact

```sh
npm run build
python3 -m http.server 8080 --directory dist
# open http://localhost:8080/
```

`npm run build` validates the vendored JSON and writes a self-contained `dist/` with a
`build.json` manifest (version, commit, SHA-256 per file). The Pages workflow deploys `dist/`, not
the repository root.

### Levels: Simple, Advanced, Expert

The same page works for a child and for the people leading a build. The switch in the header uses the
[quantum-os levels](https://github.com/rhovision-org/quantum-os/blob/main/docs/experience-tiers.md):

| Level | For | Shows |
|---|---|---|
| **Simple** (new browsers) | Everyone, a child included | The process graph, one sentence about what just happened, **Play** and **Make it fair** |
| **Advanced** | People shaping a design together | Adds drawing and editing, the order of the run, the trace, the check, tests and Rholang |
| **Expert** | Those leading a build | Everything, adding pinned versions, connection kinds, race classes and demo gates |

A level changes what is shown, never what you are allowed to do, and anyone can pick any of them.
`?level=expert` in a link opens that level for one visit.

**Who do you trust to check this?** models
[FreeTrust](https://github.com/rhovision-org/FreeTrust), the freedom to trust. Trust starts
when a person or a bot rates another. You choose sample people, and trust passes on through them,
dropping by at least one level each step. **See it as** (Advanced and Expert) shows it from
another person's side. A level is always one viewer's reading. A group's rating is what the group
decided, so the demo does not compute one. The rule is quantum-os `trustLevels`, started from the
viewer instead of from a group's admins. The people are made up,
your choices stay in the browser, and no opinion changes a test result. It is not the independent
review of gate A03.

### Trust in your own design

**+ Trust** (Advanced and Expert) adds one part to any design, in which anybody rates anybody from 0 to 5. A person,
a bot, a group or organization, and a federation are all the same to it: each acts from its own address, and
trust passes on through them by the same rule. How a group decides on its ratings is up to the group.

- The contract keeps a rating under whoever gave it, so nobody can rate in somebody else's name, or rate themselves.
- **Who trusts whom?** under the graph shows it from any side, and changing a rating there really calls the contract,
  on rholo's interpreter in the page. Ratings stay when you play again.
- If the design has a vote, the panel shows the count, one vote each, and next to it what the ones you trust chose.
  Ratings never change the count.

Open `?design=trust` for trust alone, or `?design=voting` for a vote of a group or organization with trust beside it.

### Help

**Help** in the header opens step-by-step help next to the drawing: getting started, drawing and running an app,
using it with rhobuilder, deploying, trust and levels, and a short path for a child, a group or organization member, the person who draws
the app, a developer and a group or organization leader. **Show me** points at the button on the page. `?help=deploy` in a link opens a topic.
The words are in `src/help-topics.js`; change them when a button or what it does changes.

### Demo script

1. Press **Play**. Both guests see the seat free, both take it, and the graph turns red.
2. Press **Make it fair**. The same graph runs again: one guest gets the seat, the other is told no.
3. Open **Ticket sale** from the examples: seat and payment side by side, a join, and a refund after a refusal.
4. Choose **Advanced**, set the order to **One after another** on the first example, and see the defect hide.
   Press **Try every order** and it is found and played back.
5. Press **Make your own**, connect a person to a part and a part to a record, and press **Play**.

## Staying in step with rhobuilder

Visual RhoBuilder is pinned to [rhovision-org/rhobuilder](https://github.com/rhovision-org/rhobuilder) and kept
there automatically: a daily workflow opens a sync PR when rhobuilder changes a file Visual RhoBuilder
consumes, and CI shows red until that PR merges. The pre-push hook refuses hand-edited copies and failing
tests, and only warns when rhobuilder has moved on. The commands and rules are in [CONTRIBUTING.md](CONTRIBUTING.md).

```sh
npm run preview            # build, test, serve http://localhost:8080/
npm run upstream:status    # how far rhobuilder has moved since our pin
npm run check              # vendored files + build + tests; run before every push
```

## Alice and Bob’s ride

Open **Ride commitment recovery** from the Visual RhoBuilder header to follow six linked records across the Playground and Testnet model owners. Drop Bob’s confirmation reply, reload the page, and inspect the original receipt before recording fulfillment. The browser uses IndexedDB. A separate loopback test exercises process loss, disk persistence and concurrent retries with two HTTP owners.

[Walkthrough, commands, evidence and compatibility matrix](docs/cooperation/README.md)

## Trying a pull request

Every PR opened from a branch of this repository gets a live preview at
`https://visual.rholo.org/pr-<number>/`. A comment on the PR carries the
link, it refreshes on each push, and it is removed when the PR closes. Nothing needs to be installed
to review the interface: open the link. (PRs from forks are not previewed.)

## Feedback

The live interface has **Add an issue** in the header and footer. The link opens a new
`rhovision-org/visual-rhobuilder` issue with the design's name, the order, step and outcome prefilled.

Direct link: **https://github.com/rhovision-org/visual-rhobuilder/issues/new**

## Boundary: what lives here vs. the core builder

**Consumed from `rhovision-org/rhobuilder`:**

- `registry/primitives.json` (vendored, hash-recorded)
- the `rhobuilder.design/v1` fixture format
- `fixtures/designs/booking.json` (vendored, hash-recorded)
- the reuse-gate classifications and typed-dependency vocabulary
- CLI JSON output as the future import/export seam

**Stays out of the core builder:**

- no new Rust crates
- no renderer ABI
- no custom on-chain publication protocol
- no changes to the core gate or registry
- no second scaffold generator: the starting contracts are rhobuilder's. Only the logic of a new part is written
  here, in place of its empty scaffold

If a later upstream hook is needed, it should be a small, isolated issue in `rhobuilder` with a
concrete test. This repository can then adapt without changing the core roadmap by default.

## Demo gates

| Gate | Status | Evidence |
|---|---|---|
| **A01** Wallet-free design | Pass | Drawing, checking and trying out use no keys, wallet or chain. A test key is made only for **Put it on the testnet** |
| **A06** Reuse fidelity | Pass | `rshare.booking` and `rcash.account-factory` loaded from vendored `primitives.json` |
| **A08** Races visible | Pass | Typed connections, one line per shared record, the conflict marked on the graph |
| **A09** Intentional contention | Pass | Controlled contention is told apart from a confirmed defect |
| **A10** Negative race witness | Pass | Look-then-take gives one seat to two guests, and trying every order finds it |
| **A11** Exploration honesty | Pass | Model-only label on every run; no execution or proof claim |

Deferred to later milestones: Rholang lowering/compilation (`M4`), independent off-chain review
attestations (`A03`), and Rholo devnet publication/recovery (`M5–M6`). The current repository does
not claim those gates.

## Examples

- `data/faulty-booking.json`: two independent look-then-take paths, derived from the upstream booking fixture.
- `data/safe-booking.json`: one owner decides, with one grant and one refusal.
- `data/ticket-sale.json`: two things in parallel, a join and a refund.

## Tests

```sh
npm test
npm run build
```

The Node test suite covers:

- look-then-take promises one seat twice, and the owner rule repairs the same graph in every order;
- joins, refusals, lost changes, waiting people, loops and joins that never fill;
- editing operations, and that the designs made with them pass rhobuilder's check;
- the examples pass rhobuilder's check and use registered primitives;
- vendored file hashes match `data/SOURCES.json`.

No browser or network dependency is required for tests.

## Data provenance

See [`data/SOURCES.json`](data/SOURCES.json). The vendored files are exact copies of:

- `registry/primitives.json` from `rhovision-org/rhobuilder`;
- `fixtures/designs/booking.json` from the same commit.

The faulty and safe models are derived fixtures, not upstream claims. The upstream commit and the
SHA-256 of each vendored file are recorded and checked in CI.

## Repository map

```text
index.html                  the page
design.html                 sends old designer links to the page
styles.css                  the look
src/app.js                  graph, editing, run controls and results
src/process.js              runs any design on its graph, step by step
src/design-model.js         editing operations
src/engine.js, engine/      rhobuilder's check and contracts in the browser
src/levels.js               Simple / Advanced / Expert
src/help-topics.js, help.js the Help menu: its words, and the panel
src/trust.js, trust-view.js FreeTrust model and panel: trust that starts from the viewer
data/primitives.json        vendored upstream registry snapshot
data/booking.json           vendored upstream booking fixture
data/faulty-booking.json    example: look, then take
data/safe-booking.json      example: one owner decides
data/ticket-sale.json       example: parallel, join, refund
data/voting.json, trust.json examples: a vote with trust, and trust alone
data/SOURCES.json           provenance and hashes
tests/                      data, model, process and upstream-tether tests
scripts/build.mjs           static artifact builder and build manifest
scripts/upstream.mjs        rhobuilder pin: status, alignment check, sync
scripts/pages-publish.sh    publishes the demo and PR previews to gh-pages
docs/demo.png               demo screenshot
dist/                       generated deployment artifact (gitignored)
```

## Issue #19

This repository is the relocation proposed in
[rhobuilder#19](https://github.com/rhovision-org/rhobuilder/issues/19): the visual model, simulator
and review workbench evolve here, using the builder's stable seams. The first demo covers
drawing, running and checking a design; the full compiler, independent review and publication
protocols remain future milestones in this repository.

## License

MIT, except `engine/` (rhobuilder) and `runner/` (rholo), which are AGPL-3.0-only. See [LICENSE](LICENSE),
[engine/LICENSE](engine/LICENSE) and [runner/LICENSE](runner/LICENSE).
