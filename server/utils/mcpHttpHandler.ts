import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js'
import { sendWebResponse, setHeader, toWebRequest } from 'h3'
import { createTingsappMcpServer, type McpVariant } from './mcpServer'

export const mcpCorsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, mcp-session-id, Last-Event-ID, mcp-protocol-version, Authorization',
  'Access-Control-Expose-Headers': 'mcp-session-id, mcp-protocol-version'
}

export function setMcpCorsHeaders(event: any) {
  for (const [key, value] of Object.entries(mcpCorsHeaders)) {
    setHeader(event, key, value)
  }
}

export function jsonRpcError(status: number, message: string) {
  return new Response(JSON.stringify({
    jsonrpc: '2.0',
    error: {
      code: status === 401 ? -32001 : -32000,
      message
    },
    id: null
  }), {
    status,
    headers: {
      'content-type': 'application/json',
      ...mcpCorsHeaders
    }
  })
}

export async function handleMcpPost(event: any, variant: McpVariant = 'chatgpt') {
  setMcpCorsHeaders(event)

  const config = useRuntimeConfig()
  const expectedToken = config.mcpAuthToken

  if (expectedToken) {
    const authorization = event.headers.get('authorization')
    const token = authorization?.replace(/^Bearer\s+/i, '')

    if (token !== expectedToken) {
      return sendWebResponse(event, jsonRpcError(401, 'Unauthorized MCP request.'))
    }
  }

  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true
  })
  const server = createTingsappMcpServer(variant)

  try {
    await server.connect(transport)
    const response = await transport.handleRequest(toWebRequest(event))
    return sendWebResponse(event, response)
  } catch (error) {
    console.error('MCP request failed:', error)
    return sendWebResponse(event, jsonRpcError(500, 'Internal MCP server error.'))
  } finally {
    await server.close()
    await transport.close()
  }
}
