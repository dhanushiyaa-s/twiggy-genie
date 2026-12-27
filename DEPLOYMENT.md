# Deployment Guide — Twiggy Genie (Vercel + Neon PostgreSQL)

Twiggy Genie is configured to deploy as a **single Vercel project** backed by **Neon PostgreSQL**, while preserving local Docker Compose support (`docker-compose.yml`).

> **Note:** Railway deployment has been retired. The live deployment is not assumed complete until you provision Neon, set Vercel environment variables, run migrations/seeding, and verify the deployed URL.

## Same-Origin Route Topology (Single Vercel Project)

| Route | Destination | Purpose |
|---|---|---|
| `/` (and SPA routes) | `apps/web/dist` | React + Vite + Tailwind CSS frontend (`VITE_*` defaults to `/commerce` & `/agent`) |
| `/commerce/*` | `api/commerce.ts` | Commerce API (Express + Prisma) — strips `/commerce` prefix |
| `/api/eval/*`, `/api/auth/*`, `/api/profile`, `/api/restaurants*`, `/api/cart*`, `/api/orders*`, `/api/confirmations/*` | `api/commerce.ts` | Direct Commerce API routes (incl. `POST /api/eval/token`) |
| `/agent/*` | `api/agent.ts` | Streaming Genie Agent (Vercel AI SDK v6, NDJSON) |
| `/mcp` | `api/mcp.ts` | Stateless Streamable HTTP MCP server exposing all 8 core tools |
| `/api/cron/orders` | `api/cron/orders.ts` | Optional Vercel Cron endpoint advancing eligible orders |

## Vercel Project Settings

| Setting | Value |
|---|---|
| **Root Directory** | `.` (repository root) |
| **Framework Preset** | `Other` |
| **Install Command** | `npm ci` |
| **Build Command** | `npm run build:vercel` (`prisma generate` + `build:web`) |
| **Output Directory** | `apps/web/dist` |

*(These are also encoded in `vercel.json`.)*

## Required Vercel Environment Variables

Set these in **Vercel → Project Settings → Environment Variables** (never commit `.env` or secrets):

| Variable | Required | Notes |
|---|---|---|
| `DATABASE_URL` | Yes | Neon PostgreSQL pooled connection string (`?sslmode=require`) |
| `JWT_SECRET` | Yes | Cryptographically random 48+ byte secret (must NOT contain `replace-with`) |
| `LLM_PROVIDER` | Yes | `google` \| `openai` \| `anthropic` (approved: `google`) |
| `LLM_MODEL` | Yes | Approved: `gemini-3.5-flash-lite` |
| `LLM_API_KEY` | Yes | Provider API key stored as a Vercel encrypted secret |
| `CORS_ORIGIN` | Recommended | Your exact Vercel URL (`https://<project>.vercel.app`) |
| `CONFIRMATION_TTL_MINUTES` | Optional | Default `10` |
| `AGENT_REQUEST_TIMEOUT_MS` | Optional | Default `55000` recommended on Hobby/60s `maxDuration` (`90000` default in code) |
| `AGENT_TRANSIENT_MAX_RETRIES` | Optional | Default `2` |
| `ORDER_SIMULATOR_ENABLED` | Optional | Default `true` (lazy atomic progression on order reads) |
| `ORDER_SIMULATOR_STEP_MS` | Optional | Default `30000` (30s per lifecycle step) |
| `CRON_SECRET` | Optional | Protects `/api/cron/orders` if you enable a Vercel Cron schedule |

## Neon Database Migration & Dataset Import

Run once from your machine pointing `DATABASE_URL` at your **Neon direct (non-pooled)** connection string:

```powershell
$env:DATABASE_URL="postgresql://<user>:<password>@<neon-direct-host>/<db>?sslmode=require"
npx prisma migrate deploy --schema=packages/database/prisma/schema.prisma
npx tsx packages/database/src/seed.ts
```

`seed.ts` is strictly idempotent (`120` restaurants, `3,000` dishes). Repeat runs skip existing rows safely.

## Serverless Design Notes & Limitations

- **MCP transport**: `api/mcp.ts` runs in **stateless Streamable HTTP mode** (`sessionIdGenerator: undefined`), authenticating every request directly against the Commerce API via Bearer JWT and never assuming in-memory session persistence across invocations.
- **Order lifecycle simulator**: Because serverless functions do not run persistent `setInterval` loops, order status progresses atomically and lazily on `GET /api/orders` and `GET /api/orders/:id` (plus optional `/api/cron/orders`), enforcing forward-only transitions (`placed → accepted → preparing → out_for_delivery → delivered`), never advancing `cancelled`/`delivered`, and checking ownership first.
- **Token revocation**: `InMemoryTokenRevocationStore` only persists inside a warm serverless instance. For cross-instance logout revocation in high-security production, back `TokenRevocationStore` with Redis or a database table.
- **Voice input**: HTTPS is provided automatically by Vercel, which satisfies browser microphone requirements for the Web Speech API (`SpeechRecognition`).
- **Backups**: Use Neon's point-in-time recovery / branching for PostgreSQL backups.
