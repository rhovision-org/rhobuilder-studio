# Visual RhoBuilder

**Demo v0.1 — a wallet-free visual dependency and race workbench for RhoBuilder designs.**

Live demo: **https://rhovision-org.github.io/visual-rhobuilder/**

Owner: **@jimscarver**. This repository is the dedicated visual surface for RhoBuilder designs. It consumes
RhoBuilder through stable seams and does not add crates, renderer ABIs or publication protocols to
the core builder.

![Visual RhoBuilder demo](docs/demo.png)

## Design your app

**Try it: https://rhovision-org.github.io/visual-rhobuilder/design.html**

1. Add people, records and building blocks that already exist on rholo, and draw how they connect.
2. The page says what is left to do, in plain words. The check is rhobuilder's own (`design check`: the
   validation and the reuse gate), compiled to WebAssembly from a pinned rhobuilder commit.
3. When the check passes, the **Rholang** tab shows the starting contracts, the same files
   `rhobuilder new` writes.
4. **Save design.json** and carry on with the `rhobuilder` command, or **Copy link** to send the whole
   design to somebody. **Open** reads any `rhobuilder.design/v1` file and keeps fields it does not know.

It checks a design. It does not run, test, prove or deploy an app, and the generated contracts are
scaffolds whose new parts still need their logic. Designs stay in the browser.

| File | Part |
|---|---|
| `design.html`, `designer.css`, `src/designer.js` | the page |
| `src/design-model.js` | editing operations on the design document, no DOM |
| `src/engine.js`, `engine/engine.wasm` | rhobuilder in the browser |
| `engine/` | the wrapper's source and the pinned commit (`npm run engine:build` rebuilds it) |
| `scripts/engine-parity.mjs` | compares the engine with the `rhobuilder` command; runs in CI |

`engine/` contains rhobuilder code and is licensed AGPL-3.0-only ([engine/LICENSE](engine/LICENSE)). The
rest of the repository stays MIT.

## Write what a new part does

A new part starts as an empty contract. Its form asks, in plain choices, what the part remembers and, for each
action, who may do it, what must be true first and what changes. No Rholang is typed.

- The choices become one Rholang contract that takes the place of rhobuilder's scaffold for that part
  (`contracts/src/30_*.rho`). Download it over the scaffold after `rhobuilder new`.
- The contract keeps everything in one cell. An action either finishes completely or is refused with a reason
  and changes nothing, so two people cannot both take the last place. It learns who is asking from the deploy,
  not from what the caller says. Numbers cannot go below zero, and anyone can read what a part remembers.
- It runs on **rholo's own interpreter**, compiled to WebAssembly from a pinned commit, inside the page. That
  shows what the contract does. It is not a network: no blocks, fees, signatures or other contracts, and it
  proves nothing about a deployment.

Not covered yet: calling another part or an existing rholo block, moving money, deadlines, and reading back a
contract edited by hand. Records on the drawing keep rhobuilder's scaffold, which lets anyone change them, so keep
what matters inside the part.

| File | Part |
|---|---|
| `src/logic.js` | the choices, what is missing from them, and the Rholang they become |
| `src/logic-form.js`, `logic-form.css` | the form |
| `src/runner.js`, `runner/pkg/` | running a design's parts |
| `runner/` | the interpreter's wrapper and the pinned rholo commit (`npm run runner:build` rebuilds it) |
| `data/voting.json` | a vote with working logic |

## What the race demo does

1. Loads the upstream **`rshare.booking`** and **`rcash.account-factory`** primitives from a
   vendored `registry/primitives.json`.
2. Shows the booking design as a graph with typed dependency edges:
   **Data, Causal, Resource, Authority, Exclusion, Recovery**.
3. Runs a deterministic, in-browser model of two guests competing for `slot-42`.
4. Reproduces the faulty **check-then-act** witness (`R-002`): both guests read capacity before
   either writes, so both reservations succeed and `capacity <= 1` fails.
5. Applies the **owner-mediated booking** pattern in one click, re-runs the same schedules, and
   shows one winner, one safe refusal, and the invariant passing.
6. Labels every trace **“Model trace only — not Rholo execution evidence.”**

No wallet, key, chain, server, devnet, Docker, AI credential or network access is required.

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
| **visual-rhobuilder** (this repository) | [rhovision-org.github.io/visual-rhobuilder](https://rhovision-org.github.io/visual-rhobuilder/) | **See an app design** and its races before anything is deployed, with no wallet |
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
| **Simple** (new browsers) | Everyone, a child included | Two guests, one seat, told as a story with **Play** and **Make it fair** |
| **Advanced** | People shaping a design together | The graph, races, invariants, simulator, trace and export |
| **Expert** | Those leading a build | Everything, adding the pinned component palette, edge filters and demo gates |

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

### Demo script

1. Choose **Advanced** and start on **Faulty**.
2. Click **Run**. Observe `R-002`, capacity `-1`, and two booked guests.
3. Click **Replay** on `R-002`, or **Alternate schedule** and run again; the defect follows both
   schedules.
4. Click **Apply safe pattern**. The graph switches to the owner-mediated model and auto-runs:
   `capacity = 0`, one booked guest, one refusal, invariants pass.
5. Switch to **Expert** and use the palette to inspect pinned primitive metadata and network roots.
6. Export the current design as `rhobuilder.design/v1` JSON.

## Alice and Bob’s ride

Open **Ride commitment recovery** from the Visual RhoBuilder header to follow six linked records across the Playground and Testnet model owners. Drop Bob’s confirmation reply, reload the page, and inspect the original receipt before recording fulfillment. The browser uses IndexedDB. A separate loopback test exercises process loss, disk persistence and concurrent retries with two HTTP owners.

[Walkthrough, commands, evidence and compatibility matrix](docs/cooperation/README.md)

## Trying a pull request

Every PR opened from a branch of this repository gets a live preview at
`https://rhovision-org.github.io/visual-rhobuilder/pr-<number>/`. A comment on the PR carries the
link, it refreshes on each push, and it is removed when the PR closes. Nothing needs to be installed
to review the interface: open the link. (PRs from forks are not previewed.)

## Feedback

The live interface has **Add an issue** in the header and footer. The link opens a new
`rhovision-org/visual-rhobuilder` issue with the current design, schedule, step and outcome prefilled.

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
| **A01** Wallet-free design | Pass | Static browser app; no keys, wallet, chain or wallet library |
| **A06** Reuse fidelity | Pass | `rshare.booking` and `rcash.account-factory` loaded from vendored `primitives.json` |
| **A08** Races visible | Pass | Typed edges, race cards, highlighted conflict paths |
| **A09** Intentional contention | Pass | `R-001` competing holds is separated from the `R-002` defect |
| **A10** Negative race witness | Pass | Faulty check-then-act produces capacity `-1` and two reservations |
| **A11** Exploration honesty | Pass | Persistent model-only banner; no execution or proof claim |

Deferred to later milestones: Rholang lowering/compilation (`M4`), independent off-chain review
attestations (`A03`), and Rholo devnet publication/recovery (`M5–M6`). The current repository does
not claim those gates.

## Model

The two fixtures are derived from the upstream booking fixture:

- `data/faulty-booking.json` — two independent `check → reserve` paths with a stale read.
- `data/safe-booking.json` — one owner-mediated transition with a queue, one grant and one refusal.

The deterministic engine is in [`src/simulation.js`](src/simulation.js). It has no DOM or network
dependency. The browser UI in [`src/app.js`](src/app.js) only renders the model.

```text
faulty A-first:  A.check  B.check  A.reserve  B.reserve  → capacity -1, booked A+B
faulty B-first:  B.check  A.check  B.reserve  A.reserve  → capacity -1, booked A+B
safe A-first:    A.request B.request grant(A) refuse(B)  → capacity 0, booked A
safe B-first:    B.request A.request grant(B) refuse(A)  → capacity 0, booked B
```

The model distinguishes:

- **expected contention** (`R-001`): two requests, one winner;
- **confirmed defect** (`R-002`): stale check-then-act allows two reservations;
- **repair**: owner-mediated acquisition, not a retry or a wider lock.

## Tests

```sh
npm test
npm run build
```

The Node test suite covers:

- both faulty schedules witness the double allocation and invariant failure;
- both safe schedules preserve `capacity <= 1` and one winner;
- stepwise traces expose both stale checks before the first reserve;
- reset/alternate-schedule semantics;
- valid graph endpoints, primitive references and fixture schemas;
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
index.html                  demo shell
styles.css                  responsive visual system
src/app.js                  palette, graph, inspector, simulator UI
src/simulation.js           deterministic offline model
src/levels.js               Simple / Advanced / Expert and the Simple story
src/trust.js                FreeTrust model: trust that starts from the viewer
data/primitives.json        vendored upstream registry snapshot
data/booking.json           vendored upstream booking fixture
data/faulty-booking.json    faulty check-then-act witness
data/safe-booking.json      owner-mediated repair
data/SOURCES.json           provenance and hashes
tests/                      data and simulation tests
scripts/build.mjs           static artifact builder and build manifest
scripts/pages-publish.sh    publishes the demo and PR previews to gh-pages
docs/demo.png               demo screenshot
dist/                       generated deployment artifact (gitignored)
```

## Issue #19

This repository is the relocation proposed in
[rhobuilder#19](https://github.com/rhovision-org/rhobuilder/issues/19): the visual model, simulator
and review workbench evolve here, using the builder's stable seams. The first demo is intentionally
only the visual dependency and race slice; the full compiler, independent review and publication
protocols remain future milestones in this repository.

## License

MIT, except `engine/` (rhobuilder) and `runner/` (rholo), which are AGPL-3.0-only. See [LICENSE](LICENSE),
[engine/LICENSE](engine/LICENSE) and [runner/LICENSE](runner/LICENSE).
