# RhoBuilder Studio

**Demo v0.1 — a wallet-free visual dependency and race workbench for RhoBuilder designs.**

Live demo: **https://rhovision-org.github.io/rhobuilder-studio/**

Owner: **@jimscarver**. This repository is the dedicated surface for the visual studio. It consumes
RhoBuilder through stable seams and does not add crates, renderer ABIs or publication protocols to
the core builder.

![RhoBuilder Studio demo](docs/demo.png)

## What this demo does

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

## Quick start

```sh
git clone https://github.com/rhovision-org/rhobuilder-studio.git
cd rhobuilder-studio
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

### Demo script

1. Start on **Faulty**.
2. Click **Run**. Observe `R-002`, capacity `-1`, and two booked guests.
3. Click **Replay** on `R-002`, or **Alternate schedule** and run again; the defect follows both
   schedules.
4. Click **Apply safe pattern**. The graph switches to the owner-mediated model and auto-runs:
   `capacity = 0`, one booked guest, one refusal, invariants pass.
5. Use the palette to inspect pinned primitive metadata and network roots.
6. Export the current design as `rhobuilder.design/v1` JSON.

## Staying in step with rhobuilder

Studio is pinned to [rhovision-org/rhobuilder](https://github.com/rhovision-org/rhobuilder) and kept
there automatically: a daily workflow opens a sync PR when rhobuilder changes a file Studio
consumes, and a pre-push hook plus CI refuse anything out of step. The commands and rules
(including when Pat's review is required) are in [CONTRIBUTING.md](CONTRIBUTING.md).

```sh
npm run preview            # build, test, serve http://localhost:8080/
npm run upstream:status    # how far rhobuilder has moved since our pin
npm run check              # alignment + build + tests; run before every push
```

## Alice and Bob’s ride

Open **Ride commitment recovery** from the Studio header to follow six linked records across the Playground and Testnet model owners. Drop Bob’s confirmation reply, reload the page, and inspect the original receipt before recording fulfillment. The browser uses IndexedDB. A separate loopback test exercises process loss, disk persistence and concurrent retries with two HTTP owners.

[Walkthrough, commands, evidence and compatibility matrix](docs/cooperation/README.md)

## Trying a pull request

Every PR opened from a branch of this repository gets a live preview at
`https://rhovision-org.github.io/rhobuilder-studio/pr-<number>/`. A comment on the PR carries the
link, it refreshes on each push, and it is removed when the PR closes. Nothing needs to be installed
to review the interface: open the link. (PRs from forks are not previewed.)

## Feedback

The live interface has **Add an issue** in the header and footer. The link opens a new
`rhovision-org/rhobuilder-studio` issue with the current design, schedule, step and outcome prefilled.

Direct link: **https://github.com/rhovision-org/rhobuilder-studio/issues/new**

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
- no compiler lowering in this repository yet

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
data/primitives.json        vendored upstream registry snapshot
data/booking.json           vendored upstream booking fixture
data/faulty-booking.json    faulty check-then-act witness
data/safe-booking.json      owner-mediated repair
data/SOURCES.json           provenance and hashes
tests/                      data, simulation and upstream-tether tests
scripts/build.mjs           static artifact builder and build manifest
scripts/upstream.mjs        rhobuilder pin: status, alignment check, sync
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

MIT. See [LICENSE](LICENSE).
