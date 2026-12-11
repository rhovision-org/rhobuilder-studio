# AGENTS.md

Instructions for every coding agent in this repository: DeepSeek CLI / DeepSeek Harness, Claude Code
(cloud and CLI, which reads this file via `CLAUDE.md`), and any other agent that reads `AGENTS.md`.
The full rules, with the commands and the reasons behind them, are in [CONTRIBUTING.md](CONTRIBUTING.md).
Read it before changing anything.

## Who owns what

- **Pat (`@PatrickMockridge`)** leads rhovision-org/rhobuilder. Studio follows rhobuilder and never
  leads it. Pat approves anything that might touch rhobuilder, plus any change to the tether.
- **Peter (`@peteratomic`)** owns the UI (`index.html`, `styles.css`, `src/app.js`, `docs/demo.png`)
  together with Jim.
- **Jim (`@jimscarver`)** owns the rest: the model, the data and the tech/math.

## Rules for agents

1. Never commit to, push to, or open a PR on `rhovision-org/rhobuilder`. If Studio needs something
   there, open an issue for Pat with a concrete test, and label the Studio PR `touches-rhobuilder`.
2. Never hand-edit `data/primitives.json`, `data/booking.json` or `data/SOURCES.json`. Use
   `npm run upstream:sync`.
3. Run `npm run check` before every push and report its result. If it fails on alignment, sync, or
   say that the open upstream-sync PR has to merge first. Don't work around it.
4. Don't weaken the tether to get a green check. The tether is `scripts/upstream.mjs`, `.githooks/`,
   the `upstream-sync` and `rhobuilder-review` workflows, and `CODEOWNERS`. Changes there need Pat's
   approval.
5. Keep the "Model trace only — not Rholo execution evidence" boundary. Studio never claims
   execution, proof or deployment.

## First run in a clone

```sh
npm run hooks:install   # pre-push gate; Claude Code sessions install it automatically
npm run preview         # build, test, serve http://localhost:8080/
```
