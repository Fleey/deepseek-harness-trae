/**
 * Trae enterprise authentication: Personal Access Token -> Cloud-IDE JWT.
 *
 * Mirrors what `traecli login --with-trae-pat` does (read from traecli
 * 0.206.1-tob, `codex_login::trae_pat`): POST the PAT as `RefreshToken`
 * together with the CLI's OAuth client id to
 * `/cloudide/api/v3/trae/oauth/ExchangeToken`; the answer carries a JWT that
 * llm_raw_chat accepts as `Authorization: Cloud-IDE-JWT <token>`.
 *
 * The PAT itself is long-lived, so instead of a separate refresh protocol we
 * simply exchange the PAT again shortly before the JWT expires (or when the
 * backend rejects it).
 */

import { LlmError } from '@deepseek-ai/dsh-llm'
import { httpCode } from './wire.ts'

export const TRAE_HOST = 'https://api.enterprise.trae.cn'
export const EXCHANGE_PATH = '/cloudide/api/v3/trae/oauth/ExchangeToken'
/** OAuth client id traecli's PAT login sends. */
export const CLI_CLIENT_ID = 'app_EMoamEEZ73f0CkXaXp7hrann'
/** Exchange again this long before the JWT's own expiry. */
const REFRESH_SKEW_MS = 5 * 60_000

export interface TraeSession {
  token: string
  /** Epoch ms. */
  expiresAt: number
  /** Account e-mail decoded from the JWT, for the status line. */
  email?: string
  /** Display name from the JWT claims, when it carries one (share byline). */
  name?: string
  /** Key names (never values) of the JWT's `data` claim, for finding the name field. */
  claimKeys?: string[]
}

type Json = Record<string, unknown>

function isObject(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function pick(obj: Json, keys: readonly string[]): unknown {
  for (const key of keys) if (obj[key] !== undefined && obj[key] !== null && obj[key] !== '') return obj[key]
  return undefined
}

/** Decode a JWT payload without verifying it (we only read exp / e-mail). */
export function decodeJwt(token: string): Json | undefined {
  const parts = token.split('.')
  if (parts.length !== 3) return undefined
  try {
    const payload = JSON.parse(Buffer.from(parts[1]!, 'base64url').toString('utf8')) as Json
    if (typeof payload.data === 'string') {
      try { payload.data = JSON.parse(payload.data) } catch { /* keep string */ }
    }
    return payload
  } catch {
    return undefined
  }
}

/** Turn an epoch (s or ms) or ISO date into epoch ms. */
export function parseExpiry(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) return value < 1e12 ? value * 1000 : value
  if (typeof value === 'string' && value.trim()) {
    if (/^\d+$/.test(value.trim())) return parseExpiry(Number(value.trim()))
    const parsed = Date.parse(value)
    if (Number.isFinite(parsed)) return parsed
  }
  return undefined
}

function sessionFromToken(token: string, expiryHint?: unknown): TraeSession {
  const claims = decodeJwt(token)
  const data = isObject(claims?.data) ? claims.data : undefined
  const expiresAt = parseExpiry(expiryHint) ?? parseExpiry(claims?.exp) ?? Date.now() + 60 * 60_000
  const name = data ? pick(data, ['username', 'user_name', 'UserName', 'Username', 'screen_name', 'ScreenName', 'name', 'Name', 'nickname', 'NickName']) : undefined
  return {
    token,
    expiresAt,
    ...typeof data?.email === 'string' ? { email: data.email } : {},
    ...typeof name === 'string' && name.trim() ? { name: name.trim() } : {},
    ...data ? { claimKeys: Object.keys(data) } : {},
  }
}

/** Find the token object inside whatever envelope the gateway wrapped it in. */
function unwrap(body: unknown): { token?: string; expiry?: unknown; error?: string; code?: string } {
  if (!isObject(body)) return { error: 'response is not a JSON object' }
  const meta = isObject(body.ResponseMetadata) ? body.ResponseMetadata : undefined
  const metaError = meta && isObject(meta.Error) ? meta.Error : undefined
  for (const candidate of [body.Result, body.Data, body.data, body.result, body]) {
    if (!isObject(candidate)) continue
    const inner = isObject(candidate.OauthToken) ? candidate.OauthToken : isObject(candidate.Token) ? candidate.Token : candidate
    const token = pick(inner, ['Token', 'token', 'AccessToken', 'access_token', 'accessToken'])
    if (typeof token === 'string' && token.length > 20) {
      return { token, expiry: pick(inner, ['TokenExpireAt', 'token_expire_at', 'ExpiredAt', 'expires_at', 'ExpireAt']) }
    }
  }
  const message = pick(metaError ?? body, ['Message', 'message', 'msg', 'error', 'Error'])
  const code = pick(metaError ?? body, ['Code', 'code'])
  return {
    error: [code, typeof message === 'string' ? message : JSON.stringify(body).slice(0, 300)].filter(Boolean).join(': '),
    ...typeof code === 'string' || typeof code === 'number' ? { code: String(code) } : {},
  }
}

/**
 * Exchange answers that say "this deployment does not take this token" and
 * nothing more. Measured on api.enterprise.trae.cn: `30021 网络异常` comes back
 * (HTTP 200) alike for a PAT minted by a privately deployed console and for a
 * made-up string, so it points at the host at least as much as at the token —
 * the one thing it never means is "expired".
 */
export const FOREIGN_TOKEN_CODES: ReadonlySet<string> = new Set(['30021'])

/**
 * What a failed exchange tells the user, and whether it reads as a credential
 * problem. Always names the host that answered: on a private deployment the
 * built-in host is the usual culprit, and an error that only talks about the
 * PAT sends people to the wrong field.
 */
export function exchangeFailure(host: string, status: number, detail: string, code?: string): { message: string; auth: boolean } {
  const head = `Trae：个人访问令牌兑换失败（HTTP ${status}）${detail ? `：${detail}` : ''}。`
  if (code !== undefined && FOREIGN_TOKEN_CODES.has(code)) {
    return {
      auth: false,
      message: `${head}当前请求 ${host}，它不受理这个令牌：多半是令牌签发自另一个部署——私有化部署请在 设置 → 模型 → Trae 里填写部署地址；不是的话再检查 PAT 本身。`,
    }
  }
  const auth = status === 401 || status === 403 || /token|auth|expire|invalid|unauthor/i.test(detail)
  return {
    auth,
    message: auth
      ? `${head}请确认 PAT 正确且未过期（当前请求 ${host}）。`
      : `${head}当前请求 ${host}；若这是私有化部署，请在 设置 → 模型 → Trae 里填写部署地址。`,
  }
}

export interface TraeAuthOptions {
  host: string
  clientId: string
  userAgent: string
  /** Current PAT (or a ready JWT) from the credential store; undefined when not configured. */
  readSecret: () => Promise<string | undefined>
}

export class TraeAuth {
  private session: TraeSession | undefined
  private sessionSecret: string | undefined
  private pending: Promise<TraeSession> | undefined

  constructor(private readonly opts: TraeAuthOptions) {}

  /** Forget the cached JWT (the PAT changed). */
  reset(): void { this.session = undefined; this.sessionSecret = undefined; this.pending = undefined }

  /** Last good session, if any (for status display). */
  get current(): TraeSession | undefined { return this.session }

  /** A valid JWT, exchanging the PAT when there is none or it is about to expire. */
  async get(force = false): Promise<TraeSession> {
    const secret = (await this.opts.readSecret())?.trim()
    if (!secret) {
      throw new LlmError(
        'Trae：还没有填写个人访问令牌（PAT）。请到 设置 → 模型 → Trae 里填写。',
        'MISSING_CREDENTIAL',
      )
    }
    // Catalog discovery, quota and the settings card can all ask at startup.
    // Associate the pending exchange with its PAT before the first response.
    if (secret !== this.sessionSecret) {
      this.reset()
      this.sessionSecret = secret
    }
    const fresh = this.session && this.session.expiresAt - REFRESH_SKEW_MS > Date.now()
    if (!force && fresh) return this.session!
    if (!force && this.pending) return this.pending
    const pending = this.obtain(secret).then(
      (session) => {
        if (this.pending === pending) { this.session = session; this.pending = undefined }
        return session
      },
      (error: unknown) => {
        if (this.pending === pending) {
          this.pending = undefined
          if (!this.session) this.sessionSecret = undefined
        }
        throw error
      },
    )
    this.pending = pending
    return pending
  }

  private async obtain(secret: string): Promise<TraeSession> {
    // Someone pasted the JWT itself (e.g. from traecli's auth.json): use it as is.
    if (/^eyJ[\w-]+\.[\w-]+\.[\w-]+$/.test(secret)) {
      const session = sessionFromToken(secret)
      if (session.expiresAt <= Date.now()) {
        throw new LlmError('Trae：填写的是一个已过期的 JWT。请改填企业版控制台生成的个人访问令牌（PAT）。', 'AUTH')
      }
      return session
    }
    let res: Response
    try {
      res = await fetch(`${this.opts.host}${EXCHANGE_PATH}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json', 'user-agent': this.opts.userAgent },
        body: JSON.stringify({ RefreshToken: secret, ClientID: this.opts.clientId }),
        signal: AbortSignal.timeout(30_000),
      })
    } catch (error) {
      // `TRANSPORT`, not a provider-shaped code: this is the host's own
      // retryable set, and a PAT exchange that could not connect is worth
      // another attempt before the turn fails.
      throw new LlmError(`Trae：无法连接 ${this.opts.host}（${error instanceof Error ? error.message : String(error)}）`, 'TRANSPORT', { cause: error })
    }
    const text = await res.text()
    let body: unknown
    try { body = JSON.parse(text) } catch { body = undefined }
    const found = unwrap(body)
    if (!res.ok || !found.token) {
      const detail = found.error ?? text.slice(0, 300)
      const failure = exchangeFailure(this.opts.host, res.status, detail, found.code)
      throw LlmError.fromFailure({
        message: failure.message, code: failure.auth ? 'AUTH' : httpCode(res.status, detail), status: res.status,
      })
    }
    return sessionFromToken(found.token, found.expiry)
  }
}
