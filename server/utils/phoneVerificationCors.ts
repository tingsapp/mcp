import { setHeader } from 'h3'

export const phoneVerificationCorsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Max-Age': '86400'
}

export function setPhoneVerificationCorsHeaders(event: any) {
  for (const [key, value] of Object.entries(phoneVerificationCorsHeaders)) {
    setHeader(event, key, value)
  }
}
