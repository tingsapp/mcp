import { jsonRpcError, setMcpCorsHeaders } from '../../utils/mcpHttpHandler'
import { sendWebResponse } from 'h3'

export default defineEventHandler((event) => {
  setMcpCorsHeaders(event)
  return sendWebResponse(event, jsonRpcError(405, 'Method not allowed. Use POST for MCP requests.'))
})
