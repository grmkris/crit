/** Hashing, tokens, key derivation, and cookie helpers using WebCrypto only. */

const hex = (bytes: ArrayBuffer): string =>
  Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, '0')).join('')

const toBase64Url = (bytes: Uint8Array): string =>
  btoa(String.fromCodePoint(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/u, '')

export const sha256Hex = async (data: Uint8Array | string): Promise<string> => {
  const source = typeof data === 'string' ? new TextEncoder().encode(data) : data
  const bytes = new Uint8Array(source.byteLength)
  bytes.set(source)
  return hex(await crypto.subtle.digest('SHA-256', bytes))
}

/** Derives a 32-byte base64url subkey for a distinct purpose from a master secret. */
export const deriveKeyBase64Url = async (secret: string, purpose: string): Promise<string> => {
  const raw = new TextEncoder().encode(`crit:${purpose}:${secret}`)
  const digest = await crypto.subtle.digest('SHA-256', raw)
  return toBase64Url(new Uint8Array(digest))
}

/** A 128-bit random token, base64url without padding (22 characters). */
export const randomToken = (): string => toBase64Url(crypto.getRandomValues(new Uint8Array(16)))

export const isToken = (text: string): boolean => /^[A-Za-z0-9_-]{22}$/u.test(text)

/** Tokens are stored and compared only as this hash. */
export const tokenHash = (token: string): Promise<string> => sha256Hex(`crit-token:${token}`)

/** A new row's id: a random UUID. */
export const randomId = (): string => crypto.randomUUID()

/** A share link's public name: 16 hex characters. */
export const randomLinkId = (): string =>
  Array.from(crypto.getRandomValues(new Uint8Array(8)), (byte) => byte.toString(16).padStart(2, '0')).join('')

/** Cryptographically random 6-digit numeric login code. */
export const randomCode6 = (): string => {
  const buf = new Uint32Array(1)
  crypto.getRandomValues(buf)
  return String((buf[0] ?? 0) % 1_000_000).padStart(6, '0')
}

/** Decodes standard base64 (optionally prefixed with a `data:...;base64,` header) into bytes, or undefined. */
export const decodeBase64Bytes = (raw: string): Uint8Array<ArrayBuffer> | undefined => {
  const clean = raw.replace(/^data:[^;]+;base64,/u, '').replaceAll(/\s+/gu, '')
  if (clean.length === 0) return undefined
  try {
    const bin = atob(clean)
    const out = new Uint8Array(new ArrayBuffer(bin.length))
    for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i)
    return out
  } catch {
    return undefined
  }
}

/** Decodes an unpadded base64url string into bytes, or undefined on bad input. */
const fromBase64Url = (text: string): Uint8Array<ArrayBuffer> | undefined => {
  const padded = text
    .replaceAll('-', '+')
    .replaceAll('_', '/')
    .padEnd(Math.ceil(text.length / 4) * 4, '=')
  try {
    return Uint8Array.from(atob(padded), (char) => char.charCodeAt(0))
  } catch {
    return undefined
  }
}

/** Reads a named cookie from a `Request`, or undefined when absent. */
export const readCookie = (request: Request, name: string): string | undefined => {
  const header = request.headers.get('cookie')
  if (header === null) return undefined
  for (const part of header.split(';')) {
    const eq = part.indexOf('=')
    if (eq === -1) continue
    if (part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim()
  }
  return undefined
}

/** Constant-time string equality via SHA-256 digests so comparison timing does not leak length or prefix. */
export const secretEqual = async (a: string, b: string): Promise<boolean> => {
  const [da, db] = await Promise.all([sha256Hex(a), sha256Hex(b)])
  let diff = 0
  for (let i = 0; i < da.length; i += 1) diff |= da.charCodeAt(i) ^ db.charCodeAt(i)
  return diff === 0
}

/** Generates a 128-bit hex salt for partner page passwords. */
export const makeSalt = (): string => hex(crypto.getRandomValues(new Uint8Array(16)).buffer)

/** PBKDF2-SHA256 hash for partner page passwords. */
export const hashPassword = async (salt: string, password: string): Promise<string> => {
  const enc = new TextEncoder()
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits'])
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode(`crit-pw:${salt}`), iterations: 100_000 },
    key,
    256,
  )
  return hex(bits)
}

/** Signs a JSON payload with HMAC-SHA256 as `<base64url payload>.<base64url sig>`. */
export const signHmacPayload = async (secret: string, payload: unknown): Promise<string> => {
  const enc = new TextEncoder()
  const body = toBase64Url(enc.encode(JSON.stringify(payload)))
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(`crit-cookie:${secret}`),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(body))
  return `${body}.${toBase64Url(new Uint8Array(sig))}`
}

/** Verifies an HMAC-SHA256 signed payload and returns the decoded JSON value, or undefined. */
export const verifyHmacPayload = async (secret: string, token: string): Promise<unknown> => {
  const dot = token.indexOf('.')
  if (dot <= 0) return undefined
  const body = token.slice(0, dot)
  const sigText = token.slice(dot + 1)
  const sig = fromBase64Url(sigText)
  if (sig === undefined) return undefined
  const enc = new TextEncoder()
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(`crit-cookie:${secret}`),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['verify'],
  )
  const ok = await crypto.subtle.verify('HMAC', key, sig, enc.encode(body))
  if (!ok) return undefined
  const bytes = fromBase64Url(body)
  if (bytes === undefined) return undefined
  try {
    return JSON.parse(new TextDecoder().decode(bytes))
  } catch {
    return undefined
  }
}
