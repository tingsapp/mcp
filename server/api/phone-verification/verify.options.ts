import { sendNoContent, setResponseStatus } from 'h3'
import { setPhoneVerificationCorsHeaders } from '../../utils/phoneVerificationCors'

export default defineEventHandler((event) => {
  setPhoneVerificationCorsHeaders(event)
  setResponseStatus(event, 204)
  return sendNoContent(event)
})
