# Recovering Bob’s commitment

Alice publishes a ride need on Playground. Bob offers a ride on Testnet. Alice accepts on Playground. Bob records his commitment there, but his client loses the reply. A replacement client needs the ride ID and read access to both owners. It can recover the original receipt without Bob’s deploy ID. Fulfillment on Testnet becomes available only after the confirmation has matching model finality. Alice’s acknowledgment on Playground completes the linked trace.

## Reproduce

Use Node 24 or newer (the supported runtime, matching CI). The HTTP owner harness uses the built-in `node:sqlite` module, unavailable on older Node releases. From the Studio checkout:

```sh
npm run build
python3 -m http.server 8080 --bind 127.0.0.1 --directory dist
```

Open [the walkthrough](http://127.0.0.1:8080/cooperation.html). Select **Run to lost reply**, then reload the page. Inspect the fourth receipt: Bob, Playground, confirmation, executed. Choose **Advance model finality**. Bob can now record fulfillment. Record and finalize fulfillment and acknowledgment to see closure. **Read owner receipts** only reads. **Reset model ride** clears this walkthrough’s two local ledgers.

For an isolated transport test and a machine-readable trace:

```sh
node scripts/cooperation/demo.mjs normal > normal.json
node scripts/cooperation/demo.mjs lostReply > recovered.json
node --test tests/cooperation.test.mjs
npm test
# Optional end-to-end UI check with Chromium and matching chromedriver on PATH
python3 scripts/cooperation/browser-smoke.py
```

The runner starts two loopback HTTP owner processes, each with a separate SQLite database and temporary role capabilities. For the lost reply, Playground commits the record before destroying the response socket. A new Node process receives only the ride ID, owner addresses and read capabilities. The harness stops Playground, starts a replacement on the same ledger, and checks that read-only reconstruction still returns the identical receipt. A separate duplicate-write probe presents attempt 2 and receives attempt 1’s receipt. The harness then advances model finality. Both scenarios must produce identical six-record inventories. The runner removes its disposable ledgers on exit.

## Contract and trust boundary

| Observation from the owners | Client behavior |
| --- | --- |
| Complete, current inventories with a valid finalized prefix and an absent next operation | Offer the next explicit participant action. |
| Submission reply lost | Show uncertainty. Reconnect and query both owners. Recovery has no write interface. |
| Receipt lookup incomplete, or execution recorded without its bound finality witness | Show the pending step. Withhold fulfillment and closure. |
| Owner unavailable, response challenge stale, binding wrong, or predecessor inconsistent | Stop advancement. Obtain a fresh consistent view from the owners. |
| All six receipts present, participants and predecessor links match, and each receipt has matching owner finality | Report cooperative closure in the model. |

The design pins one interaction. Its ID binds the origin genesis, shard, contract, creator and nonce. Each logical operation adds its step name. The model owner retains the first receipt for that key across retries and validates the full intent and writer role. A receipt includes a distinct attempt-specific deploy ID and inclusion block ID. The model finality witness binds the owner, operation, deploy, inclusion block and successful outcome. The client follows qualified logical references, checks receipt fields against the design, and reads both authoritative model inventories before offering a write. No digest comparison, protocol signature or consensus proof is performed.

Each owner serializes its own writes and checks its finalized local predecessors. Cross-owner predecessor checks occur during read-side reconciliation, not atomically at owner submission. An out-of-order cross-owner inventory can persist in the model ledgers; reconciliation reports a conflict and withholds both client-driven advancement and closure. The ordinary walkthrough has no automatic conflict repair. Reset clears the disposable model ledgers, not a production ledger. If missing predecessors are later supplied and finalized, a consistent inventory may become readable again; this does not establish historical execution order. There is no distributed transaction or independently verified cross-network causal-finality proof. The observation challenge detects a response from an earlier request. Freshness still assumes an honest owner serving its current complete ledger; a newly labelled stale snapshot, rollback or collusion is outside this model.

Browser owner storage uses two IndexedDB databases under the same origin. Reloading exercises client replacement; clearing site data also deletes both simulated owners. The HTTP test exercises separate processes and restart from disk on one host. The fixture supplies model roles, contract identifiers, genesis identifiers, inclusion and finality. A submitted write has no successful client outcome until execution or recovery supplies a receipt. The fixture does not model a real node’s mempool, independent validator sets, admission policy, reorgs, signatures or network-specific finality thresholds.

## Interoperability evidence

| Source and criterion | Status | Evidence or open condition |
| --- | --- | --- |
| [RhoBuilder #22](https://github.com/rhovision-org/rhobuilder/issues/22), six-row Visual RhoBuilder replay and lost reply | PASS | [Design export](../../data/cooperation/design.json), [replay inputs](../../data/cooperation/replays.json), [expected parity rows](../../data/cooperation/expected-trace.json), [observed recovery](lost-reply.json). |
| #22, unmodified export through the upstream design checker | PASS | [Raw CLI output](rhobuilder-check.json). Default validation and reuse gates pass. The reuse checker warns that the protected-domain classifier cannot classify the custom workflow. The Lean obligation for `ride-workflow` is owed. |
| #22, equivalent execution in RhoBuilder | NOT OBSERVED | The checker consumes the export. An independent integration replay has not been observed. The expected rows include actor, destination, operation ID and predecessor for comparison. |
| [Rholo #686](https://github.com/rhovision-org/rholo/issues/686), G4/G6/G7/G8/G11 model counterparts | PASS | Six linked steps, clean-client reads, post-commit disconnect, owner outage/restart, withheld closure. These results apply to the model owners. |
| #686 live signed deploys, network identity, recovery and finality | BLOCKED | No authorized contract capabilities and safely funded participant identities for this run. Live results for both networks are NOT OBSERVED. |
| [Rholo #688](https://github.com/rhovision-org/rholo/issues/688), A1/D1 recovery boundary | PASS (model); NOT OBSERVED (D1 live) | The client recovers from owner-local receipts. Actual federation, sharding, remote channel proxies and atomic settlement receive no acceptance evidence here. |

[QuantumOS #388](https://github.com/rhovision-org/quantum-os/issues/388) motivates verified fulfillment and recovery. This slice adds no QuantumOS dependency.

## Verify the export

Upstream CLI source: [`c7f04f341cf296c837208912ade2ae7d621e152e`](https://github.com/rhovision-org/rhobuilder/commit/c7f04f341cf296c837208912ade2ae7d621e152e). Export SHA-256: `97c64507918cc7a41001914f539c40a4798b2cfae5f3a175f2ed211df4c21f54`.

From that upstream checkout, using the absolute path to the downloaded Visual RhoBuilder export:

```sh
cargo build --locked -p rhobuilder-cli
target/debug/rhobuilder --json design check --path /absolute/path/to/design.json
```

Visual RhoBuilder runs independently of the upstream checkout and CLI. The comparison uses the registry at the pinned upstream commit.

Evidence was captured at Visual RhoBuilder implementation commit `d0f8099993bf4d87d94f8aff72ae410b4d399ecd`. The full Node suite passed 35/35, including the 16 existing tests. The browser check passed against the built artifact in Chromium 156. The pinned upstream CLI was built with `--locked` using rustc 1.99.1 on aarch64 Android. No live Rholo transaction was submitted.

## Supplemental model checks and live readiness

The independent finite-state oracle in `tests/cooperation-model.test.mjs` compares the actual reconciliation function against every one of the 4,096 combinations of absent, incomplete, executed and finalized records. It verifies that only the fully finalized inventory closes, that later records cannot bypass a missing or incomplete predecessor, that pending observations never authorize the next operation, and that reconciliation does not mutate owner inventories. A separate test checks first-receipt preservation for all six operations across retry and finalization.

The standalone [Lean package](../../formal/lean/StudioRide/README.md) models owner-local receipt preservation and the finality gate. Its proof build and axiom audit run separately in Visual RhoBuilder CI. Until that build succeeds and the upstream obligation and implementation correspondence are reviewed, the design's `ride-workflow` obligation remains **owed**. This is not a Rholang refinement or independent RhoBuilder runtime replay.

For a public read-only preflight, run:

```sh
node scripts/cooperation/preflight.mjs
```

The [network identity pins](../../data/cooperation/live-networks.json) bind endpoints to the observed network IDs, shard IDs and genesis hashes. The probe checks the public status, genesis and finalized-height endpoints, refuses identity changes and missing or inconsistent heights, and never invokes a signer, faucet or deploy interface. [Captured observations](live-preflight.json) show distinct network and genesis identities and genesis bond counts of one and four respectively. Genesis bonds are not proof of current validator membership or equivalent finality guarantees. The evidence supports the public identity observation portion of G1 in Rholo #686; no signed deploy, authorization, cooperative closure or live recovery gate is closed. The read-only probe always reports `readyForLiveSubmission: false`; an authorized contract pair and funded participant identities are still required. A network reset requires independent re-verification of the pins.
