<template>
  <main class="shell">
    <NuxtRouteAnnouncer />

    <section class="panel">
      <p class="eyebrow">Tingsapp MCP</p>
      <h1>ChatGPT app server is ready.</h1>
      <p class="lede">
        This Nuxt service exposes MCP endpoints that ChatGPT or another MCP client can call.
      </p>

      <div class="grid">
        <article>
          <span>Status</span>
          <strong>Online</strong>
        </article>
        <article>
          <span>MCP Endpoint</span>
          <code>/mcp</code>
        </article>
        <article>
          <span>Health Check</span>
          <code>/api/health</code>
        </article>
      </div>

      <div class="tools">
        <h2>Available tools</h2>
        <ul>
          <li>show_moving_widget</li>
          <li>start_moving_quote</li>
          <li>calculate_moving_route</li>
          <li>get_sizes</li>
          <li>select_size</li>
          <li>search_items</li>
          <li>add_custom_item</li>
          <li>get_floors</li>
          <li>prepare_floors</li>
          <li>get_moving_price</li>
          <li>send_phone_verification_code</li>
          <li>verify_phone_code</li>
          <li>open_checkout</li>
          <li>get_customer_payment_methods</li>
          <li>create_payment_setup</li>
          <li>attach_customer_payment_method</li>
          <li>create_customer_payment</li>
          <li>create_customer_order</li>
        </ul>
      </div>
    </section>
  </main>
</template>

<style scoped>
@font-face {
  font-family: 'Outfit';
  font-style: normal;
  font-display: swap;
  font-weight: 400;
  src: url('/fonts/outfit-latin-400-normal.woff2') format('woff2');
}

@font-face {
  font-family: 'Outfit';
  font-style: normal;
  font-display: swap;
  font-weight: 500;
  src: url('/fonts/outfit-latin-500-normal.woff2') format('woff2');
}

@font-face {
  font-family: 'Outfit';
  font-style: normal;
  font-display: swap;
  font-weight: 700;
  src: url('/fonts/outfit-latin-700-normal.woff2') format('woff2');
}

@font-face {
  font-family: 'Outfit';
  font-style: normal;
  font-display: swap;
  font-weight: 800;
  src: url('/fonts/outfit-latin-800-normal.woff2') format('woff2');
}

.shell {
  min-height: 100vh;
  display: grid;
  place-items: center;
  padding: 32px;
  color: #172033;
  background:
    linear-gradient(135deg, rgba(37, 99, 235, 0.12), transparent 38%),
    linear-gradient(315deg, rgba(22, 163, 74, 0.16), transparent 34%),
    #f7faf8;
  font-family: 'Outfit', ui-sans-serif, system-ui, sans-serif;
}

.panel {
  width: min(920px, 100%);
  padding: 40px;
  border: 1px solid rgba(23, 32, 51, 0.1);
  border-radius: 8px;
  background: rgba(255, 255, 255, 0.82);
  box-shadow: 0 24px 80px rgba(23, 32, 51, 0.08);
}

.eyebrow {
  margin: 0 0 10px;
  color: #167247;
  font-size: 13px;
  font-weight: 800;
  letter-spacing: 0;
  text-transform: uppercase;
}

h1 {
  max-width: 700px;
  margin: 0;
  font-size: clamp(38px, 7vw, 76px);
  line-height: 0.98;
  letter-spacing: 0;
}

.lede {
  max-width: 620px;
  margin: 20px 0 32px;
  color: #4b5563;
  font-size: 18px;
  line-height: 1.6;
}

.grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
}

article {
  min-height: 108px;
  padding: 18px;
  border: 1px solid rgba(23, 32, 51, 0.1);
  border-radius: 8px;
  background: #ffffff;
}

span {
  display: block;
  margin-bottom: 12px;
  color: #667085;
  font-size: 13px;
}

strong,
code {
  color: #172033;
  font-size: 18px;
  font-weight: 800;
  font-family: inherit;
}

.tools {
  margin-top: 30px;
}

h2 {
  margin: 0 0 12px;
  font-size: 18px;
}

ul {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  padding: 0;
  margin: 0;
  list-style: none;
}

li {
  padding: 9px 12px;
  border: 1px solid rgba(23, 32, 51, 0.12);
  border-radius: 8px;
  background: #f7faf8;
  font-family: inherit;
  font-size: 13px;
}

@media (max-width: 720px) {
  .shell {
    padding: 18px;
  }

  .panel {
    padding: 24px;
  }

  .grid {
    grid-template-columns: 1fr;
  }
}
</style>
