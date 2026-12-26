# AGENTS.md

Instructions for every coding agent in this repository: DeepSeek CLI / DeepSeek Harness, Claude Code
(cloud and CLI, which reads this file via `CLAUDE.md`), and any other agent that reads `AGENTS.md`.
The full rules, with the commands and the reasons behind them, are in [CONTRIBUTING.md](CONTRIBUTING.md).
Read it before changing anything.

## Who owns what

- **Pat (`@PatrickMockridge`)** leads rhovision-org/rhobuilder. Visual RhoBuilder follows rhobuilder and never
  leads it. Pat does not review changes here, and work here does not wait for him.
- **Peter (`@peteratomic`)** owns the UI (`index.html`, `styles.css`, `src/app.js`, `docs/demo.png`)
  together with Jim. He is not reviewing until after the formal testnet release; until then Jim reviews UI changes.
- **Jim (`@jimscarver`)** owns the rest: the model, the data and the tech/math. Jim approves
  changes in this repository, including the tether.

## Rules for agents

1. Never commit to, push to, or open a PR on `rhovision-org/rhobuilder`. If Visual RhoBuilder needs something
   there, open an issue for Pat with a concrete test, and carry on without waiting for it. Mark the
   Visual RhoBuilder PR with the `touches-rhobuilder` label; it is only a marker.
2. Never hand-edit `data/primitives.json`, `data/booking.json` or `data/SOURCES.json`. Use
   `npm run upstream:sync`.
3. Run `npm run check` before every push and report its result. It fails on hand-edited
   vendored files, a broken build or failing tests; don't work around those. If it warns that
   rhobuilder has moved on, report the warning and push anyway: the upstream-sync PR brings that in.
4. Don't weaken the tether to get a green check. The tether is `scripts/upstream.mjs`, `.githooks/`,
   the `upstream-sync` workflow, the `rhobuilder-alignment` job and `CODEOWNERS`. Changes there need
   Jim's approval.
5. Keep the "Model trace only — not Rholo execution evidence" boundary. Visual RhoBuilder never claims
   execution, proof or deployment.
6. Open every PR from a branch of this repository, never a fork, so it gets a live preview at
   `https://visual.rholo.org/pr-<number>/`. Put that link in your report
   once the preview comment appears. If the PR changes the interface (`index.html`,
   `cooperation.html`, `styles.css`, `src/`), Jim tries the preview. Don't request a review from
   `@peteratomic`, or hold work for him, until after the formal testnet release.

## Pareto efficiency (#393)

Before proposing architecture, editing code or opening a PR, record a Pareto Efficiency Check:

- **The 20% Lever:** identify the existing primitive reused and the concrete acceptance criterion or user outcome it delivers.
- **The 80% Deferred:** identify speculative complexity intentionally excluded from this change.
- Keep changes single-purpose and testable. If more than three files are changed, or a schema or dependency is added, explain why the existing primitives cannot deliver the required result. The percentage is a prioritization heuristic, not a measured benefit unless evidence is provided.
- Prose off-chain; hashes on-chain. Do not put mutable prose, large JSON or high-frequency room chatter on Rholo where an off-chain document plus SHA-256/CID suffices.
- Preserve security, compatibility, provenance and acceptance tests. Never trade correctness for a smaller diff. Report unverified claims as unverified.
- Complete both Pareto sections in every PR. Reviewers assess the substance; CI checks the presence of meaningful entries, not the truth of the claims.

### Visual RhoBuilder repository boundary

Read [README.md](README.md) first. Reuse pinned RhoBuilder primitives, design JSON, dependency edges and existing templates. Keep the visual surface separate from the core builder; preserve the distinction between model traces and actual Rholo execution evidence. Do not add a renderer ABI, new core crates or a publication backend to satisfy a visual requirement.

## First run in a clone

```sh
npm run hooks:install   # pre-push gate; Claude Code sessions install it automatically
npm run preview         # build, test, serve http://localhost:8080/
```
