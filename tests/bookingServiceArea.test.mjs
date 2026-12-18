import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import { transform } from 'esbuild'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'

const require = createRequire(import.meta.url)
const { code } = await transform(readFileSync(new URL('../server/utils/mcpServer.ts', import.meta.url), 'utf8'), {
  loader: 'ts', format: 'cjs', platform: 'node', target: 'node20'
})
const address = (state = 'BC', country = 'Canada', city = 'Vancouver') => ({
  street_number: '123', street: 'Main Street', city, state, country, zip: 'V1V 1V1',
  formatted_address: `123 Main Street, ${city}, ${state}, ${country}`,
  latitude: 49.2827, longitude: -123.1207
})
const floor = { id: 1, name: 'Ground floor', value: 0 }
const item = { id: 1, code: 'chair', name: 'Chair', qty: 1 }
const priceInput = () => ({
  from: address(), to: address(), size: { id: 1, title: 'Small move' },
  items: [item], destination_items: [item], pickup_floor: floor, destination_floor: floor,
  moving_date: { date: '2030-01-01', time: { value: '10:00', title: '10 AM' } },
  distance: 10, duration: 20, stops: []
})
const savedQuote = () => ({
  ...priceInput(), quote_id: 'saved-quote', priced_at: Date.now(), mover: { price: 120 },
  stops: [{ address: address(), items: [item], sequence: 1, stair: floor }]
})

const quoteIdFrom = text => text.match(/quote_id for create_order_draft: (\S+)/)[1]

async function harness(t, cachedQuote, variant) {
  const directory = mkdtempSync(join(tmpdir(), 'tingsapp-mcp-coverage-'))
  const requests = []
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  if (cachedQuote) {
    mkdirSync(join(directory, '.data/quotes'), { recursive: true })
    writeFileSync(join(directory, `.data/quotes/${cachedQuote.quote_id}.json`), JSON.stringify(cachedQuote))
  }
  const module = { exports: {} }
  runInNewContext(code, {
    module, exports: module.exports, require,
    process: { cwd: () => directory },
    useRuntimeConfig: () => ({ tingsappApiBaseUrl: 'https://api.example.test' }),
    fetch: async (url, options) => {
      const path = new URL(url).pathname
      requests.push({ path, body: options.body ? JSON.parse(options.body) : null })
      const responses = {
        '/api/calculate-routes': { distance: 10, duration: 20, ordered_points: ['pickup', 'dropoff'] },
        '/api/services': [{ id: 1, slug: 'small-moves' }],
        '/api/price': { price: 120 },
        '/api/order-draft': { draft_id: 'draft-1', path: '/order?draft=draft-1' }
      }
      assert.ok(path in responses, `Unexpected API call: ${path}`)
      return new Response(JSON.stringify(responses[path]), { status: 200 })
    }
  })
  const server = module.exports.createTingsappMcpServer(variant)
  const client = new Client({ name: 'coverage-tests', version: '1.0.0' })
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  t.after(async () => { await client.close(); await server.close() })
  await server.connect(serverTransport)
  await client.connect(clientTransport)
  return {
    requests,
    listTools: () => client.listTools(),
    raw: (name, args) => client.callTool({ name, arguments: args }),
    call: async (name, args) => {
      const result = await client.callTool({ name, arguments: args })
      return result.content.filter(entry => entry.type === 'text').map(entry => entry.text).join('\n')
    }
  }
}

test('routes accept normalized BC/Canada names and BC cities outside the public directory', async t => {
  const { call, requests } = await harness(t)
  const result = await call('calculate_moving_route', {
    pickup: address(' B.C. ', ' ca ', 'Victoria'),
    dropoff: address(' british   columbia ', ' CANADA ', 'Kelowna'),
    stops: [address('B C', 'CA', 'Prince George')]
  })
  assert.match(result, /get_sizes/)
  assert.deepEqual(requests.map(request => request.path), ['/api/calculate-routes'])
})

test('routes and pricing reject non-BC pickups, destinations, and extra stops before API calls', async t => {
  const { call, requests } = await harness(t)
  for (const unsupported of [address('ON'), address('AB'), address('BC', 'US'), address(''), address('BC', '')]) {
    for (const location of ['pickup', 'dropoff', 'stop']) {
      const route = { pickup: address(), dropoff: address(), stops: [] }
      const price = priceInput()
      if (location === 'stop') {
        route.stops = [unsupported]
        price.stops = [{ address: unsupported, items: [item], stair: floor }]
      } else {
        route[location] = unsupported
        price[location === 'pickup' ? 'from' : 'to'] = unsupported
      }
      assert.match(await call('calculate_moving_route', route), /British Columbia only/)
      assert.match(await call('get_moving_price', price), /British Columbia only/)
    }
  }
  const ontario = address('ON')
  assert.match(await call('calculate_moving_route', { pickup: ontario, dropoff: ontario }), /British Columbia only/)
  assert.match(await call('get_moving_price', { ...priceInput(), from: ontario, to: ontario }), /British Columbia only/)
  assert.equal(requests.length, 0)
})

test('tool schemas require an explicit country', async t => {
  const { call, requests } = await harness(t)
  const pickup = address()
  delete pickup.country
  assert.match(await call('calculate_moving_route', { pickup, dropoff: address() }), /country/)
  assert.equal(requests.length, 0)
})

test('valid BC pricing still creates a draft with the destination retained as a stop', async t => {
  const { call, requests } = await harness(t)
  const priced = await call('get_moving_price', priceInput())
  assert.match(priced, /120.00 CAD/)
  assert.match(await call('create_order_draft', { quote_id: quoteIdFrom(priced) }), /order\?draft=draft-1/)
  assert.deepEqual(requests.map(request => request.path), ['/api/services', '/api/price', '/api/order-draft'])
  assert.equal(requests[2].body.from.state, 'BC')
  assert.equal(requests[2].body.stops[0].address.state, 'BC')
})

test('saved quotes cannot bypass coverage checks or omit required route addresses', async t => {
  const invalidQuotes = [
    { ...savedQuote(), from: address('ON'), to: address('ON') },
    { ...savedQuote(), to: address('AB') },
    { ...savedQuote(), from: address('BC', 'US') },
    { ...savedQuote(), from: null },
    { ...savedQuote(), from: { state: 'BC' } },
    { ...savedQuote(), stops: [{ address: address('ON') }] },
    { ...savedQuote(), stops: [savedQuote().stops[0], { address: address('BC', 'US') }] },
    { ...savedQuote(), stops: [{}] },
    { ...savedQuote(), stops: [null] },
    { ...savedQuote(), stops: [] },
    { ...savedQuote(), stops: null }
  ]
  for (const [index, quote] of invalidQuotes.entries()) {
    await t.test(`invalid saved route ${index + 1}`, async t => {
      const { call, requests } = await harness(t, quote)
      assert.match(await call('create_order_draft', { quote_id: 'saved-quote' }), /British Columbia only|saved quote is incomplete/)
      assert.equal(requests.length, 0)
    })
  }
})

test('legacy BC quotes with the destination stored only in stops remain valid', async t => {
  const quote = savedQuote()
  delete quote.to
  const { call, requests } = await harness(t, quote)
  assert.match(await call('create_order_draft', { quote_id: 'saved-quote' }), /draft is ready/)
  assert.deepEqual(requests.map(request => request.path), ['/api/order-draft'])
})

test('coverage instructions precede widget and quote start without making booking API calls', async t => {
  const { call, listTools, requests } = await harness(t)
  const { tools } = await listTools()
  for (const name of ['show_moving_widget', 'start_moving_quote']) {
    const description = tools.find(tool => tool.name === name).description
    assert.match(description, /Toronto, Ontario/)
    assert.match(description, /first|comes first/)
    assert.doesNotMatch(description, /Always call this tool first|Use this before replying to any customer/)
  }
  const workflow = await call('start_moving_quote', {})
  assert.ok(workflow.indexOf('COVERAGE FIRST:') < workflow.indexOf('TOOL ORDER:'))
  assert.match(workflow, /Do not call moving tools, ask for full addresses, or offer a booking link/)
  assert.match(workflow, /once per new flow/)
  assert.equal(requests.length, 0)
})

test('drafts use only the quote_id they are given, never another customer quote', async t => {
  const { call, requests } = await harness(t)
  const first = await call('get_moving_price', { ...priceInput(), from: address('BC', 'Canada', 'Burnaby') })
  const second = await call('get_moving_price', { ...priceInput(), from: address('BC', 'Canada', 'Surrey') })
  assert.notEqual(quoteIdFrom(first), quoteIdFrom(second))
  assert.match(await call('create_order_draft', { quote_id: quoteIdFrom(first) }), /draft is ready/)
  assert.equal(requests.at(-1).body.from.city, 'Burnaby')
})

test('drafts without a known, fresh quote_id make no API call', async t => {
  const { call, requests } = await harness(t, { ...savedQuote(), priced_at: Date.now() - 25 * 60 * 60 * 1000 })
  assert.match(await call('create_order_draft', {}), /Pass the quote_id/)
  assert.match(await call('create_order_draft', { quote_id: 'saved-quote' }), /not found or has expired/)
  assert.match(await call('create_order_draft', { quote_id: '../../etc/passwd' }), /not found or has expired/)
  assert.equal(requests.length, 0)
})

test('price result carries the customer wording in structured content', async t => {
  const { raw } = await harness(t)
  const { structuredContent } = await raw('get_moving_price', priceInput())
  assert.match(structuredContent.message, /Fixed moving price: \$120\.00 CAD[\s\S]*This is a fixed price[\s\S]*Do you want to continue\?/)
  assert.match(structuredContent.quote_id, /^quote_/)
})

test('the Claude endpoint lists the same tools with plain descriptions', async t => {
  const chatgpt = (await (await harness(t)).listTools()).tools
  const claude = (await (await harness(t, undefined, 'claude')).listTools()).tools
  assert.deepEqual(claude.map(tool => tool.name), chatgpt.map(tool => tool.name))
  for (const tool of claude) {
    const twin = chatgpt.find(other => other.name === tool.name)
    assert.deepEqual(tool.inputSchema, twin.inputSchema)
    assert.equal(tool.annotations.readOnlyHint, twin.annotations.readOnlyHint)
    assert.equal(tool.annotations.title, tool.title)
    assert.doesNotMatch(tool.description, /REQUIRED|\bNever\b|Do not|\bmust\b|call [a-z_]+|Display only|Show only|\bask /i, tool.name)
  }
  assert.match(chatgpt.find(tool => tool.name === 'get_sizes').description, /^REQUIRED/)
})
