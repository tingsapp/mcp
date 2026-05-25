import { defineEventHandler } from 'h3'

declare const useRuntimeConfig: () => {
  openaiAppsChallengeToken?: string
}

export default defineEventHandler(() => {
  const config = useRuntimeConfig()
  return config.openaiAppsChallengeToken || ''
})
