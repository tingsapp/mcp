import { readBody } from 'h3'
import { sendPhoneVerificationCode } from '../../utils/phoneVerification'
import { setPhoneVerificationCorsHeaders } from '../../utils/phoneVerificationCors'

export default defineEventHandler(async (event) => {
  setPhoneVerificationCorsHeaders(event)

  const body = await readBody(event)
  const phone = String(body?.phone || '').trim()

  try {
    const normalizedPhone = await sendPhoneVerificationCode(phone)
    return {
      ok: true,
      phone: normalizedPhone
    }
  } catch (error) {
    return {
      ok: false,
      message: error instanceof Error ? error.message : 'There is a live Tingsapp API issue.'
    }
  }
})
