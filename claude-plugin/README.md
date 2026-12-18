# Tingsapp for Claude

Get an upfront, fixed CAD price for a local move or bulky-item delivery within British Columbia, Canada (Lower Mainland focus), then continue to checkout on [Tingsapp](https://tingsapp.com).

Tingsapp serves British Columbia only. Moves with any pickup, drop-off, or stop outside BC are not supported.

## What it does

Ask Claude things like:

- "Help me move my entire home from Burnaby to Surrey"
- "I need to move a sofa and a fridge in Vancouver next Saturday, what would it cost?"
- "Deliver a dresser I bought at a store in Richmond to my place in Coquitlam"

Claude asks for the details one at a time (pickup and drop-off addresses, move size, items, floors, date and time, extra stops), gets a live fixed price from Tingsapp, and, once you accept it, creates a draft order with a link you open to review and complete the booking on tingsapp.com. Claude does not take payment or confirm mover availability; you finish that on Tingsapp.

## What's included

- **Tingsapp connector**: the remote MCP server at `https://mcp.tingsapp.com/claude/mcp` (no sign-in required).
- **`tingsapp-booking` skill**: guides Claude through the quote steps, keeps it to BC-only moves, and keeps it from estimating prices or inventing data.

## Data and privacy

To build a quote, the plugin sends the move details you give Claude (addresses, items and quantities, floors, date and time, and stops) to Tingsapp's server at `mcp.tingsapp.com`, which uses Tingsapp's own API at tingsapp.com to calculate the route and price. Creating a draft order stores those details with Tingsapp so the checkout link can load them. Adding a custom item adds its name and dimensions to Tingsapp's item catalog. The plugin sends nothing to any other service and runs no local code.

- Privacy policy: https://tingsapp.com/privacy
- Terms: https://tingsapp.com/terms

## Install

In Claude, open **Plugins** and add Tingsapp from the directory. In Claude Code:

```
/plugin install tingsapp --marketplace tingsapp/mcp
```

## Support

Email support@tingsapp.com or visit https://tingsapp.com.
