import { readBody } from 'h3'
import { verifyPhoneCode } from '../../utils/phoneVerification'
import { setPhoneVerificationCorsHeaders } from '../../utils/phoneVerificationCors'

export default defineEventHandler(async (event) => {
  setPhoneVerificationCorsHeaders(event)

  const body = await readBody(event)
  const phone = String(body?.phone || '').trim()
  const code = String(body?.code || '').trim()

  try {
    const { normalizedPhone, authToken } = await verifyPhoneCode(phone, code)
    return {
      ok: true,
      phone: normalizedPhone,
      verification_token: authToken
    }
  } catch (error) {
    return {
      ok: false,
      message: error instanceof Error ? error.message : 'Phone verification failed. Please check the code and try again.'
    }
  }
})
