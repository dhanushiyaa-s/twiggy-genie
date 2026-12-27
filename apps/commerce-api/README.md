# Twiggy Commerce API

Authoritative backend for authentication, user profiles, evaluation tokens, and (in Phase 6) restaurants, menus, carts, and orders.

## Phase 5 Endpoints (Implemented)

- `GET /health` — liveness probe.
- `POST /api/auth/register` — registers a user (`bcryptjs` hashing, cost `12`), returns `201 { token, user }`.
- `POST /api/auth/login` — verifies email/password (timing-equalized dummy check for unknown emails), returns `200 { token, user }`.
- `POST /api/auth/logout` — requires bearer token; revokes the token's `jti` until expiry, returns `200`.
- `GET /api/profile` — requires bearer token; returns `200 { user }` (supports eval users with nullable `address`, `lat`, `lng`).
- `PATCH /api/profile` — requires bearer token; updates profile fields with shared Zod validation and `lat`/`lng` pairing check.
- `POST /api/eval/token` — creates a fresh isolated evaluation user (`isEvalUser: true`) and returns `201 { token }`.

### `POST /api/eval/token` Contract

Validated by `EvalTokenRequestSchema` in `packages/validation/src/schemas.ts`. All four fields (`diet`, `allergens`, `city`, `budget`) are required by the contract:

```json
{
  "diet": "veg",
  "allergens": ["peanut"],
  "city": "Bengaluru",
  "budget": 500
}
```

| Field | Validation |
|---|---|
| `diet` | Required. One of `"veg"`, `"jain"`, `"eggetarian"`, `"nonveg"`. |
| `allergens` | Required by contract (`AllergenArrayTransformSchema`; normalized array of canonical allergens — Zod applies `.default([])` if omitted). |
| `city` | Required. One of `"Bengaluru"`, `"Chennai"`, `"Delhi"`, `"Hyderabad"`, `"Mumbai"`, `"Pune"`. |
| `budget` | Required. Positive finite integer (`z.number().int().positive().finite()`). |

Response (`201 Created`):

```json
{
  "token": "<bearer-jwt>"
}
```

Each request creates a fresh evaluation user (`isEvalUser: true`, nullable `address`/`lat`/`lng`) and returns a valid bearer JWT usable with both the Commerce API and the MCP server (`/mcp`).

## Phase 6A Endpoints (Implemented)

All discovery endpoints require a valid bearer token and automatically apply the authenticated user's profile diet, allergen safety rules (fail-closed), and ETA coordinates (with deterministic city-centre fallback for eval users). Query filters may narrow restrictions but can never relax them.

- `GET /api/restaurants` — search/filter by `query`, `city`, `cuisine`, `diet`, `maxPrice`, `maxPriceBand`, `minRating`, `onlyOpen`, `maxEtaMinutes`, `excludeAllergens`, `limit`. Never searches inside untrusted `description`.
- `GET /api/restaurants/:id` — restaurant details, ETA breakdown, parsed `openHours`, `isOpen`, `acceptingOrders`. Pass `?requireOpen=true` to reject closed restaurants with `409 RESTAURANT_CLOSED`.
- `GET /api/restaurants/:id/menu` — filtered menu dishes with per-dish ETA, `filteredOutBySafety`, `allergenNotice`, and filters `diet`, `excludeAllergens`, `maxPrice`, `minSpiceLevel`, `maxSpiceLevel`, `minRating`, `search`, `requireOpen`.

## Phase 6B Endpoints (Implemented)

All cart endpoints require a valid bearer token, follow the strict global row-lock ordering (`users FOR SHARE` → `carts FOR UPDATE` → `restaurants FOR SHARE` → `dishes FOR SHARE`), recalculate prices strictly from PostgreSQL, enforce single-restaurant carts, and invalidate unused confirmations on mutation.

- `GET /api/cart` — view current user's cart (`restaurantId: null` when empty).
- `POST /api/cart/items` — `{ dishId, quantity }` (`1..50`); ignores client prices/restaurantId; increments existing dish quantity; rejects closed restaurants (`409 RESTAURANT_CLOSED`), cross-restaurant adds (`409 CART_RESTAURANT_CONFLICT` with `requiredAction: "CLEAR_CART_FIRST"`), and diet/allergen violations (`422`).
- `PATCH /api/cart/items/:id` — `{ quantity }` (`1..50`); user-scoped update with availability & safety re-checks.
- `DELETE /api/cart/items/:id` — remove item; resets `restaurantId` to `null` when removing the final item.
- `DELETE /api/cart` — clear all items and reset `restaurantId` to `null`.

## Phase 6C & 6D Endpoints (Implemented)

- `POST /api/orders/preview` — computes `subtotal`, flat `deliveryFee` (`₹40`), `taxes` (`5%` GST), `totalAmount`, ETA, budget check, supersedes previous unused confirmations, and generates an expiring confirmation ID (plus a 256-bit `highValueChallengeToken` when `totalAmount > ₹2,000`).
- `POST /api/confirmations/:id/acknowledge-high-value` — dedicated authenticated user endpoint (**NOT** an MCP tool) accepting `{ method: "user_ui" }` or `{ method: "second_turn_challenge", challengeToken }` with atomic single-use `UPDATE`.
- `POST /api/orders` — accepts strictly `{ confirmationId }` (ignores spoofed approval booleans/prices). Runs atomic `READ COMMITTED` transaction with global lock order (`users FOR SHARE` → `carts FOR UPDATE` → `restaurants FOR SHARE` → `dishes FOR SHARE` → atomic `order_confirmations` claim), re-checks availability/diet/allergens/snapshot/budget, creates immutable `OrderItem[]`, and clears the cart.
- `GET /api/orders` — lists the authenticated user's orders newest-first.
- `GET /api/orders/:id` — user-scoped order tracking details.
- `POST /api/orders/:id/cancel` — optional `{ reason }`; atomic conditional cancellation allowed only from `placed` or `accepted`.

## Run Locally

```bash
npm run dev --workspace=@twiggy/commerce-api
```
