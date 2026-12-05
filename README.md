# SaaS Response Desk

Workspace for triaging a dependency advisory against the integration services that might be running it.

Load an advisory and a dependency inventory, see which services might be affected, ask follow-up questions, and draft a remediation ticket for the service owner. Assessments are based on the inventory you submit. A version match is not proof that the service is exploitable, that a fix has been deployed, or that the case can be closed.

The bundled advisory and services are sample data (`DEMO-2026-001`, `@demo/scim-filter-parser`). They are not a published CVE.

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
       → Workers AI          brief and chat, when AI_MODE=live
```

Version matching lives in `src/shared/evidence.ts`. It sets `version_match`, `coverage`, and `assessment`. The model writes the explanation and cannot change counts, owners, or evidence. If the model is unavailable, the evidence table remains and the brief is marked unavailable.

`AI_MODE=mock` is the default in `wrangler.toml`. Mock mode does not call Workers AI. It returns the sample replies in `src/shared/prompts.ts`. The badge in the header shows the active mode.

## How to use

```bash
npm install
npm run build:ui
npx wrangler d1 migrations apply saas-response-desk --local
npx wrangler dev --local --ip 127.0.0.1 --port 8787
```

Open http://127.0.0.1:8787. This local path does not need a Cloudflare account.

In the UI: **Load synthetic demo** → **Analyze** → ask a follow-up → **Draft ticket** → **Load updated demo snapshot** → **Analyze** again. Refresh keeps the case and the chat. [DEMO.md](DEMO.md) walks through the sample advisory.

```bash
npm run test
npm run typecheck
npm run test:e2e      # needs the local server
```

You can also upload an inventory JSON file that matches the sample shape in `fixtures/`.

## Cloudflare

| Piece | Role |
|---|---|
| Workers | Serves the UI and the API. Each request is checked against the `srd_session` cookie. |
| D1 | Stores cases, inventory snapshots, analysis results, and chat. Schema: `migrations/0001_init.sql`. |
| Workflows | Runs analysis as durable steps. If a workflow cannot be created, the same steps run in the request. |
| Workers AI | Writes the brief and chat replies when `AI_MODE=live`. Default model: `@cf/meta/llama-3.3-70b-instruct-fp8-fast`. |

`wrangler dev --local` uses a local D1 database and mock AI. For a Cloudflare account:

```bash
npx wrangler login
npx wrangler d1 create saas-response-desk
```

Put the returned `database_id` in `wrangler.toml` in place of `REPLACE_WITH_YOUR_D1_DATABASE_ID`, apply migrations with `--remote`, and set `AI_MODE=live`. When the app is served over HTTPS, set `SESSION_SECURE_COOKIE=true`.

```bash
npm run build:ui
npx wrangler deploy
```
