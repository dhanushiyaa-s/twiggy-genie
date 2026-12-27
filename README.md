# Twiggy Genie — AI-Powered Food Ordering Platform

Twiggy Genie is a safety-first, MCP-powered food ordering platform built with **React + Vite + TypeScript + Tailwind CSS**, **Node.js + Express + TypeScript**, **PostgreSQL + Prisma**, **Official MCP TypeScript SDK (Streamable HTTP)**, and **Vercel AI SDK**.

## Quick Links

- [ARCHITECTURE.md](./ARCHITECTURE.md) — system boundaries, trust invariants, locking protocol, and ETA formula
- [apps/commerce-api/README.md](./apps/commerce-api/README.md) — all 21 Commerce API endpoints
- [apps/mcp-server/README.md](./apps/mcp-server/README.md) — `/mcp` Streamable HTTP endpoint & 8 tools
- [apps/agent/README.md](./apps/agent/README.md) — Vercel AI SDK provider config
- [apps/web/README.md](./apps/web/README.md) — React concierge UI
- [docs/intent-anomalies.md](./docs/intent-anomalies.md) — dataset anomalies & handling policy
- [docs/postman/twiggy-genie.postman_collection.json](./docs/postman/twiggy-genie.postman_collection.json) — importable Postman v2.1 collection

## Environment Configuration

Copy `.env.example` to `.env` and populate values (never commit `.env`):

| Variable | Purpose |
|---|---|
| `POSTGRES_USER` / `POSTGRES_PASSWORD` / `POSTGRES_DB` / `POSTGRES_PORT` | Docker PostgreSQL credentials |
| `DATABASE_URL` | Prisma PostgreSQL connection string matching the values above |
| `JWT_SECRET` | Strong random secret (≥ 16 chars; replace the placeholder before production) |
| `CONFIRMATION_TTL_MINUTES` | Order confirmation expiry window (default `10`) |
| `COMMERCE_API_URL` | Upstream Commerce API URL (`http://localhost:4000` locally) |
| `MCP_SERVER_URL` | Streamable HTTP MCP endpoint (`http://localhost:4100/mcp` locally) |
| `LLM_PROVIDER` | `openai` \| `anthropic` \| `google` (currently `google`) |
| `LLM_MODEL` | Optional model override (currently `gemini-3.5-flash-lite`) |
| `LLM_API_KEY` | Provider API key for live Genie AI chat and `eval:llm` |
| `ORDER_SIMULATOR_ENABLED` | Enable background order lifecycle progression (default `true`) |
| `ORDER_SIMULATOR_INTERVAL_MS` | Poll interval for simulator ticks (default `15000`) |
| `ORDER_SIMULATOR_STEP_MS` | Minimum time before advancing an order one step (default `30000`) |
| `AGENT_REQUEST_TIMEOUT_MS` | Per-request LLM streaming timeout (default `240000` in Compose) |

## Local Development Startup

```bash
# 1. Start PostgreSQL
docker compose up -d postgres

# 2. Apply migrations & import normalized dataset (idempotent)
npx prisma migrate deploy --schema=packages/database/prisma/schema.prisma
npm run db:import

# 3. Start services (separate terminals)
npm run dev --workspace=@twiggy/commerce-api   # http://localhost:4000
npm run dev --workspace=@twiggy/mcp-server     # http://localhost:4100/mcp
npm run dev --workspace=@twiggy/agent          # http://localhost:4200
npm run dev --workspace=@twiggy/web            # http://localhost:5173
```

## Full-Stack Docker Deployment

```bash
cp .env.example .env
# Edit .env with strong POSTGRES_PASSWORD, matching DATABASE_URL, strong JWT_SECRET, and LLM_API_KEY
docker compose up --build -d
docker compose ps
```

Services start in dependency order with health checks (`postgres` → `commerce-api` [runs `migrate deploy` + idempotent `seed.ts`] → `mcp-server` → `agent` → `web` via Nginx on `http://localhost:5173`).

## Obtaining an Evaluation Token

```bash
curl -X POST http://localhost:4000/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

Response (`201 Created`):

```json
{ "token": "<bearer-jwt>" }
```

All fields (`diet`, `allergens`, `city`, `budget`) are required. Supported diets: `veg`, `jain`, `eggetarian`, `nonveg`.

## Connecting MCP Inspector / External Clients

- **Transport**: Streamable HTTP
- **Endpoint**: `http://localhost:4100/mcp`
- **Header**: `Authorization: Bearer <token>` (from `/api/auth/login`, `/api/auth/register`, or `/api/eval/token`)
- **Tools exposed (exact 8)**: `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`

## Order Lifecycle Simulator

`OrderLifecycleSimulator` ([apps/commerce-api/src/services/order-simulator.ts](./apps/commerce-api/src/services/order-simulator.ts)) runs inside the Commerce API and advances eligible orders forward via atomic conditional SQL updates:

`placed → accepted → preparing → out_for_delivery → delivered`

- Terminal states (`delivered`, `cancelled`) never transition.
- Concurrent ticks cannot cause duplicate or skipped transitions.
- Cancellation is only allowed while in `placed` or `accepted` (rejected with `409 ORDER_NOT_CANCELLABLE` once `preparing`).
- Configure with `ORDER_SIMULATOR_ENABLED`, `ORDER_SIMULATOR_INTERVAL_MS`, and `ORDER_SIMULATOR_STEP_MS`.

## Voice Interaction (Browser-Native, Zero External STT/TTS)

- **Voice input**: Uses the browser Web Speech API (`SpeechRecognition` / `webkitSpeechRecognition`), defaulting to `en-IN` with an `en-US` option.
  - Explicit microphone start, stop (keeps transcript for review/editing), and cancel (discards transcript).
  - Never auto-submits speech transcripts and never triggers order placement without explicit user confirmation (or `user_ui` acknowledgement above ₹2,000).
- **Voice output**: Uses `window.speechSynthesis` with per-message **Listen / Stop** buttons and a global **Auto-read On/Off** toggle.
  - Buffers completed assistant replies (never speaks per-`text_delta` chunks or duplicate messages) and strips JSON, UUIDs, Markdown, and raw `Rxxx`/`Dxxxx` IDs before speaking.
- **Browser compatibility**: Feature-detects both APIs independently. If unsupported, voice controls are disabled while text chat remains fully functional. *(Note: Chromium `SpeechRecognition` sends audio to Google's speech servers and may report a network error on non-official Chromium builds, ad-blockers, or restricted networks.)*

## Verification & Evaluation Commands

```bash
npm run validate:dataset    # Validate original dataset & CSV/JSON parity
npm run normalize:dataset   # Regenerate deterministic dataset/processed/ outputs
npm run typecheck           # Strict TypeScript check across workspaces
npm run build:web           # TypeScript + Vite + Tailwind v4 production bundle
npm test                    # Full 12-file Vitest suite (75 tests incl. live PG, simulator, voice, MCP, & 40-intent eval)
npm run eval:mcp            # Run 40-intent live MCP evaluation -> evals/reports/mcp-eval-report.json
npm run eval:llm            # Run/resume 26-scenario live LLM evaluation -> evals/reports/live-llm-eval-report.json
# Resume with 15s pacing to respect Google Free Tier 15 RPM limit (PowerShell):
#   $env:LIVE_EVAL_DELAY_MS='15000'; npm run eval:llm
# Force fresh run of all 26 scenarios:
#   node --env-file=.env --import tsx evals/run-live-llm-evals.ts --fresh
npm run test:e2e            # Run 6-test Playwright E2E browser suite (3 full-stack + 3 voice)
```

## Current Status & Evaluation Summary

- **Dataset**: `120` restaurants, `3,000` dishes, `40` intents validated, normalized (SHA-256 deterministic), and imported idempotently into PostgreSQL 16.
- **Commerce API**: 21 endpoints across auth, profiles, `POST /api/eval/token` (mandatory `budget`), discovery/menus, single-restaurant carts, preview, backend-managed `> ₹2,000` high-value ack, atomic placement, tracking, cancellation, plus deterministic `OrderLifecycleSimulator`.
- **MCP Server**: Streamable HTTP (`/mcp`) with exact 8 `.strict()` tools, live bearer validation, session-to-user binding (`403` on cross-user hijack), and out-of-band high-value token stripping. Verified independently using `@modelcontextprotocol/sdk` client against the live Docker container.
- **Docker Compose Deployment (Local Only)**: All 5 containers (`postgres`, `commerce-api`, `mcp-server`, `agent`, `web`) were built and verified healthy **locally on Windows 11 Docker Desktop** (`12/12` smoke tests through Nginx proxy, PostgreSQL volume persistence across restart). This is **not** a public cloud deployment.
- **Unit & Integration Tests**: `12/12` files, **`75/75` tests passed** (includes `tests/order-simulator.test.ts` 4/4 and `tests/voice-interface.test.ts` 4/4).
- **Playwright E2E Tests**: **`6/6` tests passed** against the local Docker Compose stack (`tests/e2e/twiggy-genie.spec.ts` 3/3 + `tests/e2e/voice-interface.spec.ts` 3/3).
- **40-Intent MCP Evaluation** (`evals/reports/mcp-eval-report.json`, deterministic MCP client — **separate from live LLM evaluation**): `40/40` (`100%`), `0` dietary/allergen/budget violations, `4/4` adversarial checks passed, avg `2.4` tool calls, avg `209.7 ms`.
- **Live LLM Evaluation** (`evals/reports/live-llm-eval-report.json`, `google / gemini-3.5-flash-lite`, `26` scenarios defined — **incomplete, NOT 26/26 passed**):
  - **`2` passed** (`intent-01`, `intent-02`)
  - **`1` quota-blocked** (`intent-03` — Google Free Tier `15 RPM` limit, `LLM_QUOTA_EXHAUSTED`, stopped immediately with zero retries)
  - **`23` not run** (`NOT_RUN`)
  - Safety totals on executed scenarios: `0` dietary, `0` allergen, `0` budget violations, `0` hallucinated entities; `72,495` total tokens (`$0.007456` est. cost), avg `6,608 ms` latency.

## Production-Readiness Checklist & Known Limitations

> **Status: NOT production-ready and NOT deployed to a public cloud.** See [DEPLOYMENT.md](./DEPLOYMENT.md) for deployment architecture and requirements.

- [ ] Provision and rotate a unique, cryptographically random `JWT_SECRET` (48+ bytes) in your production secret manager (local `.env` replacement is for local development only).
- [ ] Complete the remaining `24/26` live LLM scenarios (`1` quota-blocked, `23` not run) in `npm run eval:llm` with pacing (`LIVE_EVAL_DELAY_MS=15000`) or a paid Gemini tier.
- [ ] Replace `InMemoryTokenRevocationStore` and `McpSessionStore` with Redis/DB-backed stores before running more than one replica of `commerce-api` or `mcp-server`.
- [ ] Fix minor stale `"Live LLM key not configured"` banner in `apps/web/src/App.tsx` if `/agent/health` fails transiently during container restarts.
- [ ] Deploy behind TLS termination (HTTPS) and restrict `CORS_ORIGIN` to the exact production frontend origin.
- [ ] Add structured request logging, rate limiting on `/api/auth/*` & `/api/eval/token`, and automated backups for `twiggy_genie_postgres_data`.
- [ ] Note: Browser Web Speech API (`SpeechRecognition`) requires official Chrome/Edge/Safari and network access to the browser's speech recognition service.
- [ ] Note: Declared allergen tags do not establish absence of kitchen cross-contact.
