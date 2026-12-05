# Inventory Advisory Review

Workspace for triaging a dependency advisory against the integration services that might be running it.

Load an advisory and a dependency inventory, see which services might be affected, ask follow-up questions, and draft a remediation ticket for the service owner. Assessments are based on the inventory you submit. A version match is not proof that the service is exploitable, that a fix has been deployed, or that the case can be closed.

**Load synthetic demos** adds three sample cases when they are not already in the session: `DEMO-2026-001` (`@demo/scim-filter-parser`), `DEMO-2026-002` (`@demo/webhook-signature`), and `DEMO-2026-003` (`@demo/jwt-claim-guard`). None of them is a published CVE. The walkthrough below uses the first case. **Load updated demo snapshot** attaches the newer inventory for whichever case is selected.

Live site: https://inventory-advisory-review.fengchun-fan.workers.dev

The header badge reads **AI_MODE=live**. Briefs and chat replies come from Workers AI (`@cf/meta/llama-3.3-70b-instruct-fp8-fast`). The evidence table is computed in the Worker and does not change when the wording changes. [DEMO.md](DEMO.md) is a walkthrough of that site. [Onboarding](docs/Inventory-Advisory-Review-Onboarding.pdf) is the same walkthrough as a PDF.

## What it does

1. Open a case from an advisory and an npm inventory.
2. Match the package name and an exact installed version against the advisory range. Missing or stale evidence stays **unknown**.
3. Write a short brief, then answer follow-up questions about that run.
4. Draft a Markdown remediation ticket for one service.
5. Load a newer inventory and compare it with the previous run.

## Architecture

The browser talks only to a Cloudflare Worker. A session cookie scopes every case.

```
React UI
  → Worker API
       → D1                  cases, inventory snapshots, analysis runs, chat
       → Workflows           validate → evaluate → brief → persist
       → Workers AI          brief and chat on the deployed site
```

Version matching lives in `src/shared/evidence.ts`. It sets `version_match`, `coverage`, and `assessment`. The model writes the explanation. It cannot change counts, owners, or evidence. If the model is unavailable, the evidence table remains and the brief is marked unavailable.

Local `wrangler dev` keeps `AI_MODE=mock` and returns the sample replies in `src/shared/prompts.ts`. The deployed environment is `[env.production]` in `wrangler.toml`, with `AI_MODE=live`.

## How to use

Open the live site and use **Load synthetic demos** → **Analyze** → a follow-up in chat → **Draft ticket** → **Load updated demo snapshot** → **Analyze** again. The case list holds all three samples. Refresh keeps the cases and the chat.

To run the same UI locally without calling the model:

```bash
npm install
npm run build:ui
npx wrangler d1 migrations apply inventory-advisory-review --local
npx wrangler dev --local --ip 127.0.0.1 --port 8787
```

Open http://127.0.0.1:8787. The badge reads **AI_MODE=mock**.

```bash
npm run test
npm run typecheck
npm run test:e2e      # local server, mock mode
```

You can also upload an inventory JSON file that matches the sample shape in `fixtures/`.

## Cloudflare

The deployed Worker is on the account `fengchun_fan@outlook.com`. D1 database `inventory-advisory-review` (`475e03a2-3411-46a8-b9dd-7a90317bc413`) holds the cases. Workflow `analysis-workflow` runs each analysis. Workers AI writes the brief and the chat replies.

| Piece | Role |
|---|---|
| Workers | Serves the UI and the API. Each request is checked against the `iar_session` cookie. |
| D1 | Stores cases, inventory snapshots, analysis results, and chat. Schema: `migrations/0001_init.sql`. |
| Workflows | Runs validate, evaluate, brief, and persist. If a workflow cannot be created, the same steps run in the request. |
| Workers AI | Writes the brief and chat replies when `AI_MODE=live`. |

```bash
npm run build:ui
npx wrangler deploy --env production
```

`wrangler dev --local` uses a local D1 database and does not call Workers AI.
