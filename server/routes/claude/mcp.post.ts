import { handleMcpPost } from '../../utils/mcpHttpHandler'

export default defineEventHandler((event) => handleMcpPost(event, 'claude'))
