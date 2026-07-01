const verifiedCustomerTokens = new Map<string, string>()

function apiBaseUrl() {
  const config = useRuntimeConfig()
  const apiUrl = String(config.tingsappApiBaseUrl || '').trim()

  if (!apiUrl) {
    throw new Error('TINGSAPP_API_BASE_URL must be set in .env')
  }

  return apiUrl.replace(/\/$/, '')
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

function setVerifiedCustomerToken(phone: string, token: string) {
  const normalizedPhone = normalizeCanadianPhone(phone)
  verifiedCustomerTokens.set(normalizedPhone, token)
  return normalizedPhone
}

async function apiFetch(path: string, options: RequestInit = {}) {
  return fetch(`${apiBaseUrl()}${path}`, {
    ...options,
    headers: {
      accept: 'application/json',
      'content-type': 'application/json',
      ...(options.headers || {})
    }
  })
}

async function apiFetchText(path: string, options: RequestInit = {}): Promise<string> {
  const response = await apiFetch(path, options)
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

async function sendPhoneVerificationCode(phone: string) {
  const normalizedPhone = normalizeCanadianPhone(phone)

  const checkUserResponse = await apiFetch('/api/check-user', {
    method: 'POST',
    body: JSON.stringify({
      username: normalizedPhone,
      role: 'customer'
    })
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

  return normalizedPhone
}

async function verifyPhoneCode(phone: string, code: string) {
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
  return {
    normalizedPhone,
    authToken
  }
}

function extractAuthToken(value: string) {
  const trimmed = value.trim()

  if (!trimmed) return ''

  try {
    const parsed = JSON.parse(trimmed)

    if (typeof parsed === 'string') return parsed.trim()

    const payload = parsed?.data ?? parsed
    const token = payload?.token || payload?.access_token || payload?.plainTextToken || payload?.plain_text_token

    return typeof token === 'string' ? token.trim() : ''
  } catch {
    return trimmed
  }
}

export {
  getVerifiedCustomerToken,
  normalizeCanadianPhone,
  sendPhoneVerificationCode,
  setVerifiedCustomerToken,
  verifyPhoneCode
}
