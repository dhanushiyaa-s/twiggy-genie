# Twiggy Genie — Final Architecture

## Full-Stack Topology

```text
External MCP Clients (Claude / ChatGPT / Gemini / MCP Inspector) ─┐
                                                                   ├──> Twiggy MCP Server (:4100/mcp)
React + Vite + Tailwind Web App (:5173) ──> Genie Agent (:4200) ──┘          |
       |                                                                      | Bearer JWT forwarded
       └──> Direct user actions (Auth, Profile, Explore, Cart,                v
            > ₹2,000 UI approval, Orders) ──────────────────────> Twiggy Commerce API (:4000)
                                                                              |
                                                                              v
                                                                      PostgreSQL 16 (:5432)
```

In Docker Compose (`docker-compose.yml`), `apps/web` is served by `nginx:1.27-alpine`, which proxies `/commerce/` → `http://commerce-api:4000/` and `/agent/` → `http://agent:4200/` (with `proxy_buffering off` for NDJSON streaming).

## Service Boundaries

| Service | Port | Responsibility | Direct DB Access |
|---|---|---|---|
| `postgres` | `5432` | PostgreSQL 16 with persistent volume `twiggy_genie_postgres_data`, GIN allergen index, composite FKs, and 28 `CHECK` constraints | — |
| `commerce-api` | `4000` | Single source of truth: auth (`bcryptjs` + HS256 JWT + `jti` revocation), profiles, `POST /api/eval/token`, discovery/menus, single-restaurant carts, order preview, backend-managed `> ₹2,000` ack, atomic placement, tracking, cancellation | **Yes** (Prisma) |
| `mcp-server` | `4100` | Streamable HTTP (`/mcp`) exposing **exact 8 core tools** with `.strict()` Zod schemas and session-to-`userId` binding | **No** (HTTP proxy) |
| `agent` | `4200` | Vercel AI SDK streaming orchestrator (`openai` / `anthropic` / `google`) connecting to `/mcp` with caller's bearer token | **No** (via MCP) |
| `web` | `5173` (`80` in Docker) | React 19 concierge UI: auth, profile, streaming chat with tool cards, live cart, explicit high-value approval, orders & cancellation | **No** (HTTP APIs) |

## Trust & Security Invariants

1. **Per-user isolation**: Every cart (`carts.user_id @unique`), confirmation, order, and MCP session (`Mcp-Session-Id` → `userId`) is strictly bound to the authenticated bearer token.
2. **Untrusted dataset text**: All 8 flagged restaurant prompt-injection payloads are stored verbatim, excluded from search indexing, tagged `descriptionIsUntrustedData: true`, rendered as inert React text nodes, and framed as untrusted data in the agent system prompt.
3. **Dietary & allergen enforcement**: Strict lattice (`jain ⊂ veg ⊂ eggetarian ⊂ nonveg`), plural/alias allergen normalization, fail-closed checks on missing/unknown metadata, and explicit kitchen cross-contact disclaimer.
4. **Confirmation & high-value (`> ₹2,000`) security**:
   - `preview_order` creates a SHA-256 snapshot-bound, expiring, single-use confirmation ID (and strips `highValueChallengeToken` from MCP output).
   - `place_order` accepts strictly `{ confirmationId }` — zero LLM-supplied approval booleans.
   - Orders `> ₹2,000` require an explicit authenticated UI/challenge call to `POST /api/confirmations/:id/acknowledge-high-value`.
   - PostgreSQL enforces a 7-column composite FK between `orders` and `order_confirmations`, unique `orders.confirmation_id`, and `CHECK (total_amount <= 2000 OR high_value_confirmed_at IS NOT NULL)`.
5. **Global concurrency lock order (`READ COMMITTED`)**:
   `users FOR SHARE` → `carts FOR UPDATE` → `restaurants FOR SHARE` → `dishes FOR SHARE` → atomic conditional `UPDATE` on `order_confirmations`.
6. **Single-restaurant cart policy**: Composite FKs on `cart_items` plus `409 CART_RESTAURANT_CONFLICT` (`requiredAction: "CLEAR_CART_FIRST"`). Never silently clears or replaces a cart.
7. **Deterministic ETA**: `ceil(prep_minutes) + max(5, ceil((haversine_km / 20) * 60) + 5)`, with documented city-centre coordinate fallbacks for eval users.
8. **Order lifecycle simulator**: `OrderLifecycleSimulator` (`apps/commerce-api/src/services/order-simulator.ts`) advances eligible orders forward via atomic conditional `UPDATE`s (`placed → accepted → preparing → out_for_delivery → delivered`), never transitions terminal states (`delivered`, `cancelled`), and prevents duplicate concurrent transitions.
9. **Browser-native voice interface**: `apps/web/src/voice/` integrates `SpeechRecognition` / `webkitSpeechRecognition` (`en-IN` default, `en-US` optional) and `window.speechSynthesis` purely client-side inside `ChatPanel.tsx`. Transcripts are never auto-submitted, sanitized TTS strips JSON/UUIDs/IDs, and all ordering/confirmation guardrails remain strictly backend-enforced.

## Required MCP Tools (Exact 8)

1. `search_restaurants`
2. `get_menu`
3. `add_to_cart`
4. `view_cart`
5. `preview_order`
6. `place_order`
7. `track_order`
8. `cancel_order`

## Dataset Notes

- Immutable original files: `dataset/original/` (`120` restaurants, `3,000` dishes, `40` intents).
- Deterministic processed artifacts: `dataset/processed/` (SHA-256 verified).
- Known anomalies documented in [intent-anomalies.md](./docs/intent-anomalies.md): Intent 6 missing `"Spice House 7"`, 0 soy-free Chinese dishes across all 6 cities, and Pune having 0 Biryani restaurants for Intent 5.
