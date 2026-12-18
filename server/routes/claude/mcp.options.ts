import { mcpCorsHeaders, setMcpCorsHeaders } from '../../utils/mcpHttpHandler'
import { sendWebResponse } from 'h3'

export default defineEventHandler((event) => {
  setMcpCorsHeaders(event)
  return sendWebResponse(event, new Response(null, { status: 204, headers: mcpCorsHeaders }))
})
