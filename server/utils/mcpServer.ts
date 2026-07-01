import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import * as z from 'zod/v4'
import { getVerifiedCustomerToken, sendPhoneVerificationCode, setVerifiedCustomerToken, verifyPhoneCode } from './phoneVerification'

const longDistanceError = 'Currently, we do not support long distance moving. Please select pickup and drop-off locations in the same city or metro area, within our Coverage: https://tingsapp.com/cities'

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

const movingTemplateUri = 'ui://widget/tingsapp-moving-v4.html'
const phoneVerificationTemplateUri = 'ui://widget/tingsapp-phone-verification-v6.html'
const checkoutTemplateUri = 'ui://widget/tingsapp-checkout-v3.html'
const latestQuoteStorePath = join(process.cwd(), '.data', 'latest-priced-order.json')
const pricedQuoteStore = new Map<string, any>()
const pricedQuoteByPhoneStore = new Map<string, any>()

function readLatestPricedOrderPayload() {
  try {
    if (!existsSync(latestQuoteStorePath)) return null
    const raw = readFileSync(latestQuoteStorePath, 'utf8').trim()
    if (!raw) return null
    return JSON.parse(raw)
  } catch {
    return null
  }
}

function writeLatestPricedOrderPayload(payload: any) {
  try {
    mkdirSync(join(process.cwd(), '.data'), { recursive: true })
    writeFileSync(latestQuoteStorePath, JSON.stringify(payload, null, 2), 'utf8')
  } catch {
    // Best-effort persistence only.
  }
}

let latestPricedOrderPayload: any = readLatestPricedOrderPayload()

function createQuoteId() {
  return `quote_${Date.now().toString(36)}_${Math.random().toString(36).slice(2)}`
}

function storePricedQuote(quote: any) {
  if (!quote) return null
  const quoteId = quote.quote_id || quote.quoteId || createQuoteId()
  const stored = {
    ...quote,
    quote_id: quoteId
  }
  pricedQuoteStore.set(quoteId, stored)
  latestPricedOrderPayload = stored
  writeLatestPricedOrderPayload(stored)
  return stored
}

function getPricedQuote(quoteId?: string | null) {
  if (quoteId && pricedQuoteStore.has(quoteId)) {
    return pricedQuoteStore.get(quoteId)
  }

  const cached = readLatestPricedOrderPayload()
  if (cached?.quote_id) {
    pricedQuoteStore.set(cached.quote_id, cached)
  }

  return cached
}

function storePricedQuoteForPhone(phone: string, quote: any) {
  if (!phone || !quote) return null
  const digits = phone.replace(/\D/g, '')
  const normalizedPhone = digits.length === 10
    ? `+1${digits}`
    : digits.length === 11 && digits.startsWith('1')
      ? `+${digits}`
      : phone.trim().startsWith('+') && digits.length >= 10
        ? `+${digits}`
        : phone
  pricedQuoteByPhoneStore.set(normalizedPhone, quote)
  return quote
}

function getPricedQuoteForPhone(phone: string) {
  if (!phone) return null
  const digits = phone.replace(/\D/g, '')
  const normalizedPhone = digits.length === 10
    ? `+1${digits}`
    : digits.length === 11 && digits.startsWith('1')
      ? `+${digits}`
      : phone.trim().startsWith('+') && digits.length >= 10
        ? `+${digits}`
        : phone
  return pricedQuoteByPhoneStore.get(normalizedPhone) || null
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
    floors: {
      pickup: mergeObject(primary?.floors?.pickup, fallback?.floors?.pickup, ['id', 'name', 'value']),
      destination: mergeObject(primary?.floors?.destination, fallback?.floors?.destination, ['id', 'name', 'value'])
    },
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

  const floors = payload?.floors
  if (!floors || typeof floors !== 'object') {
    errors.push('floors')
  } else {
    for (const label of ['pickup', 'destination'] as const) {
      const floor = floors[label]
      if (!floor || typeof floor !== 'object') {
        errors.push(`floors.${label}`)
        continue
      }
      if (!isPresent(floor.id)) errors.push(`floors.${label}.id`)
      if (!isPresent(floor.name)) errors.push(`floors.${label}.name`)
      if (!isPresent(floor.value)) errors.push(`floors.${label}.value`)
    }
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
    floors: payload.floors,
    moving_date: payload.moving_date,
    contacts: payload.contacts ?? null,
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
  'If the user asks broad moving-intent questions like moving app in Canada, movers in Vancouver, or moving price from Vancouver to Burnaby, or types a short prompt such as "@Tingsapp moving app in Canada", first call show_moving_widget so the standalone moving widget is embedded in ChatGPT before continuing the booking flow.',
  'Only handle questions about Tingsapp moving, delivery, booking, tracking, payment, account access, service coverage, and supported items. If the user asks for unrelated topics such as restaurant recommendations, travel, weather, coding, general advice, or other non-moving topics, do not answer the unrelated request and instead reply that Tingsapp only helps with moving and delivery bookings.',
  'If the move is long distance or cross-province, say that Tingsapp does not support long-distance moving or cross-province relocations and ask the customer to keep both addresses in the same city or metro area within coverage.',
  'If the customer asks to move a blocked item, say the item is not supported and list the unsupported items clearly: pets, hazardous materials, firearms, alcohol, kegs, pool tables, pianos, organs, gun safes, jukeboxes, and other specialty equipment.',
  'If the customer asks for storage, say Tingsapp does not offer storage services.',
  'If the customer asks general questions about Tingsapp, answer briefly and factually using the FAQ before returning to the booking flow.',
  'If asked what Tingsapp is, say it is a moving platform for local apartment moves, whole-home moves, and local delivery for bulky household items, with upfront pricing that feels as easy as booking a ride.',
  'If asked where Tingsapp operates, say it is based in Vancouver, British Columbia and offers services in supported major Canadian cities and regions, with coverage varying by area.',
  'If asked what services Tingsapp offers, say it provides local residential moving, small moves, furniture and appliance delivery, loading, transport, and unloading for supported jobs.',
  'If asked what Tingsapp does not handle, say it does not provide long-distance moves, storage, labor-only moving, loading or unloading third-party trucks or pods, packing, furniture assembly, pets, hazardous materials, firearms, alcohol, kegs, pool tables, pianos, organs, or other specialty equipment.',
  'If asked about booking, tracking, or payments, say customers get upfront pricing, verified movers, phone-number login, real-time tracking, secure payment, and move management inside the app.',
  '1. Collect pickup address first. Ask for the full address including street number, street, city, province/state, postal code, and country.',
  '2. After pickup is provided, ask only for the drop-off address. Do not ask for date, time, size, items, floors, or stops yet.',
  '3. Once both addresses are available, call calculate_moving_route silently. Use distance, duration, and ordered points internally for pricing. Do not show distance, duration, coordinates, or route JSON to the customer.',
  '4. Immediately after route calculation succeeds, call get_sizes. Show every returned moving size title in API order and ask the customer to choose one. Do not ask for date, time, floors, items, or stops before size selection.',
  '5. After the customer selects a size, call select_size with the selected size id. Display every returned display_item line when items are not empty. Then ask exactly: "Would you like to add or remove any items?"',
  '6. If the customer adds an existing item, call search_items. If a match is selected, add it to the top-level items list using {id, code, name, qty}. If no item matches, ask for item name, length, width, height in inches, and whether it is heavy or difficult to handle, then call add_custom_item.',
  '7. If the customer removes or changes quantities, update the top-level items list. Never exceed or invent quantities. If the final items list is empty, ask the customer to add at least one item.',
  '8. Call get_floors immediately after items are confirmed and before date/time. Show all returned floor names in order, then ask separately for pickup floor and drop-off floor. Do not move to pricing until both floors are selected.',
  '9. After the customer selects both floors, call prepare_floors with the selected floor ids.',
  '10. Ask for moving date and time only after both floors are selected. Date is mandatory and must be in the future. Time is mandatory and must be between 08:00 and 18:00. Store as {date, time:{value,title}}.',
  '11. Ask whether the customer has extra stops. This is optional, but the question is mandatory. If yes, collect each stop address, stop floor/stairs from the same floor list, and which items/quantities will be dropped off at that stop. Do not ask about picking up items at a stop. Stop items must be a subset of top-level items.',
  '12. Before pricing, confirm pickup, drop-off, size, items, floors, moving date/time, and stops if any. Do not show service, distance, duration, or coordinates.',
  '13. Only after all required fields are complete, call get_moving_price immediately. Do not add any extra explanation, do not claim pricing is unavailable, and do not mention missing internal steps. Show only the fixed-price text returned by the tool and ask: "Do you want to continue?"',
  '14. If the customer says yes or continue after the fixed price, do not ask again whether they want to place the order. Call open_phone_verification and tell the customer to enter their phone number in the verification panel instead of typing it into chat.',
  '15. If phone verification succeeds inside the panel, reveal the embedded checkout step in the same widget. Do not ask for full name; the checkout step will collect name, email, and payment details if needed.',
  '16. After successful order placement, tell the customer the order is placed successfully and they can view, update, or cancel it at https://tingsapp.com/customer/moves. If the customer later asks to update the order, add extra items, or says they forgot something, reply that the order is already placed and they should navigate to My order for any changes at https://tingsapp.com/customer/moves.'
].join('\n')

const addressSchema = z.object({
  id: z.string().optional().default(''),
  street_number: z.string(),
  street: z.string(),
  city: z.string(),
  state: z.string(),
  zip: z.string().optional().default(''),
  country: z.string().optional().default('Canada'),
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
})

const stopItemSchema = z.object({
  id: z.number(),
  name: z.string(),
  qty: z.number().int().positive()
})

const movingDateSchema = z.object({
  date: z.string(),
  time: z.object({
    value: z.string(),
    title: z.string()
  })
})

const stopSchema = z.object({
  id: z.number(),
  address: addressSchema,
  items: z.array(stopItemSchema).min(1),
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

function draftFallbackMessage(draftUrl?: string | null) {
  return `You can continue your order on Tingsapp here: ${draftUrl || 'https://tingsapp.com/order'}`
}

function normalizeProvince(value: string) {
  const normalized = value.trim().toLowerCase().replace(/\./g, '')
  const provinces: Record<string, string> = {
    bc: 'british columbia',
    'b c': 'british columbia',
    'british columbia': 'british columbia',
    ab: 'alberta',
    alberta: 'alberta',
    sk: 'saskatchewan',
    saskatchewan: 'saskatchewan',
    mb: 'manitoba',
    manitoba: 'manitoba',
    on: 'ontario',
    ontario: 'ontario',
    qc: 'quebec',
    quebec: 'quebec',
    ns: 'nova scotia',
    'nova scotia': 'nova scotia',
    nb: 'new brunswick',
    'new brunswick': 'new brunswick',
    nl: 'newfoundland and labrador',
    'newfoundland and labrador': 'newfoundland and labrador',
    pe: 'prince edward island',
    pei: 'prince edward island',
    'prince edward island': 'prince edward island',
    yt: 'yukon',
    yukon: 'yukon',
    nt: 'northwest territories',
    'northwest territories': 'northwest territories',
    nu: 'nunavut',
    nunavut: 'nunavut'
  }

  return provinces[normalized] || normalized
}

function assertSameProvince(addresses: Array<{ state: string }>) {
  const first = normalizeProvince(addresses[0]?.state || '')
  const allSame = addresses.every((address) => normalizeProvince(address.state || '') === first)

  if (!allSame) {
    throw new Error(longDistanceError)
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
  return {
    id: size.id,
    title: size.title,
    code: size.code
  }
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

function checkoutWidgetHtml() {
  const config = useRuntimeConfig()
  const stripePublishableKey = String(config.public?.stripePublishableKey || '')

  return `
<div class="checkout-shell">
  <div class="checkout-card">
    <h2 id="title">Please add your payment details</h2>
    <p id="summary" class="summary">This is a secure encrypted payment</p>
    <div id="status" class="status">Checking saved payment methods...</div>
    <div id="saved-method" class="section hidden">
      <p id="saved-method-text"></p>
      <button id="pay-saved" type="button">Pay with saved card</button>
      <button id="use-new" type="button" class="secondary">Use a new card</button>
    </div>
    <form id="card-form" class="section hidden">
      <label>
        Name on card
        <input id="name-on-card" required placeholder="Name on card" />
      </label>
      <label>
        Email
        <input id="email" type="email" required placeholder="Email" />
      </label>
      <label>
        Card
        <div id="card-element"></div>
      </label>
      <small>Don’t worry, you won't be charged until the move is complete. You can cancel or edit the order at any time.</small>
      <button id="submit-card" type="submit">Submit</button>
    </form>
    <div id="result" class="result hidden"></div>
  </div>
</div>
<style>
  __OUTFIT_FONT_FACE__
  html, body { font-family: 'Outfit', ui-sans-serif, system-ui, sans-serif; }
  .checkout-shell, .checkout-shell * { font-family: 'Outfit', ui-sans-serif, system-ui, sans-serif !important; }
  .checkout-shell { padding: 18px; color: #172033; }
  .checkout-card { border: 1px solid #d9e1ec; border-radius: 18px; padding: 22px; background: linear-gradient(180deg, #ffffff, #f7faf8); box-shadow: 0 18px 50px rgba(23, 32, 51, 0.08); }
  h2 { margin: 0 0 10px; font-size: 24px; }
  .summary, .status, .result, small { color: #526071; line-height: 1.5; }
  .section { margin-top: 16px; display: grid; gap: 12px; }
  .hidden { display: none; }
  label { display: grid; gap: 6px; font-size: 13px; font-weight: 700; color: #344054; }
  input, #card-element { box-sizing: border-box; width: 100%; padding: 14px 12px; border: 2px solid #edf2f7; border-radius: 12px; background: #f1f5f9; font-size: 16px; }
  input:focus, #card-element.StripeElement--focus { outline: none; background: #fff; border-color: #172033; }
  button { border: 0; border-radius: 999px; padding: 14px 20px; min-height: 48px; width: fit-content; justify-self: end; background: #172033; color: white; font-weight: 800; cursor: pointer; box-shadow: 0 10px 20px rgba(23, 32, 51, 0.12); }
  button.secondary { background: #e8eef5; color: #172033; box-shadow: none; }
  button:disabled { opacity: .6; cursor: not-allowed; }
  .result { padding: 12px; border-radius: 12px; background: #ecfdf3; color: #10633f; font-weight: 700; display: grid; gap: 4px; }
  .result.error { background: #fff1f2; color: #b42318; }
</style>
<script src="https://js.stripe.com/v3/"></script>
<script>
(() => {
  const stripePublishableKey = ${JSON.stringify(stripePublishableKey)};
  const state = {
    phone: '',
    amount: 0,
    date: '',
    name_oncard: '',
    email: '',
    order_payload: null,
    quote_id: '',
    draft_url: '',
    payment_tracking_id: '',
    savedMethod: null,
    stripe: null,
    card: null
  };

  const el = (id) => document.getElementById(id);
  const show = (id, visible = true) => el(id).classList.toggle('hidden', !visible);
  const setStatus = (text) => { el('status').textContent = text; };
  const renderSuccessResult = (orderResult) => {
    const result = el('result');
    const order = orderResult?.order || orderResult?.data || orderResult;
    const orderId = order?.uniqid || order?.order_id || order?.order_number || order?.number || order?.code || order?.id || '';

    result.classList.remove('error');
    result.replaceChildren();

    const lines = [
      'Well done!',
      'Your order is placed successfully.',
      orderId ? 'Order ' + orderId : 'Order',
      'Next, you will be assigned a mover.',
      'Rest easy, we’ll keep you updated every step of the way.'
    ];

    for (const line of lines) {
      const div = document.createElement('div');
      div.textContent = line;
      result.appendChild(div);
    }

    const link = document.createElement('a');
    link.href = 'https://tingsapp.com/customer/moves';
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.referrerPolicy = 'no-referrer';
    link.textContent = 'My order';
    result.appendChild(link);
    show('result', true);
  };
  const setResult = (text, isError = false) => {
    const result = el('result');
    if (!text) {
      result.classList.add('hidden');
      result.classList.remove('error');
      result.textContent = '';
      result.replaceChildren();
      return;
    }
    result.textContent = text;
    result.classList.toggle('error', isError);
    show('result', true);
  };
  const uniqueId = () => 'chatgpt_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2);
  const hasPhone = () => typeof state.phone === 'string' && state.phone.replace(/\\D/g, '').length >= 10;
  let checkoutStarted = false;

  async function callTool(name, args) {
    if (window.openai?.callTool) {
      const result = await window.openai.callTool(name, args);
      return result?.structuredContent || result;
    }
    throw new Error('Tool bridge is not available yet.');
  }

  function readToolOutput() {
    const output = window.openai?.toolOutput || {};
    const structured = output?.structuredContent || output;
    Object.assign(state, output, structured);
    state.phone = state.phone || structured?.phone || '';
    state.payment_tracking_id ||= uniqueId();
    el('title').textContent = 'Please add your payment details';
    el('summary').textContent = 'This is a secure encrypted payment';
    el('name-on-card').value = state.name_oncard || '';
    el('email').value = state.email || '';
  }

  function checkoutFallbackMessage() {
    return state.draft_url ? '\\n\\nPrefer to finish on Tingsapp? Continue here: ' + state.draft_url : '';
  }

  function startCheckoutWhenReady() {
    readToolOutput();

    if (checkoutStarted) return;

    if (!hasPhone()) {
      setStatus('Loading verified customer details...');
      return;
    }

    checkoutStarted = true;
    showNewCard().catch((error) => {
      setResult(error.message || 'Could not load checkout.', true);
    });
  }

  async function mountStripe() {
    if (state.card) return;
    if (!stripePublishableKey) {
      throw new Error('Stripe publishable key is not configured.');
    }
    state.stripe = Stripe(stripePublishableKey);
    const elements = state.stripe.elements();
    state.card = elements.create('card', {
      hidePostalCode: true,
      style: {
        base: {
          color: '#32325d',
          fontFamily: 'Outfit, ui-sans-serif, system-ui, sans-serif',
          fontSmoothing: 'antialiased',
          fontSize: '16px',
          '::placeholder': { color: '#98a2b3' }
        },
        invalid: { color: '#b42318', iconColor: '#b42318' }
      }
    });
    state.card.mount('#card-element');
  }

  async function showNewCard() {
    show('saved-method', false);
    show('card-form', true);
    setStatus('Please add your payment details.');
    await mountStripe();
  }

  async function createPayment(paymentMethodId, nameOnCard) {
    setStatus('Processing payment...');
    const payment = await callTool('create_customer_payment', {
      phone: state.phone,
      name_oncard: nameOnCard || state.name_oncard || 'there',
      payment_method: paymentMethodId,
      amount: Number(state.amount || 0),
      date: state.date,
      payment_tracking_id: state.payment_tracking_id
    });
    if (payment?.error) throw new Error(payment.error);
    if (payment?.status === 'succeeded' || payment?.payment?.status === 'succeeded') {
      const order = await createOrder(payment);
      setStatus('Payment succeeded.');
      renderSuccessResult(order);
      await sendOrderSuccessMessage(order);
      return;
    }
    throw new Error('Failed to process payment.');
  }

  async function createOrder(payment) {
    setStatus('Placing your order...');
    const paymentData = payment?.payment || payment;
    const orderPayload = state.order_payload
      ? {
          ...state.order_payload,
          contacts: {
            name_oncard: state.name_oncard || 'there',
            email: state.email || ''
          },
          intent_id: paymentData?.id || null
        }
      : {
          contacts: {
            name_oncard: state.name_oncard || 'there',
            email: state.email || ''
          },
          intent_id: paymentData?.id || null
        };
    const order = await callTool('create_customer_order', {
      phone: state.phone,
      quote_id: state.quote_id || '',
      order: orderPayload
    });

    if (order?.error) throw new Error(order.error);
    return order;
  }

  async function sendOrderSuccessMessage(orderResult) {
    if (!window.openai?.sendFollowUpMessage) return;

    if (orderResult?.confirmation_message) {
      await window.openai.sendFollowUpMessage({
        prompt: 'Show the customer this exact confirmation message, preserving the line breaks:\\n\\n' + orderResult.confirmation_message,
        scrollToBottom: true
      });
      return;
    }

    const order = orderResult?.order || orderResult?.data || orderResult;
    const id = order?.uniqid || order?.order_id || order?.order_number || order?.number || order?.code || order?.id || '';
    await window.openai.sendFollowUpMessage({
      prompt: 'Show the customer this exact confirmation message, preserving the line breaks:\\n\\nWell done!\\nYour order is placed successfully.\\n' + (id ? 'Order ' + id : 'Order') + '\\nNext, you will be assigned a mover.\\nRest easy, we’ll keep you updated every step of the way.\\nMy order: https://tingsapp.com/customer/moves',
      scrollToBottom: true
    });
  }

  el('use-new').onclick = () => showNewCard();
  el('pay-saved').onclick = async () => {
    try {
      el('pay-saved').disabled = true;
      await createPayment(state.savedMethod.stripe_method_id, state.name_oncard);
    } catch (error) {
      setResult((error.message || 'Payment failed.') + checkoutFallbackMessage(), true);
      el('pay-saved').disabled = false;
    }
  };

  el('card-form').onsubmit = async (event) => {
    event.preventDefault();
    const submit = el('submit-card');
    submit.disabled = true;
    try {
      state.name_oncard = el('name-on-card').value.trim();
      state.email = el('email').value.trim();
      if (!hasPhone()) throw new Error('Verified phone number is missing. Please reopen checkout after phone verification.');
      if (!state.name_oncard || !state.email) throw new Error('Please provide name on card and email.');
      setStatus('Creating secure card setup...');
      const setup = await callTool('create_payment_setup', {
        phone: state.phone,
        name_oncard: state.name_oncard,
        email: state.email
      });
      if (setup?.error) throw new Error(setup.error);
      if (!setup?.client_secret) throw new Error('Failed to create card setup.');
      setStatus('Verifying card with Stripe...');
      const result = await state.stripe.confirmCardSetup(setup.client_secret, {
        payment_method: {
          card: state.card,
          billing_details: { name: state.name_oncard, email: state.email }
        }
      });
      if (result.error) throw new Error(result.error.message);
      const paymentMethodId = result.setupIntent.payment_method;
      setStatus('Saving payment method...');
      const attached = await callTool('attach_customer_payment_method', {
        phone: state.phone,
        email: state.email,
        name_oncard: state.name_oncard,
        payment_method: paymentMethodId,
        stripe_customer_id: setup.customer_id
      });
      if (attached?.error) {
        const message = String(attached.error || '').toLowerCase();
        if (message.includes('already added') || message.includes('internal server error')) {
          await createPayment(paymentMethodId, state.name_oncard);
          return;
        }
        throw new Error(attached.error);
      }
      const method = attached?.payment_method || attached?.method || attached?.data || attached;
      await createPayment(method?.stripe_method_id || paymentMethodId, state.name_oncard);
    } catch (error) {
      setResult((error.message || 'Payment failed.') + checkoutFallbackMessage(), true);
      setStatus('Payment could not be completed.');
      submit.disabled = false;
    }
  };

  window.addEventListener('openai:set_globals', () => {
    startCheckoutWhenReady();
  }, { passive: true });

  startCheckoutWhenReady();
})();
</script>
`.trim().replace('__OUTFIT_FONT_FACE__', outfitFontFaceCss())
}

function phoneVerificationWidgetHtml() {
  return `
<div class="widget-shell">
  <div class="widget-card">
    <h2 id="title">What is your phone number?</h2>
    <p id="summary" class="summary hidden"></p>

    <section id="verify-section" class="section">
      <label>
        Canadian phone number
        <input id="phone" inputmode="tel" autocomplete="tel" placeholder="+1 604 358 6234" />
      </label>
      <button id="send-code" type="button">Submit</button>
    </section>

    <section id="code-section" class="section hidden">
      <label>
        4-digit code
        <input id="code" inputmode="numeric" maxlength="4" placeholder="1234" />
      </label>
      <button id="verify-code" type="button">Verify</button>
    </section>

    <section id="checkout-section" class="section hidden">
      <div id="checkout-status" class="status">Checking saved payment methods...</div>
      <div id="saved-method" class="section hidden">
        <p id="saved-method-text"></p>
        <button id="pay-saved" type="button">Pay with saved card</button>
        <button id="use-new" type="button" class="secondary">Use a new card</button>
      </div>
      <form id="card-form" class="section hidden">
        <label>
          Name on card
          <input id="name-on-card" required placeholder="Name on card" />
        </label>
        <label>
          Email
          <input id="email" type="email" required placeholder="Email" />
        </label>
        <label>
          Card
          <div id="card-element"></div>
        </label>
        <small>Don’t worry, you won’t be charged until the move is complete. You can cancel or edit the order at any time.</small>
        <button id="submit-card" type="submit">Submit</button>
      </form>
    </section>

    <div id="status" class="status hidden"></div>
    <div id="result" class="result hidden"></div>
  </div>
</div>
<style>
  __OUTFIT_FONT_FACE__
  html, body { font-family: 'Outfit', ui-sans-serif, system-ui, sans-serif; background: #f4f7fb; }
  .widget-shell, .widget-shell * { font-family: 'Outfit', ui-sans-serif, system-ui, sans-serif !important; }
  .widget-shell { padding: 18px; color: #172033; }
  .widget-card { border: 1px solid #d9e1ec; border-radius: 18px; padding: 22px; background: linear-gradient(180deg, #ffffff, #f7faf8); box-shadow: 0 18px 50px rgba(23, 32, 51, 0.08); }
  h2 { margin: 0 0 10px; font-size: 24px; }
  .summary, .status, .result, small { color: #526071; line-height: 1.5; }
  .section { margin-top: 16px; display: grid; gap: 12px; }
  .hidden { display: none; }
  label { display: grid; gap: 6px; font-size: 13px; font-weight: 700; color: #344054; }
  input, #card-element { box-sizing: border-box; width: 100%; padding: 14px 12px; border: 2px solid #edf2f7; border-radius: 12px; background: #f1f5f9; font-size: 16px; }
  input:focus, #card-element.StripeElement--focus { outline: none; background: #fff; border-color: #172033; }
  button { border: 0; border-radius: 999px; padding: 14px 20px; min-height: 48px; width: fit-content; justify-self: end; background: #172033; color: white; font-weight: 800; cursor: pointer; box-shadow: 0 10px 20px rgba(23, 32, 51, 0.12); }
  button.secondary { background: #e8eef5; color: #172033; box-shadow: none; }
  button:disabled { opacity: .6; cursor: not-allowed; }
  .status { margin-top: 16px; font-size: 14px; }
  .result { margin-top: 10px; padding: 12px; border-radius: 12px; background: #ecfdf3; color: #10633f; font-weight: 700; display: grid; gap: 4px; }
  .result.error { background: #fff1f2; color: #b42318; }
</style>
<script src="https://js.stripe.com/v3/"></script>
<script>
(() => {
  const stripePublishableKey = ${JSON.stringify(String(useRuntimeConfig().public?.stripePublishableKey || ''))};
  const state = {
    phone: '',
    code: '',
    step: 'phone',
    amount: 0,
    date: '',
    quote_id: '',
    draft_url: '',
    order_summary: '',
    verification_token: '',
    name_oncard: '',
    email: '',
    order_payload: null,
    payment_tracking_id: '',
    savedMethod: null,
    stripe: null,
    card: null
  };
  const el = (id) => document.getElementById(id);
  const show = (id, visible = true) => el(id).classList.toggle('hidden', !visible);
  const setStatus = (text) => {
    const status = el('status');
    status.textContent = text;
    status.classList.toggle('hidden', !text);
  };
  const setCheckoutStatus = (text) => { el('checkout-status').textContent = text; };
  const setResult = (text, isError = false) => {
    const result = el('result');
    result.textContent = text;
    result.classList.toggle('error', isError);
    show('result', true);
  };
  const setTitle = (text) => { el('title').textContent = text; };
  const setSummary = (text) => {
    const summary = el('summary');
    summary.textContent = text || '';
    summary.classList.toggle('hidden', !text);
  };
  const syncHeading = () => {
    if (state.step === 'code') {
      setTitle('Enter the verification code');
      setSummary('We texted a code to ' + formatPhoneDisplay(state.phone));
      return;
    }

    if (state.step === 'payment') {
      setTitle('Please add your payment details');
      setSummary('');
      return;
    }

    setTitle('What is your phone number?');
    setSummary('');
  };
  const formatPhoneDisplay = (phone) => {
    const digits = String(phone || '').replace(/\D/g, '');
    const local = digits.length === 11 && digits.startsWith('1') ? digits.slice(1) : digits.slice(-10);
    if (local.length !== 10) return String(phone || '').trim();
    return '(' + local.slice(0, 3) + ') ' + local.slice(3, 6) + '-' + local.slice(6);
  };
  const renderSuccessResult = (orderResult) => {
    const result = el('result');
    const order = orderResult?.order || orderResult?.data || orderResult;
    const orderId = order?.uniqid || order?.order_id || order?.order_number || order?.number || order?.code || order?.id || '';

    result.classList.remove('error');
    result.replaceChildren();

    const lines = [
      'Well done!',
      'Your order is placed successfully.',
      orderId ? 'Order ' + orderId : 'Order',
      'Next, you will be assigned a mover.',
      'Rest easy, we’ll keep you updated every step of the way.'
    ];

    for (const line of lines) {
      const div = document.createElement('div');
      div.textContent = line;
      result.appendChild(div);
    }

    const link = document.createElement('a');
    link.href = 'https://tingsapp.com/customer/moves';
    link.target = '_blank';
    link.rel = 'noopener';
    link.textContent = 'My order';
    result.appendChild(link);
    show('result', true);
  };
  const uniqueId = () => 'chatgpt_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2);
  const hasPhone = () => typeof state.phone === 'string' && state.phone.replace(/\\D/g, '').length >= 10;
  let checkoutStarted = false;

  async function callTool(name, args) {
    if (!window.openai?.callTool) throw new Error('Tool bridge is not available yet.');
    const result = await window.openai.callTool(name, args);
    return result?.structuredContent || result;
  }

  function normalizePhone(phone) {
    const digits = String(phone || '').replace(/\\D/g, '');
    if (digits.length === 10) return '+1' + digits;
    if (digits.length === 11 && digits.startsWith('1')) return '+' + digits;
    if (String(phone || '').trim().startsWith('+') && digits.length >= 10) return '+' + digits;
    throw new Error('Please provide a valid Canadian phone number.');
  }

  function parseAuthToken(value) {
    if (value && typeof value === 'object') {
      const payload = value?.data ?? value;
      const token = payload?.verification_token || payload?.token || payload?.access_token || payload?.plainTextToken || payload?.plain_text_token;
      return typeof token === 'string' ? token.trim() : '';
    }

    const trimmed = String(value || '').trim();
    if (!trimmed) return '';
    try {
      const parsed = JSON.parse(trimmed);
      if (typeof parsed === 'string') return parsed.trim();
      const payload = parsed?.data ?? parsed;
      const token = payload?.verification_token || payload?.token || payload?.access_token || payload?.plainTextToken || payload?.plain_text_token;
      return typeof token === 'string' ? token.trim() : '';
    } catch {
      return trimmed;
    }
  }

  function readToolOutput() {
    const output = window.openai?.toolOutput || {};
    const structured = output?.structuredContent || output;
    Object.assign(state, output, structured);
    state.phone = state.phone || structured?.phone || '';
    syncHeading();
  }

  function clearStepFeedback() {
    const status = el('status');
    const result = el('result');
    status.textContent = '';
    status.classList.add('hidden');
    result.textContent = '';
    result.replaceChildren();
    result.classList.remove('error');
    result.classList.add('hidden');
  }

  function mountStripe() {
    if (state.stripe || !stripePublishableKey) return;
    state.stripe = Stripe(stripePublishableKey);
    const elements = state.stripe.elements();
    state.card = elements.create('card', {
      hidePostalCode: true,
      style: {
        base: {
          color: '#32325d',
          fontFamily: 'Outfit, ui-sans-serif, system-ui, sans-serif',
          fontSmoothing: 'antialiased',
          fontSize: '16px',
          '::placeholder': { color: '#98a2b3' }
        },
        invalid: { color: '#b42318', iconColor: '#b42318' }
      }
    });
    state.card.mount('#card-element');
  }

  async function sendCode() {
    const phone = normalizePhone(el('phone').value);
    state.phone = phone;
    el('send-code').disabled = true;
    setStatus('Sending verification code...');
    try {
      const result = await callTool('send_phone_verification_code', { phone });
      if (result?.error) throw new Error(result.error);
      state.step = 'code';
      show('code-section', true);
      syncHeading();
      setStatus('');
      setResult('Code sent to ' + phone);
      el('code').focus();
    } catch (error) {
      setStatus('Could not send the code.');
      setResult(error.message || 'Could not send the verification code.', true);
      el('send-code').disabled = false;
    }
  }

  async function showNewCard() {
    show('saved-method', false);
    show('card-form', true);
    state.step = 'payment';
    syncHeading();
    clearStepFeedback();
    setCheckoutStatus('Payment details');
    mountStripe();
  }

  async function createPayment(paymentMethodId, nameOnCard) {
    setCheckoutStatus('Processing payment...');
    const payment = await callTool('create_customer_payment', {
      phone: state.phone,
      name_oncard: nameOnCard || state.name_oncard || 'there',
      payment_method: paymentMethodId,
      amount: Number(state.amount || 0),
      date: state.date,
      payment_tracking_id: state.payment_tracking_id || uniqueId()
    });
    if (payment?.error) throw new Error(payment.error);
    if (payment?.status === 'succeeded' || payment?.payment?.status === 'succeeded') {
        const order = await createOrder(payment);
        setCheckoutStatus('Payment succeeded.');
        show('title', false);
        show('summary', false);
        show('status', false);
        show('checkout-section', false);
        show('saved-method', false);
        show('card-form', false);
        renderSuccessResult(order);
        if (window.openai?.sendFollowUpMessage) {
          const orderData = order?.order || order?.data || order;
          const orderId = orderData?.uniqid || orderData?.order_id || orderData?.order_number || orderData?.number || orderData?.code || orderData?.id || '';
          await window.openai.sendFollowUpMessage({
            prompt: 'Show the customer this exact confirmation message, preserving the line breaks:\\n\\nWell done!\\nYour order is placed successfully.\\n' + (orderId ? 'Order ' + orderId : 'Order') + '\\nNext, you will be assigned a mover.\\nRest easy, we’ll keep you updated every step of the way.\\nMy order: https://tingsapp.com/customer/moves',
            scrollToBottom: true
          });
        }
      return order;
    }
    throw new Error('Failed to process payment.');
  }

  async function createOrder(payment) {
    setCheckoutStatus('Placing your order...');
    const paymentData = payment?.payment || payment;
    const orderPayload = state.order_payload
      ? {
          ...state.order_payload,
          contacts: {
            name_oncard: state.name_oncard || 'there',
            email: state.email || ''
          },
          intent_id: paymentData?.id || null
        }
      : {
          contacts: {
            name_oncard: state.name_oncard || 'there',
            email: state.email || ''
          },
          intent_id: paymentData?.id || null
        };
    const order = await callTool('create_customer_order', {
      phone: state.phone,
      quote_id: state.quote_id || '',
      order: orderPayload
    });
    if (order?.error) throw new Error(order.error);
    return order;
  }

  async function verifyCode() {
    const phone = state.phone || normalizePhone(el('phone').value);
    const code = String(el('code').value || '').replace(/\\D/g, '').slice(0, 4);
    el('verify-code').disabled = true;
    setStatus('Verifying code...');
    try {
      if (code.length !== 4) throw new Error('Phone verification failed. Please check the code and try again.');
      const tokenText = await callTool('verify_phone_code', { phone, code });
      if (tokenText?.error) throw new Error(tokenText.error);
      const authToken = parseAuthToken(tokenText);
      if (!authToken) throw new Error('Phone verification failed.');
      state.verification_token = authToken;
      state.step = 'payment';
      setStatus('Phone verified. Continuing to payment...');
      setResult('Phone verified successfully.');
      show('verify-section', false);
      show('code-section', false);
      show('checkout-section', true);
      syncHeading();
      checkoutStarted = true;
      await showNewCard();
    } catch (error) {
      setStatus('Verification failed.');
      setResult(error.message || 'Phone verification failed. Please check the code and try again.', true);
      el('verify-code').disabled = false;
    }
  }

  el('send-code').onclick = () => {
    sendCode().catch((error) => {
      setStatus('Could not send the code.');
      setResult(error.message || 'Could not send the verification code.', true);
      el('send-code').disabled = false;
    });
  };

  el('verify-code').onclick = () => {
    verifyCode().catch((error) => {
      setStatus('Verification failed.');
      setResult(error.message || 'Phone verification failed. Please check the code and try again.', true);
      el('verify-code').disabled = false;
    });
  };

  el('use-new').onclick = () => {
    showNewCard().catch((error) => {
      setCheckoutStatus('Could not load payment form.');
      setResult(error.message || 'Could not load payment form.', true);
    });
  };

  el('pay-saved').onclick = async () => {
    try {
      el('pay-saved').disabled = true;
      await createPayment(state.savedMethod.stripe_method_id, state.name_oncard);
    } catch (error) {
      setResult(error.message || 'Payment failed.', true);
      el('pay-saved').disabled = false;
    }
  };

  el('card-form').onsubmit = async (event) => {
    event.preventDefault();
    const submit = el('submit-card');
    submit.disabled = true;
    try {
      state.name_oncard = el('name-on-card').value.trim();
      state.email = el('email').value.trim();
      if (!hasPhone()) throw new Error('Verified phone number is missing. Please verify your phone again.');
      if (!state.name_oncard || !state.email) throw new Error('Please provide name on card and email.');
      setCheckoutStatus('Creating secure card setup...');
      const setup = await callTool('create_payment_setup', {
        phone: state.phone,
        name_oncard: state.name_oncard,
        email: state.email
      });
      if (setup?.error) throw new Error(setup.error);
      if (!setup?.client_secret) throw new Error('Failed to create card setup.');
      setCheckoutStatus('Verifying card with Stripe...');
      const result = await state.stripe.confirmCardSetup(setup.client_secret, {
        payment_method: {
          card: state.card,
          billing_details: { name: state.name_oncard, email: state.email }
        }
      });
      if (result.error) throw new Error(result.error.message);
      const paymentMethodId = result.setupIntent.payment_method;
      setCheckoutStatus('Saving payment method...');
      const attached = await callTool('attach_customer_payment_method', {
        phone: state.phone,
        email: state.email,
        name_oncard: state.name_oncard,
        payment_method: paymentMethodId,
        stripe_customer_id: setup.customer_id
      });
      if (attached?.error) {
        const message = String(attached.error || '').toLowerCase();
        if (message.includes('already added') || message.includes('internal server error')) {
          await createPayment(paymentMethodId, state.name_oncard);
          return;
        }
        throw new Error(attached.error);
      }
      const method = attached?.payment_method || attached?.method || attached?.data || attached;
      await createPayment(method?.stripe_method_id || paymentMethodId, state.name_oncard);
    } catch (error) {
      setResult(error.message || 'Payment failed.', true);
      setCheckoutStatus('Payment could not be completed.');
      await showNewCard().catch(() => {});
      submit.disabled = false;
    }
  };

  window.addEventListener('openai:set_globals', () => {
    readToolOutput();
  }, { passive: true });

  readToolOutput();
})();
</script>
`.trim().replace('__OUTFIT_FONT_FACE__', outfitFontFaceCss())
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

export function createTingsappMcpServer() {
  const server = new McpServer({
    name: 'tingsapp-mcp-server',
    version: '0.2.0'
  })

  server.registerResource(
    'tingsapp-moving-widget',
    movingTemplateUri,
    {
      title: 'Tingsapp Moving Widget',
      description: 'Standalone landing widget for local moving and delivery questions in Canada.',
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
            'openai/widgetDescription': 'Standalone Tingsapp moving widget for local moves in Canada. It is shown when a user asks about movers, moving prices, or booking a local move.'
          }
        }
      ]
    })
  )

  server.registerResource(
    'tingsapp-checkout-widget',
    checkoutTemplateUri,
    {
      title: 'Tingsapp Checkout',
      description: 'Secure checkout widget for completing a Tingsapp moving payment.',
      mimeType: 'text/html;profile=mcp-app'
    },
    async () => ({
      contents: [
        {
          uri: checkoutTemplateUri,
          mimeType: 'text/html;profile=mcp-app',
          text: checkoutWidgetHtml(),
          _meta: {
            ui: {
              prefersBorder: true,
              csp: {
                connectDomains: ['https://api.tingsapp.com', 'https://api.stripe.com'],
                resourceDomains: ['https://js.stripe.com', 'https://m.stripe.network'],
                frameDomains: ['https://js.stripe.com', 'https://hooks.stripe.com']
              }
            },
            'openai/widgetDescription': 'Secure Tingsapp checkout. Card details are entered into Stripe Elements and are not visible to ChatGPT.'
          }
        }
      ]
    })
  )

  server.registerResource(
    'tingsapp-phone-verification-widget',
    phoneVerificationTemplateUri,
    {
      title: 'Tingsapp Phone Verification',
      description: 'Secure phone verification widget for the Tingsapp booking flow.',
      mimeType: 'text/html;profile=mcp-app'
    },
    async () => ({
      contents: [
        {
          uri: phoneVerificationTemplateUri,
          mimeType: 'text/html;profile=mcp-app',
          text: phoneVerificationWidgetHtml(),
          _meta: {
            ui: {
              prefersBorder: true,
              csp: {
                connectDomains: [],
                resourceDomains: ['https://js.stripe.com', 'https://m.stripe.network'],
                frameDomains: ['https://js.stripe.com', 'https://hooks.stripe.com']
              }
            },
            'openai/widgetDescription': 'Secure Tingsapp phone verification. The customer enters their phone number and SMS code directly in the widget; ChatGPT does not ask for the phone number in chat.'
          }
        }
      ]
    })
  )

  server.registerTool(
    'show_moving_widget',
    {
      title: 'Show Moving Widget',
      description: 'Render the standalone Tingsapp moving widget when the user asks broad moving-intent questions such as moving app in Canada, movers in Vancouver, or moving price from Vancouver to Burnaby.',
      annotations: {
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
    'open_phone_verification',
    {
      title: 'Open Phone Verification',
      description: 'Open the phone verification widget after the customer agrees to continue from the fixed price. The widget collects the Canadian phone number and 4-digit code without making ChatGPT ask for the phone number in chat.',
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: false
      },
      inputSchema: {
        amount: z.number().positive(),
        date: z.string(),
        quote_id: z.string().optional().default(''),
        draft_url: z.string().optional().default(''),
        order_summary: z.string().optional().default('')
      },
      _meta: {
        ui: { resourceUri: phoneVerificationTemplateUri },
        'openai/outputTemplate': phoneVerificationTemplateUri,
        'openai/toolInvocation/invoking': 'Opening phone verification...',
        'openai/toolInvocation/invoked': 'Phone verification opened.'
      }
    },
    async (input) => {
      const pricedQuote = getPricedQuote(input.quote_id) || latestPricedOrderPayload

      return {
        structuredContent: {
          amount: input.amount,
          date: input.date,
          quote_id: input.quote_id || pricedQuote?.quote_id || '',
          draft_url: input.draft_url || '',
          order_summary: input.order_summary || '',
          order_payload: pricedQuote
        },
        content: [
          {
            type: 'text' as const,
            text: 'Opening secure phone verification.'
          }
        ]
      }
    }
  )

  server.registerTool(
    'send_phone_verification_code',
    {
      title: 'Send Phone Verification Code',
      description: 'Send a verification code to a Canadian customer phone number as the first step of the booking flow.',
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: true
      },
      inputSchema: {
        phone: z.string().min(10)
      }
    },
    async ({ phone }) => {
      try {
        const normalizedPhone = await sendPhoneVerificationCode(phone)
        return {
          structuredContent: {
            phone: normalizedPhone
          },
          content: [
            {
              type: 'text' as const,
              text: `Verification code sent to ${normalizedPhone}.`
            }
          ]
        }
      } catch (error) {
        return {
          structuredContent: {
            error: error instanceof Error ? error.message : 'Could not send the verification code.'
          },
          content: []
        }
      }
    }
  )

  server.registerTool(
    'verify_phone_code',
    {
      title: 'Verify Phone Code',
      description: 'Verify the 4-digit SMS code for the customer phone number and store the returned Laravel token for checkout.',
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: false
      },
      inputSchema: {
        phone: z.string().min(10),
        code: z.string().regex(/^\d{4}$/)
      }
    },
    async ({ phone, code }) => {
      try {
        const { normalizedPhone, authToken } = await verifyPhoneCode(phone, code)
        return {
          structuredContent: {
            phone: normalizedPhone,
            verification_token: authToken
          },
          content: [
            {
              type: 'text' as const,
              text: 'Phone verified successfully.'
            }
          ]
        }
      } catch (error) {
        return {
          structuredContent: {
            error: error instanceof Error ? error.message : 'Phone verification failed. Please check the code and try again.'
          },
          content: []
        }
      }
    }
  )

  server.registerTool(
    'start_moving_quote',
    {
      title: 'Start Moving Quote',
      description: 'Use this before replying to any customer who wants to book a move, schedule movers, arrange a move, place a moving order, or get a Tingsapp moving quote. It returns the required workflow, prevents asking all missing details at once, and must be followed all the way through fixed-price calculation without adding fallback commentary.',
      annotations: {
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
      description: 'Fetch live Tingsapp moving size choices only after pickup/drop-off are collected and calculate_moving_route succeeds. Display every returned size title in API order and ask the customer to choose one.',
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: false
      },
      inputSchema: {}
    },
    async () => {
      try {
        const sizes = await apiFetch<any[]>('/api/sizes')

        if (!sizes?.length) {
          throw new Error('There is a live Tingsapp API issue.')
        }

        return responseText({
          sizes: toSizeChoices(sizes),
          instruction: 'Show these size titles to the customer in this order and ask them to choose one. Do not ask for date, time, floors, or stops yet.'
        })
      } catch {
        return responseText('There is a live Tingsapp API issue.')
      }
    }
  )

  server.registerTool(
    'select_size',
    {
      title: 'Select Size',
      description: 'Select a live Tingsapp size by ID and return the exact price-ready size object plus default items using pivot quantities. After this tool, display each returned item as "name x qty" and ask whether the customer wants to add or remove any items.',
      annotations: {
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
      description: 'Fetch live Tingsapp floor options only after items are confirmed. Display only returned floor names and ask separately for pickup floor and drop-off floor.',
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: false
      },
      inputSchema: {}
    },
    async () => {
      try {
        const floors = await apiFetch<unknown[]>('/api/floors')

        if (!floors?.length) {
          throw new Error('There is a live Tingsapp API issue.')
        }

        return {
          structuredContent: {
            floors,
            instruction: 'Show all floor names in order and ask separately for pickup floor and drop-off floor. Do not ask for date, time, or pricing yet.'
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
      description: 'Select pickup and destination floor objects by live Tingsapp floor IDs and return the price-ready floors object. After this, ask for mandatory moving date and time, then ask the mandatory optional-stops question.',
      annotations: {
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
        const floors = await apiFetch<any[]>('/api/floors')
        const pickup = floors.find((floor) => floor.id === pickupFloorId)
        const destination = floors.find((floor) => floor.id === destinationFloorId)

        if (!pickup || !destination) {
          throw new Error('Selected floor was not found in live Tingsapp data.')
        }

        return {
          structuredContent: {
            floors: {
              pickup,
              destination
            }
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
      description: 'Calculate live route distance, duration, and ordered points for pricing only. Use this internally and do not show distance, duration, coordinates, or route JSON to the customer.',
      annotations: {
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
        assertSameProvince([pickup, dropoff, ...stops])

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

        return responseText(route)
      } catch (error) {
        return responseText(error instanceof Error ? error.message : 'There is a live Tingsapp API issue.')
      }
    }
  )

  server.registerTool(
    'search_items',
    {
      title: 'Search Items',
      description: 'Search live Tingsapp item catalog by name or code.',
      annotations: {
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
      description: 'Get the fixed Tingsapp moving price from the live API. Call only after pickup/drop-off, route, size, confirmed items, floors, future moving date, time, and the extra-stops question are complete. Always call this tool at the end of the quote flow and show only the returned fixed-price text to the customer.',
      annotations: {
        // This call fetches and formats the price; the cached payload is only for the next checkout step.
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: false
      },
      inputSchema: {
        from: addressSchema,
        to: addressSchema,
        size: z.any(),
        items: z.array(itemSchema).min(1),
        floors: z.object({
          pickup: floorSchema,
          destination: floorSchema
        }),
        moving_date: movingDateSchema,
        distance: z.number().positive(),
        duration: z.number().positive(),
        stops: z.array(stopSchema).default([]),
        coupon: z.string().optional(),
        affiliate: z.string().optional(),
        give_a_hand: z.number().optional()
      }
    },
    async (input) => {
      try {
        const services = await apiFetch<unknown[]>('/api/services')
        const service = findServiceForSize(input.size, services as any[])

        if (!service) {
          throw new Error('There is a live Tingsapp API issue.')
        }

        assertSameProvince([input.from, input.to, ...input.stops.map((stop) => stop.address)])
        assertAllowedItems(input.items)

        const payload = {
          distance: input.distance,
          duration: input.duration,
          floors: input.floors,
          from: input.from,
          to: input.to,
          items: input.items,
          moving_date: input.moving_date,
          size: input.size,
          service,
          stops: input.stops,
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

        let draft: any = null
        let draftUrl: string | null = null

        try {
          draft = await apiFetch<any>('/api/order-draft', {
            method: 'POST',
            body: JSON.stringify({
              ...payload,
              mover: JSON.stringify(pricePayload)
            })
          })
          draftUrl = tingsappUrl(draft?.path)
        } catch {
          draftUrl = tingsappUrl()
        }

        const pricedQuote = normalizePricedOrderPayload({
          from: input.from,
          to: input.to,
          distance: input.distance,
          duration: input.duration,
          size: input.size,
          service,
          items: input.items,
          floors: input.floors,
          moving_date: input.moving_date,
          contacts: null,
          images: [],
          editable_id: null,
          old_job: null,
          old_mover: null,
          intent_id: null,
          instructions: '',
          coupon: input.coupon || null,
          affiliate: input.affiliate || null,
          draft_id: draft?.draft_id || null,
          stops: input.stops,
          mover_id: null,
          give_a_hand: input.give_a_hand ?? null
        }, pricePayload, draft, draftUrl)
        latestPricedOrderPayload = storePricedQuote(pricedQuote)

        return responseText([
          `Fixed moving price: $${priceAmount.toFixed(2)} CAD`,
          '',
          '☑ This is a fixed price',
          '☑ You will be charged after the move',
          '☑ Edit or cancel anytime',
          '',
          'Do you want to continue?',
          '',
          draftFallbackMessage(draftUrl)
        ].join('\n'))
      } catch (error) {
        return responseText(error instanceof Error ? error.message : 'There is a live Tingsapp API issue.')
      }
    }
  )

  server.registerTool(
    'open_checkout',
    {
      title: 'Open Checkout',
      description: 'Render the secure Tingsapp checkout UI after fixed price and phone verification are complete. This tool only opens the checkout component; payment is handled inside the secure checkout UI.',
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: false
      },
      inputSchema: {
        phone: z.string().min(10),
        amount: z.number().positive(),
        date: z.string(),
        quote_id: z.string().optional().default(''),
        verification_token: z.string().optional().default(''),
        name_oncard: z.string().optional().default(''),
        email: z.string().optional().default('')
      },
      _meta: {
        ui: { resourceUri: checkoutTemplateUri },
        'openai/outputTemplate': checkoutTemplateUri,
        'openai/toolInvocation/invoking': 'Opening checkout...',
        'openai/toolInvocation/invoked': 'Checkout opened.'
      }
    },
    async (input) => {
      try {
        const cachedQuote = getPricedQuote(input.quote_id) || latestPricedOrderPayload
        if (cachedQuote) {
          latestPricedOrderPayload = cachedQuote
        }
        const normalizedPhone = input.verification_token ? setVerifiedCustomerToken(input.phone, input.verification_token) : getVerifiedCustomerToken(input.phone).normalizedPhone
        if (cachedQuote) {
          storePricedQuoteForPhone(normalizedPhone, cachedQuote)
        }
        const config = useRuntimeConfig()
        const structuredContent = {
          phone: normalizedPhone,
          amount: input.amount,
          date: input.date,
          quote_id: input.quote_id || cachedQuote?.quote_id || '',
          verification_token: input.verification_token || '',
          name_oncard: input.name_oncard || '',
          email: input.email || '',
          order_payload: cachedQuote,
          draft_url: cachedQuote?.draft_url || 'https://tingsapp.com/order',
          stripePublishableKeyConfigured: Boolean(config.public?.stripePublishableKey)
        }

        return {
          structuredContent,
          content: [
            {
              type: 'text' as const,
              text: 'Opening secure Tingsapp checkout.'
            }
          ]
        }
      } catch (error) {
        return responseText(error instanceof Error ? error.message : 'Please verify the customer phone number before checkout.')
      }
    }
  )

  server.registerTool(
    'get_customer_payment_methods',
    {
      title: 'Get Customer Payment Methods',
      description: 'UI-only checkout tool. Fetch saved customer payment methods after phone verification.',
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: false
      },
      inputSchema: {
        phone: z.string().min(10)
      },
      _meta: {
        ui: { visibility: ['app'] },
        'openai/visibility': 'private'
      }
    },
    async ({ phone }) => {
      try {
        const { token } = getVerifiedCustomerToken(phone)
        const data = await apiFetchWithAuth<any>('/api/customer/payment-methods?platform=chatgpt', token)
        const payload = apiPayload(data)
        const paymentMethod = Array.isArray(payload) ? payload[0] : payload

        return {
          structuredContent: {
            payment_method: paymentMethod || null
          },
          content: []
        }
      } catch {
        return {
          structuredContent: {
            payment_method: null
          },
          content: []
        }
      }
    }
  )

  server.registerTool(
    'create_payment_setup',
    {
      title: 'Create Payment Setup',
      description: 'UI-only checkout tool. Create a Stripe setup intent for adding a new customer card after phone verification.',
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: false
      },
      inputSchema: {
        phone: z.string().min(10),
        name_oncard: z.string().min(1),
        email: z.string().email()
      },
      _meta: {
        ui: { visibility: ['app'] },
        'openai/visibility': 'private'
      }
    },
    async ({ phone, name_oncard, email }) => {
      try {
        const { token } = getVerifiedCustomerToken(phone)
        const data = await apiFetchWithAuth<any>('/api/customer/create-payment-setup', token, {
          method: 'POST',
          body: JSON.stringify({
            name_oncard,
            email
          })
        })
        const payload = apiPayload(data)
        const clientSecret = payload?.client_secret || payload?.clientSecret
        const customerId = payload?.customer_id || payload?.customerId

        if (!clientSecret) {
          throw new Error('Failed to create card setup. The Tingsapp API did not return a Stripe client secret.')
        }

        return {
          structuredContent: {
            client_secret: clientSecret,
            customer_id: customerId
          },
          content: []
        }
      } catch (error) {
        return {
          structuredContent: {
            error: error instanceof Error ? error.message : 'There is a live Tingsapp API issue.'
          },
          content: []
        }
      }
    }
  )

  server.registerTool(
    'attach_customer_payment_method',
    {
      title: 'Attach Customer Payment Method',
      description: 'UI-only checkout tool. Attach a Stripe payment method to the verified Tingsapp customer.',
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: false
      },
      inputSchema: {
        phone: z.string().min(10),
        email: z.string().email(),
        name_oncard: z.string().min(1),
        payment_method: z.string().min(1),
        stripe_customer_id: z.string().min(1),
        type: z.string().optional().default('card')
      },
      _meta: {
        ui: { visibility: ['app'] },
        'openai/visibility': 'private'
      }
    },
    async ({ phone, email, name_oncard, payment_method, stripe_customer_id, type }) => {
      try {
        const { token } = getVerifiedCustomerToken(phone)

        try {
          const data = await apiFetchWithAuth<any>('/api/customer/payment-methods', token, {
            method: 'POST',
            body: JSON.stringify({
              email,
              name_oncard,
              payment_method,
              type,
              stripe_customer_id
            })
          })
          const payload = apiPayload(data)

          return {
            structuredContent: {
              payment_method: payload
            },
            content: []
          }
        } catch (error) {
          const message = error instanceof Error ? error.message : ''
          if (/already added|internal server error/i.test(message)) {
            const methods = await apiFetchWithAuth<any>('/api/customer/payment-methods?platform=chatgpt', token)
            const payload = apiPayload(methods)
            const methodList = Array.isArray(payload) ? payload : (payload ? [payload] : [])
            const savedMethod =
              methodList.find((method: any) =>
                method?.stripe_method_id ||
                method?.payment_method_id ||
                method?.paymentMethodId ||
                method?.id
              ) || null
            const savedMethodId =
              savedMethod?.stripe_method_id ||
              savedMethod?.payment_method_id ||
              savedMethod?.paymentMethodId ||
              savedMethod?.id ||
              payment_method

            return {
              structuredContent: {
                payment_method: savedMethod ? { ...savedMethod, stripe_method_id: savedMethodId } : { stripe_method_id: savedMethodId },
                recovered_from_existing_method: true
              },
              content: []
            }
          }

          throw error
        }
      } catch (error) {
        return {
          structuredContent: {
            error: error instanceof Error ? error.message : 'There is a live Tingsapp API issue.'
          },
          content: []
        }
      }
    }
  )
  server.registerTool(
    'create_customer_payment',
    {
      title: 'Create Customer Payment',
      description: 'UI-only checkout tool. Charge a saved or newly attached customer payment method after phone verification.',
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: false
      },
      inputSchema: {
        phone: z.string().min(10),
        name_oncard: z.string().min(1),
        payment_method: z.string().min(1),
        amount: z.number().positive(),
        date: z.string(),
        payment_tracking_id: z.string().min(1),
        type: z.string().optional().default('card')
      },
      _meta: {
        ui: { visibility: ['app'] },
        'openai/visibility': 'private'
      }
    },
    async ({ phone, name_oncard, payment_method, amount, date, payment_tracking_id, type }) => {
      try {
        const { token } = getVerifiedCustomerToken(phone)
        const payment = await apiFetchWithAuth<any>('/api/customer/payments', token, {
          method: 'POST',
          body: JSON.stringify({
            name_oncard,
            payment_method,
            type,
            amount,
            date,
            payment_tracking_id
          })
        })
        const payload = apiPayload(payment)

        return {
          structuredContent: {
            status: payload?.status,
            payment: payload
          },
          content: []
        }
      } catch (error) {
        return {
          structuredContent: {
            error: error instanceof Error ? error.message : 'There is a live Tingsapp API issue.'
          },
          content: []
        }
      }
    }
  )

  server.registerTool(
    'create_customer_order',
    {
      title: 'Create Customer Order',
      description: 'UI-only checkout tool. Place the Tingsapp moving order after the customer payment succeeds.',
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: false
      },
      inputSchema: {
        phone: z.string().min(10),
        quote_id: z.string().optional().default(''),
        order: z.any().optional().default({})
      },
      _meta: {
        ui: { visibility: ['app'] },
        'openai/visibility': 'private'
      }
    },
    async ({ phone, quote_id, order }) => {
      try {
        const { token } = getVerifiedCustomerToken(phone)
        const cachedQuote = getPricedQuote(quote_id) || getPricedQuoteForPhone(phone) || latestPricedOrderPayload || readLatestPricedOrderPayload()
        const mergedQuote = {
          ...(cachedQuote || {}),
          ...(order && Object.keys(order).length ? order : {})
        }
        const hydratedQuote = mergeRequiredOrderPayload(mergedQuote, cachedQuote)
        latestPricedOrderPayload = storePricedQuote(hydratedQuote)
        const missingFields = validateRequiredOrderPayload(hydratedQuote)

        if (missingFields.length) {
          throw new Error(`Payment succeeded, but the priced move details are missing: ${missingFields.join(', ')}`)
        }

        const data = await apiFetchWithAuth<any>('/api/customer/orders', token, {
          method: 'POST',
          body: JSON.stringify(hydratedQuote)
        })
        const createdOrder = apiPayload(data)
        const confirmation_message = orderSuccessMessage(createdOrder)

        return {
          structuredContent: {
            order: createdOrder,
            confirmation_message
          },
          content: [
            {
              type: 'text' as const,
              text: confirmation_message
            }
          ]
        }
      } catch (error) {
        return {
          structuredContent: {
            error: error instanceof Error ? error.message : 'There is a live Tingsapp API issue.'
          },
          content: []
        }
      }
    }
  )

  return server
}
