import { defineNuxtConfig } from 'nuxt/config'

declare const process: {
  env: Record<string, string | undefined>
}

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
    openaiAppsChallengeToken: process.env.OPENAI_APPS_CHALLENGE_TOKEN || '',
    tingsappApiBaseUrl: process.env.TINGSAPP_API_BASE_URL || process.env.NUXT_API_BASE_URL || 'https://api.tingsapp.com',
    public: {
      stripePublishableKey: process.env.NUXT_PUBLIC_STRIPE_PUBLISHABLE_KEY || process.env.STRIPE_PUBLISHABLE_KEY || ''
    }
  }
})
