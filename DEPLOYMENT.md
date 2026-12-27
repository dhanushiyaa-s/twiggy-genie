# Deployment Guide — Twiggy Genie

> **Current Status:** Verified **locally** via Docker Compose on Windows 11 Docker Desktop. Twiggy Genie is **not** currently deployed to a public cloud environment and is **not** marked production-ready until the items below are addressed.

## Five-Service Architecture

| Service | Port | Role |
|---|---:|---|
| `postgres` | `5432` | PostgreSQL 16 database with persistent volume `twiggy_genie_postgres_data` |
| `commerce-api` | `4000` | Express API + Prisma + `OrderLifecycleSimulator` (runs `migrate deploy` and idempotent `seed.ts` on startup) |
| `mcp-server` | `4100` | Streamable HTTP MCP server (`/mcp`) exposing the 8 core tools |
| `agent` | `4200` | Vercel AI SDK streaming agent connecting to `mcp-server` (`LLM_PROVIDER=google`, `LLM_MODEL=gemini-3.5-flash-lite`) |
| `web` | `5173` → `80` | React + Vite production bundle served by Nginx, proxying `/commerce/` and `/agent/` (`proxy_buffering off`) |

## Required Production Environment Variables

Configure all secrets exclusively through your hosting platform's secret manager. Never commit `.env` or real credentials.

| Variable | Notes |
|---|---|
| `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB` | Strong unique credentials for PostgreSQL |
| `DATABASE_URL` | Must match the PostgreSQL credentials and host |
| `JWT_SECRET` | Cryptographically random 48+ byte secret (the Commerce API refuses `.env.example` placeholders when `NODE_ENV=production`) |
| `CORS_ORIGIN` | Restrict to the exact HTTPS frontend origin (do not leave wildcard/open) |
| `COMMERCE_API_URL` | Internal URL to `commerce-api` (e.g. `http://commerce-api:4000`) |
| `MCP_SERVER_URL` | Internal URL to `mcp-server` (e.g. `http://mcp-server:4100/mcp`) |
| `LLM_PROVIDER`, `LLM_MODEL`, `LLM_API_KEY` | Provider key injected via hosting secrets |
| `CONFIRMATION_TTL_MINUTES` | Order confirmation expiration window (default `10`) |
| `AGENT_REQUEST_TIMEOUT_MS` | Per-request LLM timeout (default `240000` in Compose) |
| `ORDER_SIMULATOR_ENABLED`, `ORDER_SIMULATOR_INTERVAL_MS`, `ORDER_SIMULATOR_STEP_MS` | Background order-status progression controls |

## HTTPS & CORS

- Terminate TLS (HTTPS) in front of `web`, `commerce-api`, `mcp-server`, and `agent` using a reverse proxy or managed load balancer.
- HTTPS is also required in production browsers for Web Speech API (`SpeechRecognition`) microphone access.
- Set `CORS_ORIGIN` to the exact production frontend origin (e.g. `https://app.example.com`).

## Single-Instance State Limitation

- `InMemoryTokenRevocationStore` (in `commerce-api`) and `McpSessionStore` (in `mcp-server`) are **in-memory** stores.
- Run **exactly one instance** of `commerce-api` and `mcp-server` until these are replaced with a shared backing store (e.g. Redis or PostgreSQL).

## Persistent PostgreSQL Volume & Backups

- PostgreSQL data is stored in the named volume `twiggy_genie_postgres_data` (`/var/lib/postgresql/data`).
- Configure automated scheduled backups (`pg_dump` or managed DB snapshots) and test restoration before accepting real user data.
- Never run `docker compose down -v` in environments holding data you need to keep.
