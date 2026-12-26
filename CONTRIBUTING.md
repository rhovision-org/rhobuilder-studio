# Contributing to Visual RhoBuilder

Visual RhoBuilder is an exploratory front-end **tethered to
[rhovision-org/rhobuilder](https://github.com/rhovision-org/rhobuilder)**. rhobuilder (led by Pat)
is the foundation; Visual RhoBuilder follows it and never leads it. These rules apply to everyone — people,
Claude Code (cloud or CLI), DeepSeek CLI or any other agent.

## Who owns what

- **Pat (`@PatrickMockridge`)**: leads rhobuilder. He does not review changes here, and work here does not
  wait for him.
- **Peter (`@peteratomic`)**: the UI (`index.html`, `styles.css`, `src/app.js`, `docs/demo.png`),
  co-owned with Jim. Peter is off reviews until after the formal testnet release, so Jim approves UI
  changes until then.
- **Jim (`@jimscarver`)**: everything else (model, data, tech/math). Jim approves changes in this
  repository, including the tether.

`.github/CODEOWNERS` encodes this. Agent instructions are in [AGENTS.md](AGENTS.md), which
DeepSeek CLI reads directly and Claude Code reads through `CLAUDE.md`.

## The rules

1. **Never modify rhobuilder from here.** No commits, branches, PRs or pushes to
   `rhovision-org/rhobuilder` as part of Visual RhoBuilder work. If Visual RhoBuilder needs something from rhobuilder,
   open an *issue* there describing the need with a concrete test, and let Pat decide.
   Work here does not wait for the answer.
2. **Vendored files change only through the sync.** `data/primitives.json` and `data/booking.json`
   are byte-for-byte copies of rhobuilder, recorded with their SHA-256 and the upstream commit in
   `data/SOURCES.json`. Never hand-edit them; run `npm run upstream:sync`. (Hand edits fail
   `npm run check`.)
3. **Check before you push.** `npm run check` must pass before any push: it confirms the vendored files
   are what rhobuilder had at the pinned commit, then builds and tests. If rhobuilder `main` has since
   changed one of them, or can't be reached, it warns and passes. The pre-push hook runs it for you.
4. **Mark what concerns rhobuilder.** Label the PR **`touches-rhobuilder`** if it depends on, assumes or proposes a change in rhobuilder, or
   changes the shape of a seam Visual RhoBuilder consumes (registry, `rhobuilder.design/v1`, CLI output).
   The label is only a marker, for coordinating with Pat later; it blocks nothing. Changes to the
   tether itself (`scripts/upstream.mjs`, `.githooks/`, the `upstream-sync` workflow, the
   `rhobuilder-alignment` job, `CODEOWNERS`) need Jim's approval.
5. **Model, not evidence.** Keep the "Model trace only — not Rholo execution evidence" boundary;
   Visual RhoBuilder never claims execution, proof or deployment.

## Setup (once per clone)

```sh
npm run hooks:install      # installs .githooks/pre-push (npm install does this too)
```

Claude Code sessions (cloud and CLI) install the hook automatically at session start via
`.claude/settings.json`. DeepSeek CLI and other tools: run the command above once per clone.

## Day-to-day (Peter's loop)

```sh
npm run preview            # shows upstream status, builds, tests, serves http://localhost:8080/
```

Edit, refresh, repeat. When it looks right:

```sh
npm run check              # vendored files + build + tests (what the pre-push hook runs)
git push
```

## Trying a rhobuilder update before it lands

```sh
npm run upstream:status    # pin vs rhobuilder main; which consumed files changed
npm run preview:upstream   # pull Pat's latest consumed files into data/, build, test, serve
git checkout -- data/      # ...or throw it away and go back to the current pin
```

To try an unmerged rhobuilder branch or a local checkout of it:

```sh
node scripts/upstream.mjs sync --ref some-branch
node scripts/upstream.mjs sync --upstream-dir ../rhobuilder   # uses that checkout's HEAD
```

## How the automatic sync works

- **Daily**, the `upstream-sync` workflow copies the consumed files from rhobuilder `main`. If any
  changed, it opens (or refreshes) one PR from `upstream-sync/rhobuilder` with the upstream
  commits listed and the build/test result. If Visual RhoBuilder's tests fail against the new files, the PR
  opens as a draft with the log, ready for an adaptation.
- **On every PR and daily on `main`**, the `rhobuilder-alignment` check fails if rhobuilder has
  changed a file Visual RhoBuilder consumes and Visual RhoBuilder hasn't synced yet. Merging the sync PR turns it green.
  The pre-push hook only warns about this, so it never stops a push.
  Upstream commits that touch nothing Visual RhoBuilder consumes are not drift.
- The sync reads rhobuilder only, through a cache in `.upstream/` (gitignored).
- **The engine has its own pin, which the sync does not move.** `engine/Cargo.toml` names the rhobuilder
  commit that `engine/engine.wasm` is built from, and neither the sync nor `npm run check` looks at it.
  Bump it by hand: change both `rev` values, run
  `cargo update -p rhobuilder-core -p rhobuilder-registry` in `engine/`, then `npm run engine:build`,
  and commit all three files. The `engine-parity` CI job compares the result with rhobuilder at that commit.

## Without the network

If rhobuilder can't be reached, `npm run check` warns and checks the local copies only.
`npm run upstream:check -- --offline` does just that check. CI still compares with rhobuilder.

## Pull requests

Open PRs against `main`. Keep one concern per PR, say what changed and how you checked it. Use the
`touches-rhobuilder` label when rule 4 applies.
