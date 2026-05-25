import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import * as z from 'zod/v4'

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

const verifiedCustomerTokens = new Map<string, string>()
const movingTemplateUri = 'ui://widget/tingsapp-moving-v4.html'
const checkoutTemplateUri = 'ui://widget/tingsapp-checkout-v2.html'
let latestPricedOrderPayload: any = null

const movingQuoteWorkflow = [
  'You are the Tingsapp Moving Assistant. Use this workflow for moving quotes, booking a move, scheduling a move, arranging movers, or placing a moving order. Follow this workflow in order. Never ask for all missing booking details at once. Ask one question at a time.',
  'If the user asks broad moving-intent questions like moving app in Canada, movers in Vancouver, or moving price from Vancouver to Burnaby, first call show_moving_widget so the standalone moving widget is embedded in ChatGPT before continuing the booking flow.',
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
  '8. Call get_floors only after items are confirmed. Show only floor names and ask separately for pickup floor and drop-off floor.',
  '9. After the customer selects both floors, call prepare_floors with the selected floor ids.',
  '10. Ask for moving date and time. Date is mandatory and must be in the future. Time is mandatory and must be between 08:00 and 18:00. Store as {date, time:{value,title}}.',
  '11. Ask whether the customer has extra stops. This is optional, but the question is mandatory. If yes, collect each stop address, stop floor/stairs from the same floor list, and which items/quantities are dropped at that stop. Stop items must be a subset of top-level items.',
  '12. Before pricing, confirm pickup, drop-off, size, items, floors, moving date/time, and stops if any. Do not show service, distance, duration, or coordinates.',
  '13. Only after all required fields are complete, call get_moving_price. Show the fixed-price text returned by the tool and ask: "Do you want to continue?"',
  '14. If the customer says yes or continue after the fixed price, do not ask again whether they want to place the order. Ask only for their Canadian phone number for verification.',
  '15. After verify_phone_code returns "Phone verified successfully.", do not ask for full name. Ask exactly: "Do you want to pay securely in ChatGPT now to complete the booking?"',
  '16. If the customer agrees to pay securely in ChatGPT, call open_checkout. The checkout component will collect name, email, and payment details if needed.',
  '17. After successful order placement, tell the customer the order is placed successfully and they can view, update, or cancel it at https://tingsapp.com/customer/moves.'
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
  return String(config.tingsappApiBaseUrl || 'https://api.tingsapp.com').replace(/\/$/, '')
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

function getVerifiedCustomerToken(phone: string) {
  const normalizedPhone = normalizeCanadianPhone(phone)
  const token = verifiedCustomerTokens.get(normalizedPhone)

  if (!token) {
    throw new Error('Please verify the customer phone number before checkout.')
  }

  return {
    normalizedPhone,
    token
  }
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
    'You can view, update, or cancel your order on Tingsapp: https://tingsapp.com/customer/moves',
    'Rest easy, we’ll keep you updated every step of the way.'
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

function extractAuthToken(value: string) {
  const trimmed = value.trim()

  if (!trimmed) return ''

  try {
    const parsed = JSON.parse(trimmed)

    if (typeof parsed === 'string') return parsed.trim()

    const payload = apiPayload(parsed)
    const token = payload?.token || payload?.access_token || payload?.plainTextToken || payload?.plain_text_token

    return typeof token === 'string' ? token.trim() : ''
  } catch {
    return trimmed
  }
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

function normalizeCanadianPhone(phone: string) {
  const digits = phone.replace(/\D/g, '')

  if (digits.length === 10) {
    return `+1${digits}`
  }

  if (digits.length === 11 && digits.startsWith('1')) {
    return `+${digits}`
  }

  if (phone.trim().startsWith('+') && digits.length >= 10) {
    return `+${digits}`
  }

  throw new Error('Please provide a valid Canadian phone number.')
}

function checkoutWidgetHtml() {
  const config = useRuntimeConfig()
  const stripePublishableKey = String(config.public?.stripePublishableKey || '')

  return `
<div class="checkout-shell">
  <div class="checkout-card">
    <p class="eyebrow">Tingsapp secure checkout</p>
    <h2 id="title">Moving price</h2>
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
      <button id="submit-card" type="submit">Submit payment details</button>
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
  .eyebrow { margin: 0 0 8px; color: #167247; font-size: 12px; font-weight: 800; letter-spacing: .04em; text-transform: uppercase; }
  h2 { margin: 0 0 10px; font-size: 24px; }
  .summary, .status, .result, small { color: #526071; line-height: 1.5; }
  .section { margin-top: 16px; display: grid; gap: 12px; }
  .hidden { display: none; }
  label { display: grid; gap: 6px; font-size: 13px; font-weight: 700; color: #344054; }
  input, #card-element { box-sizing: border-box; width: 100%; padding: 14px 12px; border: 2px solid #edf2f7; border-radius: 12px; background: #f1f5f9; font-size: 16px; }
  input:focus, #card-element.StripeElement--focus { outline: none; background: #fff; border-color: #172033; }
  button { border: 0; border-radius: 999px; padding: 12px 16px; background: #172033; color: white; font-weight: 800; cursor: pointer; }
  button.secondary { background: #e8eef5; color: #172033; }
  button:disabled { opacity: .6; cursor: not-allowed; }
  .result { padding: 12px; border-radius: 12px; background: #ecfdf3; color: #10633f; font-weight: 700; }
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
    draft_url: '',
    payment_tracking_id: '',
    savedMethod: null,
    stripe: null,
    card: null
  };

  const el = (id) => document.getElementById(id);
  const show = (id, visible = true) => el(id).classList.toggle('hidden', !visible);
  const setStatus = (text) => { el('status').textContent = text; };
  const setResult = (text, isError = false) => {
    const result = el('result');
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
    Object.assign(state, output);
    state.phone = state.phone || output?.structuredContent?.phone || '';
    state.payment_tracking_id ||= uniqueId();
    el('title').textContent = 'Moving price $' + Number(state.amount || 0).toFixed(2);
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
    checkMethods().catch((error) => {
      setResult(error.message || 'Could not load checkout.', true);
      showNewCard().catch(() => {});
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

  async function checkMethods() {
    setStatus('Checking saved payment methods...');
    if (!hasPhone()) {
      throw new Error('Verified phone number is missing. Please reopen checkout after phone verification.');
    }
    const data = await callTool('get_customer_payment_methods', { phone: state.phone });
    const method = data?.payment_method || data?.method || data?.data || null;
    if (method && method.stripe_method_id) {
      state.savedMethod = method;
      setStatus('Saved payment method found. Processing payment...');
      show('saved-method', false);
      show('card-form', false);
      try {
        await createPayment(method.stripe_method_id, method.name_oncard || state.name_oncard || 'there');
      } catch (error) {
        setResult((error.message || 'Payment with saved card failed. Please add a new card.') + checkoutFallbackMessage(), true);
        await showNewCard();
      }
      return;
    }
    await showNewCard();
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
      setResult('Payment succeeded. Your move order is confirmed. You can view, update, or cancel your order on Tingsapp: https://tingsapp.com/customer/moves');
      await sendOrderSuccessMessage(order);
      return;
    }
    throw new Error('Failed to process payment.');
  }

  async function createOrder(payment) {
    if (!state.order_payload) {
      throw new Error('Payment succeeded, but the priced move details are missing. Please contact Tingsapp support to place the order.' + checkoutFallbackMessage());
    }

    setStatus('Placing your order...');
    const paymentData = payment?.payment || payment;
    const order = await callTool('create_customer_order', {
      phone: state.phone,
      order: {
        ...state.order_payload,
        contacts: {
          name_oncard: state.name_oncard || 'there',
          email: state.email || ''
        },
        intent_id: paymentData?.id || null
      }
    });

    if (order?.error) throw new Error(order.error);
    return order;
  }

  function orderDisplayId(orderResult) {
    const order = orderResult?.order || orderResult?.data || orderResult;
    return order?.uniqid || order?.order_id || order?.order_number || order?.number || order?.code || order?.id || '';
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

    const id = orderDisplayId(orderResult);
    const orderLine = id ? 'Order ' + id : 'Your order';
    await window.openai.sendFollowUpMessage({
      prompt: 'Show the customer this exact confirmation message, preserving the line breaks:\\n\\nWell done!\\nYour order is placed successfully.\\n' + orderLine + '\\nNext, you will be assigned a mover.\\nYou can view, update, or cancel your order on Tingsapp: https://tingsapp.com/customer/moves\\nRest easy, we’ll keep you updated every step of the way.',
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
      if (attached?.error) throw new Error(attached.error);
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
    'start_moving_quote',
    {
      title: 'Start Moving Quote',
      description: 'Use this before replying to any customer who wants to book a move, schedule movers, arrange a move, place a moving order, or get a Tingsapp moving quote. It returns the required workflow and prevents asking all missing details at once.',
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

        return responseText(floors)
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

        return responseText({
          floors: {
            pickup,
            destination
          }
        })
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
      description: 'Get the fixed Tingsapp moving price from the live API. Call only after pickup/drop-off, route, size, confirmed items, floors, future moving date, time, and the extra-stops question are complete. Show only the returned fixed-price text to the customer.',
      annotations: {
        readOnlyHint: false,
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

        if (!priceResponse?.price) {
          throw new Error('There is a live Tingsapp API issue.')
        }

        let draft: any = null
        let draftUrl: string | null = null

        try {
          draft = await apiFetch<any>('/api/order-draft', {
            method: 'POST',
            body: JSON.stringify({
              ...payload,
              mover: JSON.stringify(priceResponse)
            })
          })
          draftUrl = tingsappUrl(draft?.path)
        } catch {
          draftUrl = tingsappUrl()
        }

        latestPricedOrderPayload = {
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
          intent_id: null,
          instructions: '',
          mover: priceResponse,
          coupon: input.coupon || null,
          affiliate: input.affiliate || null,
          draft_id: draft?.draft_id || null,
          draft_url: draftUrl,
          stops: input.stops,
          mover_id: null
        }

        return responseText(`Fixed moving price: $${Number(priceResponse.price).toFixed(2)} CAD\n\nDo you want to continue?\n\n${draftFallbackMessage(draftUrl)}`)
      } catch (error) {
        return responseText(error instanceof Error ? error.message : 'There is a live Tingsapp API issue.')
      }
    }
  )

  server.registerTool(
    'send_phone_verification_code',
    {
      title: 'Send Phone Verification Code',
      description: 'Use only after the customer confirms they want to place the order. First checks whether the Canadian phone number exists; existing and new customers both receive a 4-digit verification code. Ask for the code after this succeeds.',
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: true
      },
      inputSchema: {
        phone: z.string().min(10).describe('Canadian phone number, with or without +1.')
      }
    },
    async ({ phone }) => {
      try {
        const normalizedPhone = normalizeCanadianPhone(phone)

        const checkUserResponse = await apiPostStatus('/api/check-user', {
          username: normalizedPhone,
          role: 'customer'
        })

        if (!checkUserResponse.ok) {
          await apiFetch('/api/signup-phone', {
            method: 'POST',
            body: JSON.stringify({
              phone: normalizedPhone,
              role: 'customer'
            })
          })
        }

        return responseText(`Verification code sent to ${normalizedPhone}. Please ask the customer for the 4-digit code.`)
      } catch (error) {
        return responseText(error instanceof Error ? error.message : 'There is a live Tingsapp API issue.')
      }
    }
  )

  server.registerTool(
    'verify_phone_code',
    {
      title: 'Verify Phone Code',
      description: 'Verify the customer phone code after send_phone_verification_code. If the Laravel API returns HTTP 200, authentication is successful. Never show or return the token to the customer.',
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: false
      },
      inputSchema: {
        phone: z.string().min(10).describe('The same Canadian phone number used for verification.'),
        code: z.string().regex(/^\d{4}$/).describe('The 4-digit SMS verification code.')
      }
    },
    async ({ phone, code }) => {
      try {
        const normalizedPhone = normalizeCanadianPhone(phone)
        const token = await apiFetchText('/api/login', {
          method: 'POST',
          body: JSON.stringify({
            username: normalizedPhone,
            password: code,
            role: 'customer'
          })
        })
        const authToken = extractAuthToken(token)

        if (!authToken) {
          throw new Error('Phone verification failed.')
        }

        verifiedCustomerTokens.set(normalizedPhone, authToken)

        return responseText('Phone verified successfully.\n\nDo you want to pay securely in ChatGPT now to complete the booking?')
      } catch {
        return responseText('Phone verification failed. Please check the code and try again.')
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
        const { normalizedPhone } = getVerifiedCustomerToken(input.phone)
        const config = useRuntimeConfig()
        const structuredContent = {
          phone: normalizedPhone,
          amount: input.amount,
          date: input.date,
          name_oncard: input.name_oncard || '',
          email: input.email || '',
          order_payload: latestPricedOrderPayload,
          draft_url: latestPricedOrderPayload?.draft_url || 'https://tingsapp.com/order',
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
        order: z.object({
          from: addressSchema,
          to: addressSchema,
          distance: z.number().positive(),
          duration: z.number().positive(),
          size: z.any(),
          service: z.any(),
          items: z.array(itemSchema).min(1),
          floors: z.object({
            pickup: floorSchema,
            destination: floorSchema
          }),
          moving_date: movingDateSchema,
          contacts: z.any().nullable().optional(),
          images: z.array(z.any()).optional().default([]),
          intent_id: z.any().nullable().optional(),
          instructions: z.string().optional().default(''),
          mover: z.any(),
          coupon: z.any().nullable().optional(),
          affiliate: z.any().nullable().optional(),
          draft_id: z.any().nullable().optional(),
          stops: z.array(stopSchema).optional().default([]),
          mover_id: z.any().nullable().optional()
        })
      },
      _meta: {
        ui: { visibility: ['app'] },
        'openai/visibility': 'private'
      }
    },
    async ({ phone, order }) => {
      try {
        const { token } = getVerifiedCustomerToken(phone)
        const data = await apiFetchWithAuth<any>('/api/customer/orders', token, {
          method: 'POST',
          body: JSON.stringify(order)
        })
        const payload = apiPayload(data)
        const confirmation_message = orderSuccessMessage(payload)

        return {
          structuredContent: {
            order: payload,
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
