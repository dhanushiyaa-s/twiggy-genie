# Twiggy Genie Agent

Vercel AI SDK ordering agent connected to the exact 8 tools on **Twiggy MCP Server** via Streamable HTTP.

## Supported LLM Providers

Set in `.env` (never commit keys):

- `LLM_PROVIDER`: `openai` | `anthropic` | `google`
- `LLM_API_KEY`: your provider API key
- `LLM_MODEL`: optional override (defaults: `gpt-4o-mini`, `claude-3-5-sonnet-latest`, `gemini-2.0-flash`)

If `LLM_API_KEY` is absent, `POST /api/chat` returns `503 LLM_NOT_CONFIGURED` cleanly without fabricating responses.

## Run Locally

```bash
npm run dev --workspace=@twiggy/agent
```

Default URL: `http://localhost:4200`.
