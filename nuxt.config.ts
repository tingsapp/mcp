// https://nuxt.com/docs/api/configuration/nuxt-config
export default defineNuxtConfig({
  compatibilityDate: '2025-07-15',
  devtools: { enabled: true },
  vite: {
    server: {
      allowedHosts: ['.ngrok-free.app']
    }
  },
  runtimeConfig: {
    mcpAuthToken: process.env.MCP_AUTH_TOKEN || '',
    tingsappApiBaseUrl: process.env.TINGSAPP_API_BASE_URL || process.env.NUXT_API_BASE_URL || 'https://api.tingsapp.com',
    public: {
      stripePublishableKey: process.env.NUXT_PUBLIC_STRIPE_PUBLISHABLE_KEY || process.env.STRIPE_PUBLISHABLE_KEY || ''
    }
  }
})
