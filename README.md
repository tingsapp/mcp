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
- `send_phone_verification_code` - send the customer phone OTP after they choose to place an order
- `verify_phone_code` - verify the OTP and store the Laravel token server-side without exposing it
- `open_checkout` - render the secure ChatGPT checkout component
- `get_customer_payment_methods` - UI-only tool for saved card lookup
- `create_payment_setup` - UI-only tool for Stripe setup intent creation
- `attach_customer_payment_method` - UI-only tool for attaching a Stripe method to the customer
- `create_customer_payment` - UI-only tool for charging the selected payment method
- `create_customer_order` - UI-only tool for placing the order after payment succeeds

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
If you want the phone-verification widget to talk to a public app origin, optionally set `NUXT_PUBLIC_APP_BASE_URL` to your ngrok URL. Otherwise local development uses `http://localhost:3000`.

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
