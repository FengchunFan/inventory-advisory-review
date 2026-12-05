# SaaS Response Desk

Synthetic AI-assisted vulnerability-response workspace on Cloudflare Workers.

**Demo only.** Services, advisories, and package names are fictional. No real CVEs, no live SaaS credentials, no exploit execution.

## What it does

1. Load a synthetic advisory + npm inventory for fictional integration workers.
2. Run a **deterministic evidence engine** (authoritative assessments/counts).
3. Coordinate analysis via **Cloudflare Workflows** (validate → evaluate → AI brief → persist), with a **sync fallback** for local mock.
4. Generate an AI triage brief / follow-up chat (**Workers AI** in live mode; fixture responses in `AI_MODE=mock`).
5. Draft an owner-specific Markdown ticket. Compare inventory-v1 vs inventory-v2 runs.

AI never overwrites assessments, ownership, or evidence.

## Stack

- TypeScript Cloudflare Worker (API + static assets)
- React + Vite UI
- D1 (sessions, cases, immutable snapshots, analysis runs/results, chat)
- Workers AI (`@cf/meta/llama-3.3-70b-instruct-fp8-fast`, configurable in `src/shared/config.ts`)
- Cloudflare Workflows (`AnalysisWorkflow`)
- Zod + `semver`

## Install

```bash
cd /agent/saas-response-desk   # or your clone path
npm install
```

## Run locally in mock mode (no Cloudflare account required for Vitest)

### Domain / integration checks (recommended first)

```bash
export AI_MODE=mock
npm run test          # Vitest — evidence fixtures + pipeline/session tests
npm run typecheck     # if wrangler types resolve in your environment
```

### Full local Worker UI (Wrangler local D1; AI_MODE=mock; no account token)

Use `--local` so Wrangler does not try to open a remote AI proxy session (which requires `CLOUDFLARE_API_TOKEN`). In mock mode the AI binding is unused.

```bash
export AI_MODE=mock
npm run build:ui
npx wrangler d1 migrations apply saas-response-desk --local
npx wrangler dev --local --ip 127.0.0.1 --port 8787
# open http://127.0.0.1:8787
```

Or split UI/API during development:

```bash
# terminal A
export AI_MODE=mock
npx wrangler d1 migrations apply saas-response-desk --local
npx wrangler dev --local --ip 127.0.0.1 --port 8787
# terminal B
npm run dev           # Vite on :5173 proxies /api → :8787
```

**`AI_MODE=mock` is labeled prominently in the UI.** Mock mode exercises the same deterministic pipeline and documented fixture briefs/chat replies. It does **not** fulfill live-LLM verification.

### Optional Playwright smoke

```bash
# with wrangler dev already serving the app
npx playwright install chromium   # first time
npm run test:e2e
```

If the API is down, the smoke suite skips rather than failing the deterministic Vitest suite.

## Live Workers AI configuration

1. Cloudflare account with Workers AI enabled.
2. Set `AI_MODE=live` in `wrangler.toml` `[vars]` or via dashboard/secrets.
3. Keep the `AI` binding in `wrangler.toml` (`[ai] binding = "AI"`).
4. Default model: `@cf/meta/llama-3.3-70b-instruct-fp8-fast` (`src/shared/config.ts` → `DEFAULT_AI_MODEL`).
5. Create D1 and replace `database_id` placeholder:

```bash
npx wrangler login
npx wrangler d1 create saas-response-desk
# paste database_id into wrangler.toml
npx wrangler d1 migrations apply saas-response-desk --remote
```

6. Deploy only when explicitly requested (this project was built **without** deploy):

```bash
npm run build:ui
npx wrangler deploy   # NOT run in the build session that produced this repo
```

Session cookies: HttpOnly + SameSite=Lax; set `SESSION_SECURE_COOKIE=true` (or serve HTTPS) so `Secure` is set in production. Local HTTP omits `Secure` unless forced.

## Migrations

```bash
npx wrangler d1 migrations apply saas-response-desk --local
npx wrangler d1 migrations apply saas-response-desk --remote
```

Schema: `migrations/0001_init.sql`.

## Checks

| Command | Purpose |
|---|---|
| `npm run test` | Vitest unit + integration (acceptance items) |
| `npm run typecheck` | `tsc` for client/shared + worker |
| `npm run build:ui` | Vite production build → `dist/client` |
| `npm run test:e2e` | Playwright smoke (requires local server) |

## Architecture

```
Browser (React)
  └─ session cookie (srd_session, HttpOnly)
       └─ Worker /api/*
            ├─ D1: sessions, cases, snapshots, runs, results, chat
            ├─ AnalysisWorkflow (or sync pipeline fallback)
            │    validate/snapshot → evaluate → AI brief → persist
            └─ Workers AI (live) / mock fixtures (AI_MODE=mock)
Deterministic engine: src/shared/evidence.ts
System prompts: src/shared/prompts.ts
Fixtures: fixtures/{advisory,inventory-v1,inventory-v2,expected-v1,expected-v2}.json
```

## Two-minute walkthrough

1. Open the app with `AI_MODE=mock`. Confirm the amber **AI_MODE=mock** badge.
2. Click **Load synthetic demo** → case `DEMO-2026-001` appears.
3. Click **Analyze**. Evidence table shows 2 potentially affected, 1 outside range, 2 unknown (matches `fixtures/expected-v1.json`).
4. Ask in chat why the internal Slack worker needs attention; reply cites transitive range match.
5. Select `amer-scim-sync` → **Draft ticket** → copy Markdown handoff.
6. **Load updated demo snapshot** → Analyze again → AMER flips to not_in_affected_range; comparison retains both runs (`expected-v2.json`). Refresh keeps the session case/chat.

## Known limits

- Reported npm inventory only — not proof of exploitability, deploy state, or runtime mitigation.
- One ecosystem (npm), one advisory schema, one inventory schema.
- No Slack/ServiceNow writes, SBOM ingestion, RAG, scanning, or multi-agent tools.
- Model output is explanatory; residual prompt-injection risk exists for prose only — assessments stay code-owned.
- Workflow engine behavior on a real account should be re-verified after `wrangler login`; local path uses the sync pipeline fallback when Workflow create is unavailable.
- Live Workers AI, remote D1, and deploy were **not** executed in the environment that authored this tree.

## Project layout

```
fixtures/           # exact kit fixtures
migrations/         # D1 SQL
src/shared/         # evidence, zod schemas, prompts, ticket, config
src/worker/         # API, auth, D1 repo, AI client, workflow
src/client/         # React UI
tests/unit|integration|e2e/
PROMPTS.md          # build prompt + decisions + executed checks
```
