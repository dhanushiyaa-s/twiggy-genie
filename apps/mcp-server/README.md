# Twiggy MCP Server

Authenticated Streamable HTTP MCP server exposing the exact 8 core Twiggy ordering tools. Delegates all business logic, authorization, pricing, dietary/allergen guards, and confirmation checks to **Twiggy Commerce API** (zero direct database access).

## Endpoint

- `POST /mcp` — Initialize session and invoke JSON-RPC MCP requests.
- `GET /mcp` — Server-Sent Events (SSE) stream for an active session.
- `DELETE /mcp` — Close an active MCP session.
- `GET /health` — Liveness probe and active session count.

## Authentication & Session Security

- Every `/mcp` request requires `Authorization: Bearer <token>`.
- Tokens are verified live against Commerce API `GET /api/profile` (missing, malformed, tampered, expired, and revoked tokens are rejected with `401` and `WWW-Authenticate: Bearer`).
- Every initialized `Mcp-Session-Id` is strictly bound to the authenticated `userId` (`403` on cross-user session reuse).
- No tool accepts a `userId`, `price`, or LLM-supplied approval boolean.

## Tools (Exactly 8)

1. `search_restaurants`
2. `get_menu`
3. `add_to_cart`
4. `view_cart`
5. `preview_order` *(strips `highValueChallengeToken` for orders > ₹2,000 so approval stays out-of-band)*
6. `place_order` *(accepts strictly `{ confirmationId }`)*
7. `track_order`
8. `cancel_order`

## Run Locally

Start PostgreSQL and Commerce API first, then:

```bash
npm run dev --workspace=@twiggy/mcp-server
```

Default URL: `http://localhost:4100/mcp` (upstream `COMMERCE_API_URL=http://localhost:4000`).

## Example MCP Inspector / Client Configuration

```json
{
  "url": "http://localhost:4100/mcp",
  "headers": {
    "Authorization": "Bearer <token-from-login-or-eval-endpoint>"
  }
}
```
