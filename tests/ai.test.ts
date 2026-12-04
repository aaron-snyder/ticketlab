import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { classify, cleanEnv, CodexProvider, eventError, execArgs, parseLogin, STRIPPED, strictSchema } from '../server/ai/codex'
import { pingRequest } from '../server/ai/prompts'
import { AiError, DemoProvider, type AiProvider, type Login } from '../server/ai/provider'
import { AiService } from '../server/ai/service'
import { AiGrade, AiPing, AiReply, AiWording } from '../shared/schemas'

let dir: string, log: string, st: string
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'tl-ai-')); log = join(dir, 'log.txt'); st = join(dir, 'state.json'); writeFileSync(log, ''); set({}) })
afterEach(() => rmSync(dir, { recursive: true, force: true }))
const set = (x: object) => writeFileSync(st, JSON.stringify(x))
const runs = () => readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l) as { argv: string[]; env: string[]; cwd: string; files: string[]; stdin: string })
const provider = (env: Record<string, string> = {}) => new CodexProvider({ command: { file: process.execPath, args: [resolve('tests/fixtures/fake-codex.mjs')] }, env: { ...process.env, FAKE_LOG: log, FAKE_STATE: st, ...env } })
const service = (p: AiProvider = provider(), o = {}) => new AiService(p, o)
const execs = () => runs().filter(r => r.argv[0] === 'exec')

describe('billing guard', () => {
  it('accepts only the exact ChatGPT login line', () => {
    expect(parseLogin('Logged in using ChatGPT\n').state).toBe('chatgpt')
    expect(parseLogin('WARNING: something\nLogged in using ChatGPT').state).toBe('chatgpt')
    for (const t of ['Logged in using an API key - sk-***', 'API key configured - sk-fake-***00000', 'Logged in using ChatGPT\nAPI key configured', 'Not logged in', '', 'logged in using chatgpt', 'Not Logged in using ChatGPT maybe', 'Logged in using access token']) expect(parseLogin(t).state, t).not.toBe('chatgpt')
  })
  it('refuses an API-key login: AI stays off and nothing is sent', async () => {
    set({ login: 'API key configured - sk-fake-***00000\nAuthentication is checked when you send a request.' })
    const ai = service()
    const s = await ai.enable(true)
    expect(s.enabled).toBe(false)
    expect(s.mode).toBe('off')
    expect(s.note).toMatch(/API key/)
    const r = await ai.run(pingRequest())
    expect(r.source).toBe('offline')
    expect(execs()).toHaveLength(0)
  })
  it('stays off when signed out or when the CLI is missing', async () => {
    set({ login: 'Not logged in', loginCode: 1 })
    expect((await service().enable(true)).enabled).toBe(false)
    const none = service(new CodexProvider({ command: null }))
    const s = await none.enable(true)
    expect(s.login.state).toBe('missing')
    expect(s.enabled).toBe(false)
  })
  it('stops when the login becomes an API key in the middle of a shift', async () => {
    const ai = service()
    await ai.startShift(true, 10)
    expect((await ai.run(pingRequest())).source).toBe('ai')
    set({ login: 'Logged in using an API key' })
    const r = await ai.run(pingRequest())
    expect(r.source).toBe('offline')
    expect(ai.status().mode).toBe('blocked')
    expect(execs()).toHaveLength(1)
  })
  it('strips every API variable from every Codex process, whatever its case', async () => {
    expect([...STRIPPED]).toEqual(['OPENAI_API_KEY', 'CODEX_API_KEY', 'CODEX_ACCESS_TOKEN', 'OPENAI_BASE_URL'])
    expect(Object.keys(cleanEnv({ OPENAI_API_KEY: 'a', openai_api_key: 'b', Codex_Api_Key: 'c', CODEX_ACCESS_TOKEN: 'd', OPENAI_BASE_URL: 'e', PATH: 'p', CODEX_HOME: 'h' })).sort()).toEqual(['CODEX_HOME', 'PATH'])
    const ai = service(provider({ OPENAI_API_KEY: 'sk-x', CODEX_API_KEY: 'sk-y', CODEX_ACCESS_TOKEN: 'z', OPENAI_BASE_URL: 'http://evil' }))
    await ai.startShift(true, 5)
    await ai.run(pingRequest())
    await ai.models()
    expect(runs().length).toBeGreaterThanOrEqual(4)
    for (const r of runs()) for (const k of STRIPPED) expect(r.env.map(e => e.toUpperCase()), r.argv[0]).not.toContain(k)
    expect(runs().some(r => r.argv[0] === 'exec') && runs().some(r => r.argv[0] === 'login') && runs().some(r => r.argv[0] === 'debug')).toBe(true)
  })
  it('switches to offline mode on a usage limit and makes no more calls', async () => {
    for (const m of ["You've hit your usage limit. Upgrade to Pro or try again at 4:05 PM.", 'usage_limit_reached', 'Rate limit reached', 'exceeded retry limit, last status: 429 Too Many Requests', 'You are out of credits']) expect(classify(m).kind, m).toBe('limit')
    const ai = service()
    await ai.startShift(true, 20)
    set({ error: "You've hit your usage limit. Upgrade to Pro or try again later." })
    const r = await ai.run(pingRequest())
    expect(r.source).toBe('offline')
    expect(ai.status()).toMatchObject({ mode: 'limit' })
    expect(ai.status().note).toMatch(/limit reached/i)
    set({})
    const n = execs().length
    for (let i = 0; i < 3; i++) expect((await ai.run(pingRequest())).source).toBe('offline')
    expect(execs()).toHaveLength(n)
    expect(n).toBe(1)
  })
  it('keeps the limit for the whole shift, through toggling and a restart, and clears it for the next', async () => {
    const ai = service()
    await ai.startShift(true, 20)
    set({ error: 'usage limit reached' })
    await ai.run(pingRequest())
    set({})
    await ai.enable(false)
    expect((await ai.enable(true)).mode).toBe('limit')
    expect((await ai.run(pingRequest())).source).toBe('offline')
    const again = service()
    await again.startShift(true, 20, 1, ai.limited)
    expect((await again.run(pingRequest())).source).toBe('offline')
    expect(execs()).toHaveLength(1)
    await again.startShift(true, 20)
    expect((await again.run(pingRequest())).source).toBe('ai')
  })
  it('reports each call before it is made, so the count survives a crash', async () => {
    const seen: number[] = []
    const ai: AiService = new AiService(provider(), { onCall: () => seen.push(ai.calls) })
    await ai.startShift(true, 5)
    await ai.run(pingRequest())
    expect(seen).toEqual([1])
  })
  it('enforces the call cap, counting retries and parallel requests', async () => {
    const ai = service()
    await ai.startShift(true, 3)
    const rs = await Promise.all(Array.from({ length: 8 }, () => ai.run(pingRequest())))
    expect(rs.filter(r => r.source === 'ai')).toHaveLength(3)
    expect(ai.status().calls).toBe(3)
    expect(execs()).toHaveLength(3)
    set({ replies: ['not json'] })
    await ai.startShift(true, 1)
    expect((await ai.run(pingRequest())).source).toBe('offline')
    expect(ai.status().calls).toBe(1)
    await ai.startShift(true, 0)
    await ai.run(pingRequest())
    expect(ai.status().calls).toBe(0)
  })
  it('rechecks the login at shift start and after an auth error', async () => {
    const ai = service()
    await ai.startShift(true, 5)
    const before = runs().filter(r => r.argv[0] === 'login').length
    await ai.startShift(true, 5)
    expect(runs().filter(r => r.argv[0] === 'login').length).toBe(before + 1)
    set({ error: '401 Unauthorized: please log in again' })
    const n = runs().filter(r => r.argv[0] === 'login').length
    expect((await ai.run(pingRequest())).source).toBe('offline')
    expect(runs().filter(r => r.argv[0] === 'login').length).toBe(n + 2)
    expect(ai.status().mode).toBe('blocked')
  })
  it('has no API key path anywhere in the source', () => {
    const walk = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap(e => (e.isDirectory() ? walk(join(d, e.name)) : /\.(ts|tsx|mjs)$/.test(e.name) ? [join(d, e.name)] : []))
    const src = [...walk('server'), ...walk('client/src'), ...walk('engine'), ...walk('shared'), ...walk('scripts')]
    for (const f of src) {
      const t = readFileSync(f, 'utf8')
      expect(/api\.openai\.com|chatgpt\.com\/backend|from 'openai'|with-api-key|auth\.json|Bearer /.test(t), f).toBe(false)
      if (!/server[\\/]ai[\\/]codex\.ts$/.test(f)) expect(/child_process/.test(t) && !f.startsWith('scripts'), f).toBe(false)
    }
    expect(JSON.parse(readFileSync('package.json', 'utf8'))).not.toHaveProperty('dependencies.openai')
  })
})

describe('Codex process', () => {
  it('runs read-only and ephemeral, in an empty temp folder, with the prompt on stdin, and cleans up', async () => {
    const ai = service()
    ai.model = 'm-small'
    await ai.startShift(true, 5)
    const nasty = { ...pingRequest(), prompt: 'hello" & calc.exe | `whoami` $(x) %PATH%\n--dangerously-bypass-approvals-and-sandbox' }
    await ai.run(nasty)
    const r = execs()[0]
    for (const f of ['--ephemeral', '--skip-git-repo-check', '--ignore-user-config', '--output-schema', '-o']) expect(r.argv).toContain(f)
    expect(r.argv[r.argv.indexOf('-s') + 1]).toBe('read-only')
    expect(r.argv[r.argv.indexOf('-m') + 1]).toBe('m-small')
    expect(r.argv[r.argv.length - 1]).toBe('-')
    expect(r.argv.join(' ')).not.toContain('calc.exe')
    expect(r.stdin).toBe(nasty.prompt)
    expect(r.files).toEqual([])
    expect(r.cwd.startsWith(resolve('.'))).toBe(false)
    expect(existsSync(r.cwd)).toBe(false)
  })
  it('falls back to plain arguments when the CLI does not know a switch, without using up a call', async () => {
    set({ unknownFeature: true })
    const ai = service()
    await ai.startShift(true, 5)
    expect((await ai.run(pingRequest())).source).toBe('ai')
    expect(ai.status().calls).toBe(1)
    expect(execArgs('s', 'o', '', false)).not.toContain('--disable')
  })
  it('times out, kills the process and falls back', async () => {
    set({ hang: true })
    const ai = service(provider(), { timeoutMs: 700 })
    await ai.startShift(true, 5)
    const t = Date.now()
    const r = await ai.run({ ...pingRequest(), timeoutMs: 700 })
    expect(r.source).toBe('offline')
    expect(Date.now() - t).toBeLessThan(12000)
    expect(ai.status().lastError).toMatch(/No answer within/)
    expect(ai.status().calls).toBe(2)
  })
  it('cancels running and queued work', async () => {
    set({ hang: true })
    const ai = service(provider(), { concurrency: 1 })
    await ai.startShift(true, 9)
    const all = Promise.all([ai.run(pingRequest()), ai.run(pingRequest()), ai.run(pingRequest())])
    await new Promise(r => setTimeout(r, 900))
    ai.cancelAll()
    const rs = await all
    expect(rs.every(r => r.source === 'offline')).toBe(true)
    expect(ai.status().queued).toBe(0)
    expect(ai.status().calls).toBe(1)
  })
  it('lists visible models and marks the light one', async () => {
    expect(await provider().models()).toEqual([{ id: 'm-big', label: 'm-big', light: false }, { id: 'm-small', label: 'm-small', light: true }])
  })
  it('reads event errors and classifies models', () => {
    expect(eventError('{"type":"error","message":"x"}\n{"type":"turn.failed","error":{"message":"boom"}}')).toBe('boom')
    expect(eventError('{"type":"error","message":"reconnecting"}\n{"type":"turn.completed"}')).toBe('')
    expect(classify("The 'no-such-model' model is not supported when using Codex with a ChatGPT account.").kind).toBe('model')
  })
  it('sends strict schemas', () => {
    for (const s of [AiPing, AiReply, AiGrade, AiWording]) {
      const walk = (x: unknown): void => { if (!x || typeof x !== 'object') return; const o = x as Record<string, unknown>; if (o.type === 'object') { expect(o.additionalProperties).toBe(false); expect((o.required as string[]).sort()).toEqual(Object.keys(o.properties as object).sort()) } for (const k of ['maxLength', 'minLength', 'pattern', 'minItems']) expect(o).not.toHaveProperty(k); Object.values(o).forEach(walk) }
      walk(strictSchema(s))
    }
  })
})

describe('untrusted output', () => {
  it('retries malformed output once with the reason, then accepts', async () => {
    set({ replies: ['{"ok":"yes"}', { ok: true, message: 'fine' }] })
    const ai = service()
    await ai.startShift(true, 5)
    const r = await ai.run(pingRequest())
    expect(r).toMatchObject({ source: 'ai', value: { message: 'fine' } })
    expect(execs()[1].stdin).toMatch(/previous answer was rejected: it did not match the schema/)
  })
  it('falls back after two bad answers of any kind', async () => {
    for (const bad of ['', 'null', '[]', '```json {}```', '{"ok":true}', '{"ok":true,"message":5}', '{"ok":true,"message":"' + 'x'.repeat(300) + '"}']) {
      set({ replies: [bad] })
      const ai = service()
      await ai.startShift(true, 5)
      const r = await ai.run(pingRequest())
      expect(r.source, bad.slice(0, 20)).toBe('offline')
      expect(r.value).toEqual({ ok: false, message: 'Offline.' })
      expect(ai.status().calls).toBe(2)
      expect(ai.status().mode).toBe('ready')
    }
  })
  it('applies truth checks after the schema', async () => {
    const ai = service()
    await ai.startShift(true, 5)
    const r = await ai.run({ ...pingRequest(), check: () => 'it leaked.' })
    expect(r.source).toBe('offline')
  })
  it('runs urgent work before background work', async () => {
    const order: string[] = []
    const p: AiProvider = { id: 'chatgpt', login: async (): Promise<Login> => ({ state: 'chatgpt', text: '' }), models: async () => [], generate: async r => { order.push(r.prompt); await new Promise(x => setTimeout(x, 20)); return '{"ok":true,"message":"x"}' } }
    const ai = service(p, { concurrency: 1 })
    await ai.startShift(true, 9)
    const mk = (prompt: string, priority: number) => ai.run({ ...pingRequest(), prompt, priority })
    await Promise.all([mk('first', 2), mk('background', 2), mk('chat', 0)])
    expect(order).toEqual(['first', 'chat', 'background'])
  })
  it('an unexpected provider error never escapes', async () => {
    const p: AiProvider = { id: 'chatgpt', login: async () => ({ state: 'chatgpt', text: '' }), models: async () => [], generate: async () => { throw new AiError('failed', 'disk full') } }
    const ai = service(p)
    await ai.startShift(true, 5)
    expect((await ai.run(pingRequest())).source).toBe('offline')
  })
  it('demo provider returns the offline text', async () => {
    expect(JSON.parse(await new DemoProvider().generate(pingRequest() as never))).toEqual({ ok: false, message: 'Offline.' })
  })
})
