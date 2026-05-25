import { defineEventHandler } from 'h3'

declare const useRuntimeConfig: () => {
  openaiAppsChallengeToken?: string
}

export default defineEventHandler(() => {
  const config = useRuntimeConfig()
  const token = (config.openaiAppsChallengeToken || '').trim()

  return new Response(token, {
    headers: {
      'content-type': 'text/plain; charset=utf-8'
    }
  })
})
