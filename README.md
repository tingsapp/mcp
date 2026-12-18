# Tingsapp MCP Server

Nuxt 3 service that exposes a Streamable HTTP MCP endpoint for a ChatGPT app or any MCP client.

## Endpoints

- `GET /api/health` - service health check
- `POST /mcp` - MCP Streamable HTTP endpoint for ChatGPT
- `POST /api/mcp` - MCP Streamable HTTP endpoint alias for local testing
- `GET /` - small status page

## Tools

- `show_moving_widget` - render the standalone moving widget for broad moving-intent questions
- `calculate_moving_route` - calculate live route distance, duration, and ordered points
- `start_moving_quote` - return the required step-by-step moving quote workflow
- `get_sizes` - fetch live moving sizes when size selection is needed
- `select_size` - select one live size by ID and return price-ready size/items
- `search_items` - search the live item catalog
- `add_custom_item` - add a custom item with dimensions and heavy-item status
- `get_floors` - fetch live floor options when floor selection is needed
- `prepare_floors` - select pickup and destination floors by ID
- `get_moving_price` - call the live `/api/price` endpoint and return the fixed CAD price
- `create_order_draft` - create a draft after price confirmation and return the Tingsapp link

## Setup

```bash
npm install
```

Optional auth:

```bash
cp .env.example .env
```

Set `MCP_AUTH_TOKEN` if you want clients to send `Authorization: Bearer <token>`.

Set `TINGSAPP_API_BASE_URL` in `.env` to the Laravel API origin, for example `http://localhost:8000` in local development.

## Development

```bash
npm run dev
```

Default local URLs:

- App: `http://localhost:3000`
- MCP for ChatGPT/tunnels: `http://localhost:3000/mcp`
- MCP local alias: `http://localhost:3000/api/mcp`
- Health: `http://localhost:3000/api/health`

## Production

```bash
npm run build
npm run start
```

## Current Scope

This project uses live Tingsapp API data only when each booking step needs it. The current flow supports route calculation, size selection, item search/custom items, floor selection, fixed-price calculation, and a standalone moving widget for broad moving-intent prompts.

## Claude Plugin

`claude-plugin/` packages this MCP server (`https://mcp.tingsapp.com/claude/mcp`, the same tools with plain descriptions for the Claude Directory) with a Claude copy of the `tingsapp-booking` skill. The repo root is also a plugin marketplace (`.claude-plugin/marketplace.json`).

Install in Claude Code or the Claude desktop app:

```
/plugin install tingsapp --marketplace tingsapp/mcp
```

On claude.ai without plugins, add a custom connector with the URL `https://mcp.tingsapp.com/claude/mcp` instead.

When you edit `skills/tingsapp-booking/SKILL.md`, copy the change to `claude-plugin/skills/tingsapp-booking/SKILL.md` (it differs only in naming Claude instead of ChatGPT).
