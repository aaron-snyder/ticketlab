import { AiError, type AiProvider, type AiRequest, DemoProvider, type Login } from './provider'

export type AiMode = 'off' | 'ready' | 'limit' | 'blocked'
export interface AiStatus { mode: AiMode; enabled: boolean; login: Login; note: string; calls: number; cap: number; model: string; queued: number; active: number; checkedAt: number; lastError: string }
export interface AiResult<T> { value: T; source: 'ai' | 'offline'; note: string }
interface Job { priority: number; run: () => Promise<void>; cancel: () => void }

/**
 * Everything AI goes through here: queue, call cap, login gate, schema validation, one retry, fallback, cancellation.
 * Failing closed is the rule: any doubt means offline text.
 */
export class AiService {
  private enabled = false
  private mode: AiMode = 'off'
  private login: Login = { state: 'unknown', text: 'Not checked yet.' }
  private note = 'Offline demo mode.'
  private lastError = ''
  private checkedAt = 0
  private queue: Job[] = []
  private active = 0
  private abort = new AbortController()
  /** Plan limit seen in this shift. Only a new shift clears it. */
  limited = false
  calls = 0
  cap = 40
  model = ''
  private readonly demo = new DemoProvider()

  constructor(private readonly provider: AiProvider, private readonly opts: { concurrency?: number; timeoutMs?: number; onChange?: () => void; onCall?: () => void } = {}) {}

  private changed() { this.opts.onChange?.() }
  status(): AiStatus { return { mode: this.mode, enabled: this.enabled, login: this.login, note: this.note, calls: this.calls, cap: this.cap, model: this.model, queued: this.queue.length, active: this.active, checkedAt: this.checkedAt, lastError: this.lastError } }
  get on() { return this.enabled && this.mode === 'ready' && this.calls < this.cap }
  providerId() { return this.enabled && this.mode === 'ready' ? this.provider.id : this.demo.id }
  models() { return this.provider.models() }

  async checkLogin(): Promise<Login> {
    this.login = await this.provider.login()
    this.checkedAt = Date.now()
    if (this.login.state !== 'chatgpt' && this.enabled) {
      this.mode = 'blocked'
      this.note = `${this.login.text} AI is off. Using offline mode.`
    }
    this.changed()
    return this.login
  }

  /** Turns AI on only after a confirmed ChatGPT login. */
  async enable(want: boolean): Promise<AiStatus> {
    if (!want) { this.enabled = false; this.mode = 'off'; this.note = 'Offline demo mode.'; this.cancelAll(); this.changed(); return this.status() }
    const l = await this.checkLogin()
    if (l.state !== 'chatgpt') { this.enabled = false; this.mode = 'off'; this.note = `${l.text} Run "codex login" in a terminal and choose ChatGPT, then try again. Using offline mode.` }
    else if (this.limited) { this.enabled = true; this.mode = 'limit'; this.note = 'ChatGPT plan limit was reached in this shift. AI can be used again in the next shift.' }
    else { this.enabled = true; this.mode = 'ready'; this.note = 'ChatGPT through Codex.' }
    this.changed()
    return this.status()
  }

  /** New shift: resets the counter and rechecks the login. A usage limit from an earlier shift gets a fresh chance. */
  async startShift(useAi: boolean, cap: number, calls = 0, limited = false) {
    this.calls = calls
    this.limited = limited
    this.cap = cap
    this.lastError = ''
    await this.enable(useAi)
  }

  cancelAll() {
    this.abort.abort()
    this.abort = new AbortController()
    const q = this.queue
    this.queue = []
    for (const j of q) j.cancel()
  }

  private limitHit(e: AiError) { this.limited = true; this.mode = 'limit'; this.note = `ChatGPT plan limit reached. AI calls stopped for this shift; everything continues offline. (${e.message})`; const q = this.queue; this.queue = []; for (const j of q) j.cancel(); this.opts.onCall?.(); this.changed() }

  async run<T>(req: AiRequest<T>): Promise<AiResult<T>> {
    const offline = (note: string): AiResult<T> => ({ value: req.offline, source: 'offline', note })
    if (!this.enabled || this.mode !== 'ready') return offline(this.note)
    if (this.calls >= this.cap) { this.note = `AI call limit for this shift reached (${this.cap}). Continuing offline.`; this.changed(); return offline(this.note) }
    return new Promise<AiResult<T>>(resolve => {
      const job: Job = {
        priority: req.priority,
        cancel: () => resolve(offline('Cancelled.')),
        run: async () => resolve(await this.attempt(req, offline)),
      }
      this.queue.push(job)
      this.queue.sort((a, b) => a.priority - b.priority)
      this.pump()
    })
  }

  private pump() {
    while (this.active < (this.opts.concurrency ?? 2) && this.queue.length) {
      const job = this.queue.shift()!
      this.active++
      void job.run().catch(() => job.cancel()).finally(() => { this.active--; this.changed(); this.pump() })
    }
    this.changed()
  }

  private async attempt<T>(req: AiRequest<T>, offline: (n: string) => AiResult<T>): Promise<AiResult<T>> {
    const signal = this.abort.signal
    let note: string | undefined
    for (let n = 0; n < 2; n++) {
      if (signal.aborted) return offline('Cancelled.')
      if (!this.enabled || this.mode !== 'ready') return offline(this.note)
      // Checked before every call so a login switched to an API key mid-shift is never used.
      const l = await this.checkLogin()
      if (l.state !== 'chatgpt') return offline(this.note)
      if (signal.aborted || this.mode !== 'ready') return offline('Cancelled.')
      if (this.calls >= this.cap) { this.note = `AI call limit for this shift reached (${this.cap}). Continuing offline.`; this.changed(); return offline(this.note) }
      this.calls++
      this.opts.onCall?.()
      this.changed()
      try {
        const raw = await this.provider.generate(req as AiRequest<unknown>, { model: this.model, signal, timeoutMs: req.timeoutMs ?? this.opts.timeoutMs ?? 60000, note })
        const bad = this.validate(req, raw)
        if (typeof bad !== 'string') return { value: bad.value, source: 'ai', note: '' }
        note = bad
        this.lastError = `Rejected ${req.kind} answer: ${bad}`
      } catch (e) {
        const err = e instanceof AiError ? e : new AiError('failed', String(e))
        this.lastError = err.message
        if (err.kind === 'cancelled') return offline('Cancelled.')
        if (err.kind === 'limit') { this.limitHit(err); return offline(this.note) }
        if (err.kind === 'auth') { await this.checkLogin(); if (this.mode === 'ready') { this.mode = 'blocked'; this.note = `Codex sign-in problem: ${err.message} Using offline mode. Run "codex login", then test again.` } this.changed(); return offline(this.note) }
        if (err.kind === 'model') { this.mode = 'blocked'; this.note = `The model "${this.model}" is not available on this plan. Pick another on the AI screen. Using offline mode.`; this.changed(); return offline(this.note) }
        note = undefined
      }
    }
    this.changed()
    return offline(`AI answer was not usable twice; offline text used. (${this.lastError})`)
  }

  private validate<T>(req: AiRequest<T>, raw: string): string | { value: T } {
    let json: unknown
    try { json = JSON.parse(raw) } catch { return 'it was not valid JSON.' }
    const p = req.schema.safeParse(json)
    if (!p.success) return `it did not match the schema (${p.error.issues.slice(0, 3).map(i => `${i.path.join('.')}: ${i.message}`).join('; ')}).`
    const why = req.check?.(p.data)
    return why ? why : { value: p.data }
  }
}
