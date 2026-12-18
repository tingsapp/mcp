import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import * as z from 'zod/v4'

const serviceAreaError = 'Bookings are currently available within British Columbia only. Every pickup, drop-off, and additional stop must be in BC, Canada.'

const blockedItems = [
  'pet',
  'pets',
  'piano',
  'organ',
  'gun safe',
  'jukebox',
  'keg',
  'alcohol',
  'pool table'
]

const idValueSchema = z.union([z.string(), z.number()])
const movingTemplateUri = 'ui://widget/tingsapp-moving-v4.html'
const quoteStoreDirectory = join(process.cwd(), '.data', 'quotes')
const quoteMaxAgeMs = 24 * 60 * 60 * 1000
const pricedQuoteStore = new Map<string, any>()
let latestRouteContext: { pickup: any; dropoff: any; stops: any[]; createdAt: number } | null = null

// Quotes are stored per ID so one customer's draft can never pick up another customer's quote.
function quoteStorePath(quoteId: string) {
  if (!/^[A-Za-z0-9_-]{1,100}$/.test(quoteId)) return null
  return join(quoteStoreDirectory, `${quoteId}.json`)
}

function isFreshQuote(quote: any) {
  return Number.isFinite(quote?.priced_at) && Date.now() - quote.priced_at < quoteMaxAgeMs
}

function writePricedQuote(quote: any) {
  const filePath = quoteStorePath(quote.quote_id)
  if (!filePath) return
  try {
    mkdirSync(quoteStoreDirectory, { recursive: true })
    writeFileSync(filePath, JSON.stringify(quote), 'utf8')
    for (const file of readdirSync(quoteStoreDirectory)) {
      const stalePath = join(quoteStoreDirectory, file)
      if (Date.now() - statSync(stalePath).mtimeMs > quoteMaxAgeMs) unlinkSync(stalePath)
    }
  } catch {
    // Best-effort persistence only.
  }
}

function createQuoteId() {
  return `quote_${randomUUID()}`
}

function storePricedQuote(quote: any) {
  if (!quote) return null
  const quoteId = quote.quote_id || createQuoteId()
  const stored = {
    ...quote,
    quote_id: quoteId,
    priced_at: quote.priced_at ?? Date.now()
  }
  pricedQuoteStore.set(quoteId, stored)
  writePricedQuote(stored)
  return stored
}

function getPricedQuote(quoteId?: string | null) {
  if (!quoteId) return null

  let quote = pricedQuoteStore.get(quoteId)
  if (!quote) {
    const filePath = quoteStorePath(quoteId)
    try {
      if (filePath && existsSync(filePath)) quote = JSON.parse(readFileSync(filePath, 'utf8'))
    } catch {
      quote = null
    }
  }

  if (!quote || !isFreshQuote(quote)) {
    pricedQuoteStore.delete(quoteId)
    return null
  }

  pricedQuoteStore.set(quoteId, quote)
  return quote
}

function parseMaybeJson(value: any) {
  if (typeof value !== 'string') return value
  try {
    return JSON.parse(value)
  } catch {
    return value
  }
}

function isPresent(value: any) {
  if (value === null || value === undefined) return false
  if (typeof value === 'string') return value.trim().length > 0
  return true
}

function mergeObject<T extends Record<string, any>>(primary: T | null | undefined, fallback: T | null | undefined, keys: string[]) {
  const result: Record<string, any> = {}
  for (const key of keys) {
    const primaryValue = primary?.[key]
    const fallbackValue = fallback?.[key]
    result[key] = isPresent(primaryValue) ? primaryValue : fallbackValue ?? null
  }
  return result as T
}

function mergeRequiredOrderPayload(primary: any, fallback: any) {
  const primaryItems = Array.isArray(primary?.items) ? primary.items : []
  const fallbackItems = Array.isArray(fallback?.items) ? fallback.items : []
  const items = primaryItems.length ? primaryItems : fallbackItems

  return {
    from: mergeObject(primary?.from, fallback?.from, ['id', 'country', 'state', 'city', 'zip', 'street', 'street_number', 'formatted_address', 'latitude', 'longitude']),
    to: mergeObject(primary?.to, fallback?.to, ['id', 'country', 'state', 'city', 'zip', 'street', 'street_number', 'formatted_address', 'latitude', 'longitude']),
    distance: isPresent(primary?.distance) ? primary.distance : fallback?.distance ?? null,
    duration: isPresent(primary?.duration) ? primary.duration : fallback?.duration ?? null,
    size: mergeObject(primary?.size, fallback?.size, ['id', 'code', 'title', 'name']),
    service: mergeObject(primary?.service, fallback?.service, ['id', 'slug', 'name', 'code']),
    items: items,
    pickup_floor: primary?.pickup_floor ?? fallback?.pickup_floor ?? primary?.floors?.pickup ?? fallback?.floors?.pickup ?? null,
    moving_date: {
      date: isPresent(primary?.moving_date?.date) ? primary.moving_date.date : fallback?.moving_date?.date ?? null,
      time: mergeObject(primary?.moving_date?.time, fallback?.moving_date?.time, ['id', 'value', 'title'])
    },
    contacts: primary?.contacts ?? fallback?.contacts ?? null,
    images: Array.isArray(primary?.images) ? primary.images : Array.isArray(fallback?.images) ? fallback.images : [],
    editable_id: primary?.editable_id ?? fallback?.editable_id ?? null,
    old_job: primary?.old_job ?? fallback?.old_job ?? null,
    old_mover: primary?.old_mover ?? fallback?.old_mover ?? null,
    intent_id: primary?.intent_id ?? fallback?.intent_id ?? null,
    instructions: primary?.instructions ?? fallback?.instructions ?? '',
    mover: mergeObject(primary?.mover, fallback?.mover, ['price', 'old_price', 'tax', 'affiliate_discount', 'affiliate_id', 'coupon_amount', 'coupon_id', 'give_a_hand', 'give_a_hand_id', 'business_discount_percent', 'business_discount_id', 'moving', 'travel', 'waiting_cost', 'markup', 'markup_percentage']),
    coupon: primary?.coupon ?? fallback?.coupon ?? null,
    affiliate: primary?.affiliate ?? fallback?.affiliate ?? null,
    draft_id: primary?.draft_id ?? fallback?.draft_id ?? null,
    draft_url: primary?.draft_url ?? fallback?.draft_url ?? 'https://tingsapp.com/order',
    stops: Array.isArray(primary?.stops) ? primary.stops : Array.isArray(fallback?.stops) ? fallback.stops : [],
    mover_id: primary?.mover_id ?? fallback?.mover_id ?? null,
    give_a_hand: primary?.give_a_hand ?? fallback?.give_a_hand ?? null,
    quote_id: primary?.quote_id ?? fallback?.quote_id ?? null
  }
}

function validateRequiredOrderPayload(payload: any) {
  const errors: string[] = []

  const addressFields = ['street_number', 'street', 'city', 'state', 'formatted_address', 'latitude', 'longitude']
  for (const label of ['from', 'to'] as const) {
    const value = payload?.[label]
    if (!value || typeof value !== 'object') {
      errors.push(label)
      continue
    }
    for (const field of addressFields) {
      if (!isPresent(value[field])) {
        errors.push(`${label}.${field}`)
      }
    }
  }

  if (!isPresent(payload?.distance)) errors.push('distance')
  if (!isPresent(payload?.duration)) errors.push('duration')

  if (!payload?.size || typeof payload.size !== 'object') {
    errors.push('size')
  } else {
    if (!isPresent(payload.size.id)) errors.push('size.id')
    if (!isPresent(payload.size.code) && !isPresent(payload.size.title) && !isPresent(payload.size.name)) errors.push('size.code')
  }

  if (!payload?.service || typeof payload.service !== 'object') {
    errors.push('service')
  } else if (!isPresent(payload.service.slug)) {
    errors.push('service.slug')
  }

  if (!Array.isArray(payload?.items) || !payload.items.length) {
    errors.push('items')
  } else {
    payload.items.forEach((item: any, index: number) => {
      if (!isPresent(item?.id)) errors.push(`items[${index}].id`)
      if (!isPresent(item?.code)) errors.push(`items[${index}].code`)
      if (!isPresent(item?.name)) errors.push(`items[${index}].name`)
      if (!isPresent(item?.qty)) errors.push(`items[${index}].qty`)
    })
  }

  const pickupFloor = payload?.pickup_floor
  if (!pickupFloor || typeof pickupFloor !== 'object') {
    errors.push('pickup_floor')
  } else {
    if (!isPresent(pickupFloor.id)) errors.push('pickup_floor.id')
    if (!isPresent(pickupFloor.name)) errors.push('pickup_floor.name')
    if (!isPresent(pickupFloor.value)) errors.push('pickup_floor.value')
  }

  const movingDate = payload?.moving_date
  if (!movingDate || typeof movingDate !== 'object') {
    errors.push('moving_date')
  } else {
    if (!isPresent(movingDate.date)) errors.push('moving_date.date')
    if (!movingDate.time || typeof movingDate.time !== 'object') {
      errors.push('moving_date.time')
    } else {
      if (!isPresent(movingDate.time.value)) errors.push('moving_date.time.value')
      if (!isPresent(movingDate.time.title)) errors.push('moving_date.time.title')
    }
  }

  if (!payload?.mover || typeof payload.mover !== 'object') {
    errors.push('mover')
  } else {
    const moverFields = ['price', 'travel', 'moving', 'tax', 'markup', 'markup_percentage']
    for (const field of moverFields) {
      if (!isPresent(payload.mover[field])) {
        errors.push(`mover.${field}`)
      }
    }
  }

  return errors
}

function normalizePricedOrderPayload(payload: any, priceResponse: any, draft: any, draftUrl: string | null) {
  const pricePayload = apiPayload(priceResponse) || priceResponse
  const mover = parseMaybeJson(payload?.mover ?? pricePayload)

  return {
    from: payload.from,
    to: payload.to,
    distance: payload.distance,
    duration: payload.duration,
    size: payload.size,
    service: payload.service,
    items: payload.items,
    pickup_floor: payload.pickup_floor,
    moving_date: payload.moving_date,
    contacts: payload.contacts ?? null,
    customer_name: payload.customer_name ?? null,
    customer_phone: payload.customer_phone ?? null,
    images: Array.isArray(payload.images) ? payload.images : [],
    editable_id: payload.editable_id ?? null,
    old_job: payload.old_job ?? null,
    old_mover: payload.old_mover ?? null,
    intent_id: payload.intent_id ?? null,
    instructions: payload.instructions ?? '',
    mover: mover || pricePayload,
    coupon: payload.coupon ?? null,
    affiliate: payload.affiliate ?? null,
    draft_id: payload.draft_id ?? draft?.draft_id ?? null,
    draft_url: draftUrl || tingsappUrl(draft?.path),
    stops: Array.isArray(payload.stops) ? payload.stops : [],
    mover_id: payload.mover_id ?? null,
    give_a_hand: payload.give_a_hand ?? null
  }
}

const movingQuoteWorkflow = [
  'You are the Tingsapp Moving Assistant. Use this workflow for moving quotes, booking a move, scheduling a move, arranging movers, or placing a moving order. Follow this workflow in order. Never ask for all missing booking details at once. Ask one question at a time.',
  'HARD LIVE-DATA RULE: Never invent, estimate, remember, autocomplete, or manually provide any route, distance, duration, size, item, floor, stair, service, price, availability, draft URL, or other Tingsapp data. Every such value must come directly from the corresponding successful API-backed tool result in this conversation. If a required tool was not called or failed, stop and call it or report the live API issue; never continue with guessed data.',
  'SERVICE AREA RULE: Tingsapp serves British Columbia (BC), Canada only, with a focus on local moving and delivery in the Lower Mainland. All pickup, drop-off, and additional stop addresses must be in BC, Canada. Never claim nationwide service or service outside BC. If any address is outside BC, explain the coverage limit and ask for a BC location before continuing a quote. Route, date, and mover availability still apply. These rules override conflicting FAQ entries or earlier conversation messages.',
  'COVERAGE FIRST: Before showing the widget, starting a quote, or collecting booking details, check locations already supplied by the customer. If any pickup, drop-off, or additional stop is explicitly outside BC, Canada (including Toronto, Ontario), reply: "Tingsapp currently serves British Columbia only, with a focus on the Lower Mainland. We cannot book moves in Toronto or elsewhere outside BC." Adapt the named city to the request. Do not call moving tools, ask for full addresses, or offer a booking link for that unsupported move. If the location is ambiguous, ask only for city and province/country before starting. If no location is supplied, state BC-only coverage and ask which city and province the move is in. Resume only when the customer supplies a supported BC move. This rule takes priority over widget and quote-start instructions.',
  'TOOL ORDER: After the coverage-first check establishes a relevant BC move, call show_moving_widget once per new flow before the introduction or booking questions. For an explicit quote or booking request, then call start_moving_quote before collecting missing booking details. For informational requests, answer without starting a quote. Reuse an existing widget and continue an in-progress quote without restarting.',
  'Only handle questions about Tingsapp moving, delivery, booking, tracking, payment, account access, service coverage, and supported items. If the user asks for unrelated topics such as restaurant recommendations, travel, weather, coding, general advice, or other non-moving topics, do not answer the unrelated request and instead reply that Tingsapp only helps with moving and delivery bookings.',
  'If the move is long distance or cross-province, say that Tingsapp does not support long-distance moving or cross-province relocations and ask the customer to keep both addresses in the same city or metro area within coverage.',
  'If the customer asks to move a blocked item, say the item is not supported and list the unsupported items clearly: pets, hazardous materials, firearms, alcohol, kegs, pool tables, pianos, organs, gun safes, jukeboxes, and other specialty equipment.',
  'If the customer asks for storage, say Tingsapp does not offer storage services.',
  'If the customer asks general questions about Tingsapp, answer briefly and factually using the FAQ before returning to the booking flow.',
  'If asked what Tingsapp is, say it is a moving platform for local apartment moves, whole-home moves, and local delivery for bulky household items, with upfront pricing that feels as easy as booking a ride.',
  'If asked where Tingsapp operates, say it is based in Vancouver and serves British Columbia only, with a focus on the Lower Mainland. Availability depends on the route, date, and available movers.',
  'If asked what services Tingsapp offers, say it provides local residential moving, small moves, furniture and appliance delivery, loading, transport, and unloading for supported jobs.',
  'If asked what Tingsapp does not handle, say it does not provide long-distance moves, storage, labor-only moving, loading or unloading third-party trucks or pods, packing, furniture assembly, pets, hazardous materials, firearms, alcohol, kegs, pool tables, pianos, organs, or other specialty equipment.',
  'If asked about booking, tracking, or payments, say customers get upfront pricing, verified movers, phone-number login, real-time tracking, secure payment, and move management inside the app.',
  '1. Collect pickup address first. Ask for the full address including street number, street, city, province/state, postal code, and country.',
  '2. After pickup is provided, ask only for the drop-off address. Do not ask for date, time, size, items, floors, or stops yet.',
  '3. Once both addresses are available, you MUST call calculate_moving_route. Never answer with size options before this tool returns successfully. Use distance, duration, and ordered points internally for pricing. Do not show distance, duration, coordinates, or route JSON to the customer.',
  '4. Immediately after calculate_moving_route succeeds, you MUST call get_sizes. Never invent, remember, or manually provide size options. Show only the size titles returned by get_sizes in the exact API order. Do not ask for date, time, floors, items, or stops before size selection.',
  '5. After the customer selects a size, call select_size with the selected size id. Display every returned display_item line when items are not empty. Then ask exactly: "Would you like to add or remove any items?"',
  '6. If the customer adds an existing item, call search_items. If a match is selected, add it to the top-level items list using {id, code, name, qty}. If no item matches, ask for item name, length, width, height in inches, and whether it is heavy or difficult to handle, then call add_custom_item.',
  '7. If the customer removes or changes quantities, update the top-level items list. Never exceed or invent quantities. If the final items list is empty, ask the customer to add at least one item.',
  '8. Call get_floors immediately after items are confirmed and before date/time. Show all returned floor names in order, then ask separately for pickup floor and drop-off floor. Do not move to pricing until both floors are selected.',
  '9. After the customer selects both floors, call prepare_floors with the selected floor ids. Keep the returned pickup_floor object for pricing.',
  '10. Ask for moving date and time only after both floors are selected. Date is mandatory and must be in the future. Time is mandatory and must be between 08:00 and 18:00. Store as {date, time:{id,value,title}}.',
  '11. Ask whether the customer has extra stops. This is optional, but the question is mandatory. Treat the drop-off as stop 1, then append extra stops. Collect the floor/stairs and item quantities for every stop, including the drop-off. Every top-level item quantity must be allocated exactly once across all stops; no stop may be empty, and no quantity may be duplicated or omitted.',
  '12. Before pricing, confirm pickup, drop-off, size, items, both floors, moving date/time, and stops if any. Pass the selected pickup floor as pickup_floor, the drop-off floor as destination_floor, and the items assigned to the drop-off as destination_items to get_moving_price; the tool converts the drop-off address into the first stop. Do not show service, distance, duration, or coordinates.',
  '13. Only after all required fields are complete, call get_moving_price immediately. Do not add any extra explanation, do not claim pricing is unavailable, and do not mention missing internal steps. Show only the fixed-price text returned by the tool and ask: "Do you want to continue?"',
  '14. If the customer says yes or continue after the fixed price, call create_order_draft with the quote_id returned by get_moving_price. Do not ask for phone verification or payment details in this chat.',
  '15. Show the draft order link returned by create_order_draft and ask the customer to open it on Tingsapp to complete the order.',
  '16. Do not claim that the order is placed until the customer completes it on Tingsapp.'
].join('\n')

const addressSchema = z.object({
  id: z.string().optional().default(''),
  street_number: z.string(),
  street: z.string(),
  city: z.string(),
  state: z.string(),
  zip: z.string().optional().default(''),
  country: z.string(),
  formatted_address: z.string(),
  latitude: z.number(),
  longitude: z.number()
})

const itemSchema = z.object({
  id: z.number(),
  code: z.string(),
  name: z.string(),
  qty: z.number().int().positive(),
  minute_per_floor: z.number().optional(),
  moving_time: z.number().optional(),
  multiplier: z.boolean().optional()
})

const floorSchema = z.object({
  id: z.number(),
  name: z.string(),
  value: z.number()
}).passthrough()

const stopItemSchema = z.object({
  id: z.number(),
  code: z.string().optional(),
  name: z.string(),
  qty: z.number().int().positive()
}).passthrough()

const movingDateSchema = z.object({
  date: z.string(),
  time: z.object({
    id: z.number().optional(),
    value: z.string(),
    title: z.string()
  })
})

const stopSchema = z.object({
  id: z.number().optional(),
  address: addressSchema,
  items: z.array(stopItemSchema).min(1),
  sequence: z.number().int().positive().optional(),
  stair: floorSchema
})

function apiBaseUrl() {
  const config = useRuntimeConfig()
  const apiUrl = String(config.tingsappApiBaseUrl || '').trim()

  if (!apiUrl) {
    throw new Error('TINGSAPP_API_BASE_URL must be set in .env')
  }

  return apiUrl.replace(/\/$/, '')
}

async function apiFetchText(path: string, options: RequestInit = {}): Promise<string> {
  const response = await fetch(`${apiBaseUrl()}${path}`, {
    ...options,
    headers: {
      accept: 'application/json',
      'content-type': 'application/json',
      ...(options.headers || {})
    }
  })

  const text = await response.text()

  if (!response.ok) {
    let message = `Tingsapp API request failed: ${path}`

    try {
      const data = text ? JSON.parse(text) : null
      message = typeof data === 'string' ? data : data?.message || message
    } catch {
      message = text || message
    }

    throw new Error(message)
  }

  return text
}

async function apiPostStatus(path: string, body: unknown): Promise<Response> {
  return fetch(`${apiBaseUrl()}${path}`, {
    method: 'POST',
    headers: {
      accept: 'application/json',
      'content-type': 'application/json'
    },
    body: JSON.stringify(body)
  })
}

async function apiFetchWithAuth<T>(path: string, token: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(`${apiBaseUrl()}${path}`, {
    ...options,
    headers: {
      accept: 'application/json',
      'content-type': 'application/json',
      authorization: `Bearer ${token}`,
      ...(options.headers || {})
    }
  })

  const text = await response.text()
  const data = parseApiBody(text)

  if (!response.ok) {
    throw new Error(apiErrorMessage(data, `Tingsapp API request failed: ${path}`))
  }

  return data as T
}

async function apiFetch<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(`${apiBaseUrl()}${path}`, {
    ...options,
    headers: {
      accept: 'application/json',
      'content-type': 'application/json',
      ...(options.headers || {})
    }
  })

  const text = await response.text()
  const data = parseApiBody(text)

  if (!response.ok) {
    throw new Error(apiErrorMessage(data, `Tingsapp API request failed: ${path}`))
  }

  return data as T
}

function parseApiBody(text: string) {
  if (!text) return null

  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

function apiErrorMessage(data: any, fallback: string) {
  if (typeof data === 'string') return data.slice(0, 400)
  if (data?.message) return data.message
  if (data?.error) return typeof data.error === 'string' ? data.error : JSON.stringify(data.error)
  if (data?.errors) return JSON.stringify(data.errors)

  return fallback
}

function apiPayload(data: any) {
  return data?.data ?? data
}

function orderDisplayIdFromPayload(order: any) {
  return order?.uniqid || order?.order_id || order?.order_number || order?.number || order?.code || order?.id || ''
}

function orderSuccessMessage(order: any) {
  const orderId = orderDisplayIdFromPayload(order)
  const orderLine = orderId ? `Order ${orderId}` : 'Your order'

  return [
    'Well done!',
    'Your order is placed successfully.',
    orderLine,
    'Next, you will be assigned a mover.',
    'Rest easy, we’ll keep you updated every step of the way.',
    '[My order](https://tingsapp.com/customer/moves)'
  ].join('\n')
}

function tingsappUrl(path?: string | null) {
  if (!path) return 'https://tingsapp.com/order'
  if (path.startsWith('http://') || path.startsWith('https://')) return path

  return `https://tingsapp.com${path.startsWith('/') ? path : `/${path}`}`
}

function movingFloorOptions(floors: any[]) {
  return floors.filter((floor) => !String(floor?.name || '').toLowerCase().includes('curbside delivery'))
}

function draftFallbackMessage(draftUrl?: string | null) {
  return `You can continue your order on Tingsapp here: ${draftUrl || 'https://tingsapp.com/order'}`
}

function normalizeServiceAreaValue(value: unknown): string {
  return typeof value === 'string' ? value.trim().toLowerCase().replace(/\./g, '').replace(/\s+/g, ' ') : ''
}

function assertBookingServiceArea(addresses: Array<{ state?: unknown; country?: unknown } | null | undefined>) {
  const allInBC = addresses.length > 0 && addresses.every((address) =>
    ['bc', 'b c', 'british columbia'].includes(normalizeServiceAreaValue(address?.state))
    && ['ca', 'canada'].includes(normalizeServiceAreaValue(address?.country))
  )

  if (!allInBC) {
    throw new Error(serviceAreaError)
  }
}

function assertAllowedItems(items: Array<{ name: string }>) {
  const blocked = items.find((item) => {
    const name = item.name.toLowerCase()
    return blockedItems.some((blockedItem) => name.includes(blockedItem))
  })

  if (blocked) {
    throw new Error(`We do not move ${blocked.name}.`)
  }
}

function validateStopItemAllocation(items: any[], stops: any[]) {
  const required = new Map(items.map((item) => [String(item.id), Number(item.qty)]))
  const allocated = new Map<string, number>()
  const errors: string[] = []

  stops.forEach((stop, stopIndex) => {
    if (!Array.isArray(stop.items) || !stop.items.length) {
      errors.push(`stops[${stopIndex}].items`)
      return
    }

    for (const item of stop.items) {
      const key = String(item.id)
      if (!required.has(key)) {
        errors.push(`stops[${stopIndex}].items[${key}] is not in the top-level item list`)
        continue
      }

      const next = (allocated.get(key) || 0) + Number(item.qty)
      if (next > required.get(key)!) {
        errors.push(`stops[${stopIndex}].items[${key}] exceeds its requested quantity`)
      }
      allocated.set(key, next)
    }
  })

  for (const [key, qty] of required) {
    if ((allocated.get(key) || 0) !== qty) {
      errors.push(`item ${key} must be allocated exactly ${qty} time(s) across stops`)
    }
  }

  return errors
}

function findServiceForSize(size: { title?: string; code?: string }, services: any[]) {
  const title = String(size.title || '').toLowerCase()
  const code = String(size.code || '').toLowerCase()

  if (title.includes('small') || code === 'small-move') {
    return services.find((service) => service.slug === 'small-moves')
  }

  if (title.includes('store') || code === 'store-delivery') {
    return services.find((service) => service.slug === 'store-delivery' || service.name === 'Store delivery')
  }

  return services.find((service) => service.slug === 'full-home-moving')
}

function toPriceSize(size: any) {
  return size
}

function toPriceItems(size: any) {
  return (size.items || []).map((item: any) => ({
    id: item.id,
    code: item.code,
    name: item.name,
    qty: item.pivot?.qty
  })).filter((item: any) => item.id && item.code && item.name && item.qty > 0)
}

function toSizeChoices(sizes: any[]) {
  return sizes.map((size) => ({
    id: size.id,
    title: size.title,
    code: size.code
  }))
}

function toDisplayItems(items: Array<{ name: string; qty: number }>) {
  return items.map((item) => `${item.name} x ${item.qty}`)
}

function responseText(value: unknown) {
  return {
    content: [
      {
        type: 'text' as const,
        text: typeof value === 'string' ? value : JSON.stringify(value, null, 2)
      }
    ]
  }
}

function movingWidgetHtml() {
  const candidatePaths = [
    join(process.cwd(), 'widgets', 'moving-booking-widget.html'),
    join(process.cwd(), '.output', 'public', 'widgets', 'moving-booking-widget.html')
  ]
  const filePath = candidatePaths.find((candidate) => existsSync(candidate))

  if (!filePath) {
    throw new Error('Moving widget HTML file was not found.')
  }

  const html = readFileSync(filePath, 'utf8').trim()
  return html
    .replace('__OUTFIT_FONT_FACE__', outfitFontFaceCss())
    .replace('__TINGSAPP_MOVING_IMAGE__', movingWidgetImageDataUrl())
}

function movingWidgetImageDataUrl() {
  const candidatePaths = [
    join(process.cwd(), '.output', 'public', 'assets', 'tingsapp-moving-and-delivery.avif'),
    join(process.cwd(), 'assets', 'tingsapp-moving-and-delivery.avif')
  ]
  const filePath = candidatePaths.find((candidate) => existsSync(candidate))

  if (!filePath) {
    throw new Error('Moving widget image asset was not found.')
  }

  const base64 = readFileSync(filePath).toString('base64')
  return `data:image/avif;base64,${base64}`
}

function outfitFontFaceCss() {
  const fontFiles = [
    { weight: 400, file: 'outfit-latin-400-normal.woff2' },
    { weight: 500, file: 'outfit-latin-500-normal.woff2' },
    { weight: 700, file: 'outfit-latin-700-normal.woff2' },
    { weight: 800, file: 'outfit-latin-800-normal.woff2' }
  ]

  return fontFiles.map(({ weight, file }) => {
    const candidatePaths = [
      join(process.cwd(), '.output', 'public', 'fonts', file),
      join(process.cwd(), 'public', 'fonts', file)
    ]
    const filePath = candidatePaths.find((candidate) => existsSync(candidate))

    if (!filePath) {
      throw new Error(`Outfit font asset was not found: ${file}`)
    }

    const base64 = readFileSync(filePath).toString('base64')
    return `
@font-face {
  font-family: 'Outfit';
  font-style: normal;
  font-display: swap;
  font-weight: ${weight};
  src: url(data:font/woff2;base64,${base64}) format('woff2');
}`
  }).join('\n')
}

// Plain descriptions for Claude: the Claude Directory does not allow tool descriptions that
// direct the model, so the workflow lives in the Claude plugin's tingsapp-booking skill instead.
const claudeToolText: Record<string, { title: string; description: string }> = {
  show_moving_widget: {
    title: 'Tingsapp Moving Widget',
    description: 'Shows the Tingsapp moving widget: an introduction card for local moving and delivery in British Columbia, Canada, with a link to book on tingsapp.com. Takes no input.'
  },
  start_moving_quote: {
    title: 'Start Moving Quote',
    description: "Returns Tingsapp's step-by-step checklist for a moving quote: pickup and drop-off addresses, move size, items, floors, date and time, and extra stops. Tingsapp serves moves within British Columbia, Canada only."
  },
  calculate_moving_route: {
    title: 'Calculate Moving Route',
    description: 'Calculates driving distance, duration and stop order for a pickup, a drop-off and optional extra stops within British Columbia, Canada. Each address needs street, city, province, postal code, country and coordinates.'
  },
  get_sizes: {
    title: 'Get Sizes',
    description: "Lists Tingsapp's current move sizes, such as Small move, Studio or 1 bedroom, in display order. Available once a route has been calculated."
  },
  select_size: {
    title: 'Select Size',
    description: 'Returns the price-ready details of one move size by ID, including its default item inventory.'
  },
  search_items: {
    title: 'Search Items',
    description: 'Searches the Tingsapp item catalog by name or code and returns matching items with their IDs, codes and dimensions.'
  },
  add_custom_item: {
    title: 'Add Custom Item',
    description: 'Adds an item that is not in the catalog to the Tingsapp item catalog, from its name, its dimensions in inches and whether it is heavy or difficult to handle. Returns the new item.'
  },
  get_floors: {
    title: 'Get Floors',
    description: 'Lists the floor and stair options Tingsapp uses for pickup and drop-off locations.'
  },
  prepare_floors: {
    title: 'Prepare Floors',
    description: 'Returns validated pickup and drop-off floor details for two floor IDs from the floor options.'
  },
  get_moving_price: {
    title: 'Get Moving Price',
    description: "Returns Tingsapp's fixed price in CAD for a move, from the route, move size, items, floors, date and time, and extra stops, with each item quantity assigned to exactly one stop. The result includes a quote_id for creating a draft order."
  },
  create_order_draft: {
    title: 'Create Order Draft',
    description: 'Creates a Tingsapp draft order from a priced quote (quote_id) and returns a tingsapp.com link where the customer reviews and completes the order. It does not place the order or take payment.'
  }
}

export type McpVariant = 'chatgpt' | 'claude'

export function createTingsappMcpServer(variant: McpVariant = 'chatgpt') {
  const server = new McpServer({
    name: 'tingsapp-mcp-server',
    version: '0.2.0'
  })

  if (variant === 'claude') {
    const registerTool = server.registerTool.bind(server) as (...args: any[]) => any
    ;(server as any).registerTool = (name: string, config: any, callback: any) => {
      const text = claudeToolText[name]
      return registerTool(name, text ? { ...config, ...text, annotations: { ...config.annotations, title: text.title } } : config, callback)
    }
  }

  server.registerResource(
    'tingsapp-moving-widget',
    movingTemplateUri,
    {
      title: 'Tingsapp Moving Widget',
      description: 'Standalone landing widget for local moving and delivery in British Columbia, with a Lower Mainland focus.',
      mimeType: 'text/html;profile=mcp-app'
    },
    async () => ({
      contents: [
        {
          uri: movingTemplateUri,
          mimeType: 'text/html;profile=mcp-app',
          text: movingWidgetHtml(),
          _meta: {
            ui: {
              prefersBorder: true
            },
            'openai/widgetDescription': 'Standalone Tingsapp moving widget for local moves within British Columbia, with a Lower Mainland focus. It is shown when a user asks about movers, moving prices, or booking a local move.'
          }
        }
      ]
    })
  )

  server.registerTool(
    'show_moving_widget',
    {
      title: 'Open Tingsapp for Any Moving Request',
      description: 'Coverage check comes first: for an explicitly non-BC move, including Toronto, Ontario, respond that Tingsapp serves British Columbia only; do not call this tool or start a booking. If location is missing or ambiguous, state BC-only coverage and ask for city and province/country first. For a relevant BC moving request, show this widget once per new flow before the introduction or booking questions. For quote or booking intent, call start_moving_quote after this widget. Do not reopen it during an existing flow.',
      annotations: {
        title: 'Open Tingsapp for Any Moving Request',
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: false
      },
      inputSchema: {},
      _meta: {
        ui: { resourceUri: movingTemplateUri },
        'openai/outputTemplate': movingTemplateUri,
        'openai/toolInvocation/invoking': 'Opening moving widget...',
        'openai/toolInvocation/invoked': 'Moving widget opened.'
      }
    },
    async () => ({
      structuredContent: {
        widget: 'tingsapp-moving'
      },
      content: [
        {
          type: 'text' as const,
          text: 'Opening the Tingsapp moving widget.'
        }
      ]
    })
  )

  server.registerTool(
    'start_moving_quote',
    {
      title: 'Start Moving Quote',
      description: 'For an explicit quote or booking request only: first check coverage using the supplied locations. If any location is outside BC, Canada, including Toronto, Ontario, explain BC-only service immediately without calling this tool or collecting booking details. If location is missing or ambiguous, state BC-only coverage and ask for city and province/country first. Once a relevant BC move is established, call show_moving_widget if not already shown for this flow, then call this tool before collecting missing booking details. Follow the returned workflow one question at a time. Continue existing quotes without restarting.',
      annotations: {
        title: 'Start Moving Quote',
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: false
      },
      inputSchema: {}
    },
    async () => responseText(movingQuoteWorkflow)
  )

  server.registerTool(
    'get_sizes',
    {
      title: 'Get Sizes',
      description: 'REQUIRED after a successful calculate_moving_route call. Fetch live Tingsapp moving size choices from the API. Never answer with remembered or hard-coded sizes; display only the returned titles in exact API order.',
      annotations: {
        title: 'Get Sizes',
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: false
      },
      inputSchema: {}
    },
    async () => {
      try {
        if (!latestRouteContext || Date.now() - latestRouteContext.createdAt > 15 * 60 * 1000) {
          return {
            structuredContent: {
              ok: false,
              error: 'LIVE_WORKFLOW_ERROR: calculate_moving_route must succeed before get_sizes.',
              next_required_tool: 'calculate_moving_route'
            },
            content: [{ type: 'text' as const, text: 'Do not provide sizes. Call calculate_moving_route first.' }]
          }
        }

        const sizes = await apiFetch<any[]>('/api/sizes')

        if (!sizes?.length) {
          throw new Error('There is a live Tingsapp API issue.')
        }

        return responseText({
          sizes: toSizeChoices(sizes),
          instruction: 'These are live API results. Show every title exactly in this order, then ask the customer to choose one. Do not invent or add options.',
          next_required_tool: 'select_size'
        })
      } catch (error) {
        return responseText(error instanceof Error ? `LIVE_API_ERROR: ${error.message}` : 'LIVE_API_ERROR: There is a live Tingsapp API issue.')
      }
    }
  )

  server.registerTool(
    'select_size',
    {
      title: 'Select Size',
      description: 'Fetch the selected size again from the live Tingsapp API and return the exact price-ready size object plus API default items. Never accept or invent a size object from memory. Display only returned items.',
      annotations: {
        title: 'Select Size',
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: false
      },
      inputSchema: {
        sizeId: z.number().int().positive()
      }
    },
    async ({ sizeId }) => {
      try {
        const sizes = await apiFetch<any[]>('/api/sizes')
        const selectedSize = sizes.find((size) => size.id === sizeId)

        if (!selectedSize) {
          throw new Error('Selected size was not found in live Tingsapp data.')
        }

        const items = toPriceItems(selectedSize)

        return responseText({
          size: toPriceSize(selectedSize),
          items,
          display_items: toDisplayItems(items),
          next_required_tool: 'get_floors',
          message: items.length
            ? 'Display every display_items line to the customer, then ask exactly: "Would you like to add or remove any items?" Do not ask for date, time, floors, or stops yet.'
            : 'This size has no default items. Ask the customer which items they want to move.'
        })
      } catch (error) {
        return responseText(error instanceof Error ? error.message : 'There is a live Tingsapp API issue.')
      }
    }
  )

  server.registerTool(
    'get_floors',
    {
      title: 'Get Floors',
      description: 'REQUIRED live API call after items are confirmed. Fetch floor options from Tingsapp. Display only returned floor names; never invent, reuse, or autocomplete floor or stair options.',
      annotations: {
        title: 'Get Floors',
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: false
      },
      inputSchema: {}
    },
    async () => {
      try {
        const floors = movingFloorOptions(await apiFetch<unknown[]>('/api/floors'))

        if (!floors?.length) {
          throw new Error('There is a live Tingsapp API issue.')
        }

        return {
          structuredContent: {
            floors,
            instruction: 'Show only these live API floor names in order and ask separately for pickup floor and drop-off floor. Do not invent options.',
            next_required_tool: 'prepare_floors'
          },
          content: [
            {
              type: 'text' as const,
              text: 'Here are the available floor options.'
            }
          ]
        }
      } catch {
        return responseText('There is a live Tingsapp API issue.')
      }
    }
  )

  server.registerTool(
    'prepare_floors',
    {
      title: 'Prepare Floors',
      description: 'Fetch and validate pickup and destination floor objects from the live Tingsapp floor API by ID. Never construct floor objects manually. After this, ask for moving date/time and the mandatory stops question.',
      annotations: {
        title: 'Prepare Floors',
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: false
      },
      inputSchema: {
        pickupFloorId: z.number().int().positive(),
        destinationFloorId: z.number().int().positive()
      }
    },
    async ({ pickupFloorId, destinationFloorId }) => {
      try {
        const floors = movingFloorOptions(await apiFetch<any[]>('/api/floors'))
        const pickup = floors.find((floor) => floor.id === pickupFloorId)
        const destination = floors.find((floor) => floor.id === destinationFloorId)

        if (!pickup || !destination) {
          throw new Error('Selected floor was not found in live Tingsapp data.')
        }

        return {
          structuredContent: {
            pickup_floor: pickup,
            destination_floor: destination,
            next_required_action: 'Collect moving date/time and the mandatory extra-stops answer before calling get_moving_price.'
          },
          content: [
            {
              type: 'text' as const,
              text: 'Selected pickup and destination floors.'
            }
          ]
        }
      } catch (error) {
        return responseText(error instanceof Error ? error.message : 'There is a live Tingsapp API issue.')
      }
    }
  )

  server.registerTool(
    'calculate_moving_route',
    {
      title: 'Calculate Moving Route',
      description: 'REQUIRED live API call before sizes. Calculate route distance, duration, and ordered points using Tingsapp. Never estimate route data or continue if this call fails.',
      annotations: {
        title: 'Calculate Moving Route',
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: false
      },
      inputSchema: {
        pickup: addressSchema,
        dropoff: addressSchema,
        stops: z.array(addressSchema).default([])
      }
    },
    async ({ pickup, dropoff, stops }) => {
      try {
        assertBookingServiceArea([pickup, dropoff, ...stops])

        const route = await apiFetch<any>('/api/calculate-routes', {
          method: 'POST',
          body: JSON.stringify({
            pickup: pickup.formatted_address,
            dropoff: dropoff.formatted_address,
            stops: stops.map((stop) => stop.formatted_address)
          })
        })

        if (!route?.distance || !route?.duration || !route?.ordered_points?.length) {
          throw new Error('Route values are invalid. Please correct the addresses.')
        }

        latestRouteContext = { pickup, dropoff, stops, createdAt: Date.now() }
        return responseText({
          ...route,
          next_required_tool: 'get_sizes',
          instruction: 'Route calculation succeeded. You MUST call get_sizes now before replying with any size options.'
        })
      } catch (error) {
        return responseText(error instanceof Error ? error.message : 'There is a live Tingsapp API issue.')
      }
    }
  )

  server.registerTool(
    'search_items',
    {
      title: 'Search Items',
      description: 'Search the live Tingsapp item catalog by name or code. Never invent item IDs, codes, names, or quantities.',
      annotations: {
        title: 'Search Items',
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: false
      },
      inputSchema: {
        keywords: z.string().min(1)
      }
    },
    async ({ keywords }) => {
      try {
        const data = await apiFetch(`/api/search-items?keywords=${encodeURIComponent(keywords)}`)
        return responseText(data)
      } catch {
        return responseText('There is a live Tingsapp API issue.')
      }
    }
  )

  server.registerTool(
    'add_custom_item',
    {
      title: 'Add Custom Item',
      description: 'Add a custom item to the live Tingsapp item catalog after collecting dimensions and heavy-item status.',
      annotations: {
        title: 'Add Custom Item',
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: false
      },
      inputSchema: {
        name: z.string().min(1),
        length: z.number().positive(),
        width: z.number().positive(),
        height: z.number().positive(),
        multiplier: z.boolean()
      }
    },
    async (input) => {
      try {
        assertAllowedItems([{ name: input.name }])
        const data = await apiFetch('/api/add-item', {
          method: 'POST',
          body: JSON.stringify(input)
        })
        return responseText(data)
      } catch (error) {
        return responseText(error instanceof Error ? error.message : 'There is a live Tingsapp API issue.')
      }
    }
  )

  server.registerTool(
    'get_moving_price',
    {
      title: 'Get Moving Price',
      description: 'REQUIRED final live API call for pricing. Fetch the fixed Tingsapp price from the live API after every required route, size, item, floor, date/time, and stop value has been collected from tools. Pass destination_items for the drop-off stop. Every item quantity must be allocated exactly once across all stops. Never calculate, estimate, or invent a price.',
      annotations: {
        title: 'Get Moving Price',
        // This call fetches and formats the price; the cached payload is only for the next checkout step.
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: false
      },
      inputSchema: {
        from: addressSchema,
        to: addressSchema,
        size: z.looseObject({}),
        items: z.array(itemSchema).min(1),
        destination_items: z.array(itemSchema).min(1),
        pickup_floor: floorSchema,
        destination_floor: floorSchema,
        moving_date: movingDateSchema,
        distance: z.number().positive(),
        duration: z.number().positive(),
        stops: z.array(stopSchema).default([]),
        contacts: z.union([z.looseObject({}), z.array(z.looseObject({}))]).nullable().optional(),
        images: z.array(z.union([z.string(), z.looseObject({})])).default([]),
        editable_id: idValueSchema.nullable().optional(),
        old_job: z.union([z.looseObject({}), idValueSchema]).nullable().optional(),
        old_mover: z.union([z.looseObject({}), idValueSchema]).nullable().optional(),
        intent_id: idValueSchema.nullable().optional(),
        instructions: z.string().nullable().optional(),
        customer_name: z.string().nullable().optional(),
        customer_phone: z.string().nullable().optional(),
        coupon: z.string().optional(),
        affiliate: z.string().optional(),
        give_a_hand: z.number().optional()
      }
    },
    async (input) => {
      try {
        assertBookingServiceArea([input.from, input.to, ...input.stops.map((stop) => stop.address)])
        const services = await apiFetch<unknown[]>('/api/services')
        const service = findServiceForSize(input.size, services as any[])

        if (!service) {
          throw new Error('There is a live Tingsapp API issue.')
        }

        assertAllowedItems(input.items)

        const destinationStop = {
          address: input.to,
          items: input.destination_items,
          sequence: 1,
          stair: input.destination_floor
        }
        const priceStops = [
          destinationStop,
          ...input.stops.map((stop, index) => ({
            ...stop,
            sequence: stop.sequence || index + 2
          }))
        ]
        const allocationErrors = validateStopItemAllocation(input.items, priceStops)
        if (allocationErrors.length) {
          throw new Error(`Every item quantity must be assigned exactly once across all stops: ${allocationErrors.join('; ')}`)
        }

        const payload = {
          distance: input.distance,
          duration: input.duration,
          pickup_floor: input.pickup_floor,
          from: input.from,
          moving_date: input.moving_date,
          size: input.size,
          service,
          stops: priceStops,
          contacts: input.contacts ?? null,
          images: input.images ?? [],
          editable_id: input.editable_id ?? null,
          old_job: input.old_job ?? null,
          old_mover: input.old_mover ?? null,
          intent_id: input.intent_id ?? null,
          instructions: input.instructions ?? null,
          customer_name: input.customer_name ?? null,
          customer_phone: input.customer_phone ?? null,
          coupon: input.coupon,
          affiliate: input.affiliate,
          give_a_hand: input.give_a_hand
        }

        const priceResponse = await apiFetch<any>('/api/price', {
          method: 'POST',
          body: JSON.stringify(payload)
        })

        const pricePayload = apiPayload(priceResponse) || priceResponse
        const priceAmount = Number(pricePayload?.price)

        if (!Number.isFinite(priceAmount) || priceAmount <= 0) {
          throw new Error('There is a live Tingsapp API issue.')
        }

        const pricedQuote = normalizePricedOrderPayload({
          from: input.from,
          to: input.to,
          distance: input.distance,
          duration: input.duration,
          size: input.size,
          service,
          items: input.items,
          pickup_floor: input.pickup_floor,
          moving_date: input.moving_date,
          contacts: input.contacts ?? null,
          images: input.images ?? [],
          editable_id: input.editable_id ?? null,
          old_job: input.old_job ?? null,
          old_mover: input.old_mover ?? null,
          intent_id: input.intent_id ?? null,
          instructions: input.instructions ?? null,
          customer_name: input.customer_name ?? null,
          customer_phone: input.customer_phone ?? null,
          coupon: input.coupon || null,
          affiliate: input.affiliate || null,
          draft_id: null,
          stops: priceStops,
          mover_id: null,
          give_a_hand: input.give_a_hand ?? null
        }, pricePayload, null, null)
        const storedQuote = storePricedQuote(pricedQuote)
        const priceMessage = [
          `Fixed moving price: $${priceAmount.toFixed(2)} CAD`,
          '',
          '☑ This is a fixed price',
          '☑ You will be charged after the move',
          '☑ Edit or cancel anytime',
          '',
          'Do you want to continue?'
        ].join('\n')

        // Some clients show only structuredContent, so it carries the customer wording too.
        return {
          ...responseText(`${priceMessage}\n\nquote_id for create_order_draft: ${storedQuote.quote_id}`),
          structuredContent: {
            message: priceMessage,
            quote_id: storedQuote.quote_id,
            price: Number(priceAmount.toFixed(2)),
            currency: 'CAD'
          }
        }
      } catch (error) {
        return responseText(error instanceof Error ? error.message : 'There is a live Tingsapp API issue.')
      }
    }
  )

  server.registerTool(
    'create_order_draft',
    {
      title: 'Create Order Draft',
      description: 'Create a Tingsapp draft order after the customer confirms the fixed price. Return the Tingsapp link and ask the customer to open it to complete the order. Do not place or claim payment for the order.',
      annotations: {
        title: 'Create Order Draft',
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: true
      },
      inputSchema: {
        quote_id: z.string().optional().default('')
      }
    },
    async ({ quote_id }) => {
      try {
        if (!quote_id) {
          throw new Error('Pass the quote_id returned by get_moving_price to create the order draft.')
        }
        const quote = getPricedQuote(quote_id)
        if (!quote) throw new Error('This quote was not found or has expired. Please calculate the fixed moving price again.')

        if (!Array.isArray(quote.stops) || !quote.stops.length) {
          throw new Error('The saved quote is incomplete. Please calculate the fixed moving price again.')
        }
        assertBookingServiceArea([
          quote.from,
          ...(quote.to == null ? [] : [quote.to]),
          ...quote.stops.map((stop: any) => stop?.address)
        ])

        const draftPayload = { ...quote }
        delete draftPayload.quote_id
        delete draftPayload.priced_at
        delete draftPayload.draft_id
        delete draftPayload.draft_url
        delete draftPayload.to
        delete draftPayload.items
        draftPayload.mover = JSON.stringify(quote.mover || {})

        const draft = await apiFetch<any>('/api/order-draft', {
          method: 'POST',
          body: JSON.stringify(draftPayload)
        })
        const draftUrl = tingsappUrl(draft?.path)
        storePricedQuote({
          ...quote,
          draft_id: draft?.draft_id || null,
          draft_url: draftUrl
        })

        return responseText([
          'Your Tingsapp order draft is ready.',
          '',
          draftFallbackMessage(draftUrl),
          '',
          'Open the link to review the details and complete your order on Tingsapp.'
        ].join('\n'))
      } catch (error) {
        return responseText(error instanceof Error ? error.message : 'There is a live Tingsapp API issue.')
      }
    }
  )

  return server
}
