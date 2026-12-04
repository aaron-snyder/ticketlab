import type { z } from 'zod'

export type AiKind = 'wording' | 'reply' | 'grade' | 'ping'
export type LoginState = 'chatgpt' | 'apikey' | 'signed-out' | 'missing' | 'unknown'
export interface Login { state: LoginState; text: string }
export type AiErrorKind = 'limit' | 'auth' | 'timeout' | 'cancelled' | 'model' | 'failed'

export class AiError extends Error {
  constructor(readonly kind: AiErrorKind, message: string) { super(message) }
}

export interface AiRequest<T> {
  kind: AiKind
  prompt: string
  schema: z.ZodType<T>
  /** What code would say with no AI. Used by the demo provider and as the fallback. */
  offline: T
  /** Extra truth checks. Returns a reason to reject, or null. */
  check?: (value: T) => string | null
  /** Lower runs first. */
  priority: number
  timeoutMs?: number
}

export interface AiProvider {
  readonly id: 'chatgpt' | 'demo'
  login(): Promise<Login>
  /** Returns raw text. Parsing and validation happen in AiService. */
  generate(req: AiRequest<unknown>, opts: { model: string; signal: AbortSignal; timeoutMs: number; note?: string }): Promise<string>
  models(): Promise<{ id: string; label: string; light: boolean }[]>
}

/** Offline implementation: returns the text code already chose. */
export class DemoProvider implements AiProvider {
  readonly id = 'demo' as const
  async login(): Promise<Login> { return { state: 'unknown', text: 'Offline demo mode needs no login.' } }
  async generate(req: AiRequest<unknown>) { return JSON.stringify(req.offline) }
  async models() { return [] }
}
