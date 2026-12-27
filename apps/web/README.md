# Twiggy Genie Web Application

React + Vite + TypeScript + Tailwind CSS frontend for Twiggy Genie.

## Features

- Sign up and login (JWT stored in `sessionStorage`)
- Profile & preferences modal (city, delivery address, diet, allergens, default budget)
- Streaming Genie AI chat with collapsible MCP tool call/result cards
- Explore restaurants & safety-filtered menus directly against Commerce API
- Live synchronized cart panel with explicit `CART_RESTAURANT_CONFLICT` switch modal
- Order preview with exact pricing, ETA, budget check, and dedicated `> ₹2,000` user approval UI (`POST /api/confirmations/:id/acknowledge-high-value` with `{ method: "user_ui" }`)
- Orders history, status timeline, and cancellation modal

## Run Locally

Start PostgreSQL, Commerce API (`:4000`), MCP Server (`:4100`), and Genie Agent (`:4200`), then:

```bash
npm run dev --workspace=@twiggy/web
```

Open `http://localhost:5173`. Vite proxies `/commerce/*` to `:4000` and `/agent/*` to `:4200`.
