# CLAUDE.md

The binding rules for this repository — for Claude Code (cloud and CLI), DeepSeek CLI and people
alike — are in [CONTRIBUTING.md](CONTRIBUTING.md):

@CONTRIBUTING.md

In short, for an agent:

- Never commit to, push to, or open a PR on `rhovision-org/rhobuilder`. A need there becomes an
  issue for Pat, and the Studio PR gets the `touches-rhobuilder` label.
- Never hand-edit `data/primitives.json`, `data/booking.json` or `data/SOURCES.json`; use
  `npm run upstream:sync`.
- Run `npm run check` before every push and report its result. If it fails on alignment, sync
  (or say the sync PR must merge first) — don't work around it.
- Don't weaken the tether (`scripts/upstream.mjs`, `.githooks/`, the `upstream-sync` and
  `rhobuilder-review` workflows, `CODEOWNERS`) to get a green; changes there need Pat's approval.
