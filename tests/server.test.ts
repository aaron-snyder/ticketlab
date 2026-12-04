import { mkdtempSync, rmSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { inventsDetails, falseClaim, gradeRequest, leaks, replyRequest, wordingRequest } from '../server/ai/prompts'
import type { AiProvider, AiRequest, Login } from '../server/ai/provider'
import { AiService } from '../server/ai/service'
import { Db, nextReview } from '../server/db'
import { buildServer } from '../server/http'
import { learn } from '../server/learn'
import { portfolio } from '../server/portfolio'
import { demoConfig, Session } from '../server/session'
import { TEMPLATES } from '../engine/templates'
import { Cmd, ShiftConfig, type Cmd as C } from '../shared/schemas'
import { config, S, scene } from './helpers'

let dir: string
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'tl-srv-')) })
afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }))

class Scripted implements AiProvider {
  readonly id = 'chatgpt' as const
  seen: AiRequest<unknown>[] = []
  constructor(private readonly answer: (r: AiRequest<unknown>) => string | Promise<string>) { }
  async login(): Promise<Login> { return { state: 'chatgpt', text: 'Logged in using ChatGPT' } }
  async models() { return [] }
  async generate(r: AiRequest<unknown>) { this.seen.push(r); return this.answer(r) }
}
const echo = () => new Scripted(r => JSON.stringify(r.offline))
const make = (p: AiProvider = echo()) => { const db = new Db(join(dir, 't.db')); return { db, session: new Session(db, new AiService(p)) } }
const end = (a: { session: Session; db: Db }) => { a.session.stop(); a.db.close() }
const x = (s: Session, c: C) => s.exec(Cmd.parse(c))
const settle = () => new Promise(r => setTimeout(r, 60))

describe('save and resume', () => {
  it('restores a shift exactly, paused, in a new process', async () => {
    const a = make()
    await a.session.startShift(config({ only: ['t1-spooler-stopped', 't1-account-locked'], volume: 2, seed: 'resume' }))
    const st = a.session.state!
    S.advance(st, 20)
    await x(a.session, { type: 'focus', ticket: st.tickets[0].id })
    await x(a.session, { type: 'ticket.note', ticket: st.tickets[0].id, text: 'half way', kind: 'work' })
    await x(a.session, { type: 'tool.act', action: 'svc.start', params: { device: st.instances[0].b.d, name: 'Spooler' } })
    await x(a.session, { type: 'clock', running: true })
    a.session.flush()
    const before = JSON.parse(JSON.stringify(st))
    end(a)
    const b = make()
    await b.session.boot()
    const after = JSON.parse(JSON.stringify(b.session.state))
    expect(after.running).toBe(false)
    expect({ ...after, running: true }).toEqual(before)
    expect(b.session.state!.instances[0].fixedAt).not.toBeNull()
    await x(b.session, { type: 'clock.skip', minutes: 5 })
    expect(b.session.state!.now).toBeGreaterThan(before.now)
    end(b)
  })
  it('first run opens the demo; later runs do not', async () => {
    const a = make()
    await a.session.boot()
    expect(a.session.state!.config.demo).toBe(true)
    expect(a.session.state!.instances).toHaveLength(5)
    await x(a.session, { type: 'shift.end' })
    end(a)
    const b = make()
    await b.session.boot()
    expect(b.session.state).toBeNull()
    end(b)
  })
  it('records results, memory, trends and spaced repetition once', async () => {
    const a = make()
    await a.session.startShift(config({ only: ['t1-spooler-stopped'], seed: 'mem' }))
    S.advance(a.session.state!, 25)
    await x(a.session, { type: 'shift.end' })
    const l = learn(a.db)
    expect(l.total).toBe(1)
    expect(l.reviews).toHaveLength(1)
    expect(l.byDomain.length).toBeGreaterThan(0)
    const mem = a.db.memory('corporate::HQ1')
    expect(Object.values(mem)[0]).toMatchObject({ tickets: 1 })
    await expect(x(a.session, { type: 'clock.skip', minutes: 1 })).rejects.toThrow(/ended/)
    const html = portfolio(a.db)
    expect(html.match(/simulated practice/gi)!.length).toBeGreaterThanOrEqual(3)
    expect(html).toContain('not employment')
    end(a)
  })
  it('spaces good scores out and brings bad ones back', () => {
    const d = 86_400_000
    let r = nextReview(null, 95, 0)
    expect(r.interval_days).toBe(2)
    r = nextReview(r, 95, 0); expect(r.interval_days).toBe(6)
    r = nextReview(r, 95, 0); expect(r.interval_days).toBeGreaterThan(12)
    const bad = nextReview(r, 30, 0)
    expect(bad).toMatchObject({ interval_days: 1, reps: 0, lapses: 1, due: d })
    expect(bad.ease).toBeLessThan(r.ease)
  })
})

describe('what the browser can see', () => {
  it('never contains the hidden cause, template or solution before review', async () => {
    for (const tp of TEMPLATES) {
      const a = make()
      await a.session.startShift(config({ tier: String(tp.tier) as '1', only: [tp.id], seed: 'leak' }))
      const st = a.session.state!
      S.advance(st, 3)
      const i = st.instances[0]
      const v = JSON.stringify(a.session.view())
      expect(v, tp.id).not.toContain(tp.id)
      expect(v).not.toContain(tp.title)
      expect(v).not.toContain(tp.causeText(S.ctx(st, i)))
      expect(v).not.toContain('"tpl"'); expect(v).not.toContain('"instId"'); expect(v).not.toContain('impostor')
      expect(a.session.review(st.tickets[0].id)).toBeNull()
      end(a)
      rmSync(join(dir, 't.db'), { force: true }); rmSync(join(dir, 't.db-wal'), { force: true }); rmSync(join(dir, 't.db-shm'), { force: true })
    }
  })
  it('a linked report of the same outage never opens the original\'s answer', async () => {
    const a = make()
    await a.session.startShift(config({ tier: '3', only: ['t3-print-server-driver'], seed: 'kid' }))
    const st = a.session.state!
    S.advance(st, 14)
    const p = st.tickets.find(t => t.role === 'primary')!, k = st.tickets.find(t => t.role === 'child')!
    await x(a.session, { type: 'ticket.update', ticket: k.id, patch: { category: 'Printing', impact: 1, urgency: 2 } })
    await x(a.session, { type: 'ticket.link', ticket: k.id, to: p.id, rel: 'duplicate' })
    await x(a.session, { type: 'ticket.resolve', ticket: k.id, code: 'Duplicate', cause: 'unknown', notes: 'same outage' })
    expect(a.session.review(k.id)).toBeNull()
    expect(a.session.review(p.id)).toBeNull()
    end(a)
  })
  it('assessment mode hides reviews and consequences until the end', async () => {
    const a = make()
    await a.session.startShift(config({ only: ['t1-spooler-stopped'], mode: 'assessment' }))
    const st = a.session.state!
    S.advance(st, 2)
    const id = st.tickets[0].id
    S.toolAct(st, 'dev.av.off', { device: st.instances[0].b.d })
    S.toolAct(st, 'svc.start', { device: st.instances[0].b.d, name: 'Spooler' })
    await x(a.session, { type: 'ticket.update', ticket: id, patch: { category: 'Printing', impact: 3, urgency: 3 } })
    await x(a.session, { type: 'ticket.resolve', ticket: id, code: 'Fixed', cause: 'prn-spooler', notes: 'started service' })
    expect(a.session.review(id)).toBeNull()
    expect(a.session.view().consequences).toEqual([])
    await x(a.session, { type: 'shift.end' })
    expect(a.session.review(id)).not.toBeNull()
    expect(a.session.view().consequences.length).toBeGreaterThan(0)
    end(a)
  })
})

describe('AI in a shift', () => {
  it('prompts carry only what the persona could observe', () => {
    for (const tp of TEMPLATES) {
      const c = scene(tp.id)
      const cx = S.ctx(c.s, c.inst)
      const say = { topic: 'error', text: tp.story(cx).error }
      const prompts = [replyRequest(c.s, c.t, 'What does it say?', say).prompt, wordingRequest(c.s, [{ inst: c.inst.id, spec: { id: 'i1-p', personId: c.t.personId, channel: 'ticket', short: c.t.short, body: c.t.body, role: 'primary' } }]).prompt]
      for (const p of prompts) {
        expect(p, tp.id).not.toContain(tp.causeText(cx))
        expect(p).not.toContain(tp.title)
        expect(p).not.toContain(tp.cause)
        for (const f of tp.story(cx).forbidden) expect(p.toLowerCase().includes(f.toLowerCase()), `${tp.id} prompt has ${f}`).toBe(false)
        expect(p.length).toBeLessThan(4200)
      }
    }
  })
  it('rejects root-cause leaks, invented details and false "it works"', () => {
    expect(leaks('I think the print spooler died', ['spooler'])).toMatch(/spooler/)
    expect(leaks('Is it the spooler?', ['spooler'], 'have you heard of the spooler')).toBeNull()
    expect(leaks('As an AI I cannot', [])).toMatch(/character/)
    expect(inventsDetails('My IP is 10.1.2.3', 'nothing')).toMatch(/invented/)
    expect(inventsDetails('I am on PC-1004', 'sticker PC-1004')).toBeNull()
    expect(falseClaim('Great, it is working now!', 'broken', 'not_mentioned')).toMatch(/not/)
    expect(falseClaim('Still not working, sorry.', 'broken', 'no')).toBeNull()
    expect(falseClaim('No, same.', 'broken', 'yes')).toMatch(/not/)
    expect(falseClaim('It works!', 'working', 'yes')).toBeNull()
  })
  it('uses AI wording, replies and grades, and shows a live count', async () => {
    const p = new Scripted(r => {
      if (r.kind === 'wording') { const o = r.offline as { tickets: { ref: string; shortDescription: string; body: string; voice: string }[] }; return JSON.stringify({ tickets: o.tickets.map(t => ({ ...t, voice: 'dry and tired', body: `Ugh. ${t.body}` })) }) }
      if (r.kind === 'reply') return JSON.stringify({ reply: `Right. ${(r.offline as { reply: string }).reply}`, saysWorking: (r.offline as { saysWorking: string }).saysWorking, mood: 'same' })
      return JSON.stringify(r.offline)
    })
    const a = make(p)
    a.db.saveSettings({ ...a.db.settings(), aiEnabled: true })
    await a.session.startShift(config({ only: ['t1-spooler-stopped'], interruptions: 'none', useAi: true, aiCap: 10, seed: 'ai1' }))
    await settle()
    const st = a.session.state!
    S.advance(st, 2)
    const t = st.tickets[0]
    expect(t.journal[0].text).toMatch(/^Ugh\. /)
    await x(a.session, { type: 'say', ticket: t.id, text: 'What does the message say?' })
    await settle()
    S.advance(st, 8)
    expect(t.journal.at(-1)!.text).toMatch(/^Right\. /)
    await x(a.session, { type: 'say', ticket: t.id, text: 'Is it working now?' })
    await settle(); S.advance(st, 8)
    expect(t.journal.at(-1)!.text).toContain('printer list is still empty')
    expect(a.session.ai.status().calls).toBe(3)
    S.toolAct(st, 'svc.start', { device: st.instances[0].b.d, name: 'Spooler' })
    await x(a.session, { type: 'ticket.update', ticket: t.id, patch: { category: 'Printing', impact: 3, urgency: 3 } })
    await x(a.session, { type: 'ticket.resolve', ticket: t.id, code: 'Fixed', cause: 'prn-spooler', notes: 'Started the spooler service because it had stopped. User confirmed it works.' })
    await settle()
    expect(st.grades[t.id].source).toBe('ai')
    expect(a.session.ai.status().calls).toBe(4)
    end(a)
  })
  it('a lying AI is overruled by code', async () => {
    const p = new Scripted(r => (r.kind === 'reply' ? JSON.stringify({ reply: 'Yes! Everything is working now, it was the spooler.', saysWorking: 'yes', mood: 'calmer' }) : JSON.stringify(r.offline)))
    const a = make(p)
    a.db.saveSettings({ ...a.db.settings(), aiEnabled: true })
    await a.session.startShift(config({ only: ['t1-spooler-stopped'], interruptions: 'none', useAi: true, aiCap: 20, seed: 'ai2' }))
    await settle()
    const st = a.session.state!
    S.advance(st, 2)
    const t = st.tickets[0]
    await x(a.session, { type: 'say', ticket: t.id, text: 'Could you try it again now?' })
    await settle(); S.advance(st, 8)
    expect(t.journal.at(-1)!.text).not.toMatch(/spooler|working now/i)
    expect(t.userConfirmed).toBeNull()
    end(a)
  })
  it('grading rejects invented quotes and falls back to the offline rubric', async () => {
    const p = new Scripted(r => { if (r.kind !== 'grade') return JSON.stringify(r.offline); const o = r.offline as { communication: { criterion: string }[]; documentation: { criterion: string }[] }; const mk = (l: { criterion: string }[]) => l.map(c => ({ criterion: c.criterion, score: 4, quote: 'You were wonderful throughout', comment: 'Great' })); return JSON.stringify({ communication: mk(o.communication), documentation: mk(o.documentation) }) })
    const ai = new AiService(p)
    await ai.startShift(true, 9)
    const c = scene('t1-account-locked')
    const r = await ai.run(gradeRequest(c.t))
    expect(r.source).toBe('offline')
    expect(p.seen).toHaveLength(2)
  })
  it('AI stays silent in an offline shift even when the connection is on', async () => {
    const p = echo()
    const a = make(p)
    a.db.saveSettings({ ...a.db.settings(), aiEnabled: true })
    await a.session.startShift(demoConfig())
    await settle()
    const st = a.session.state!
    S.advance(st, 2)
    await x(a.session, { type: 'say', ticket: st.tickets[0].id, text: 'When did it start?' })
    await settle()
    expect(p.seen).toHaveLength(0)
    end(a)
  })
})

describe('HTTP', () => {
  const up = async (lan = false) => {
    const { db, session } = make()
    await session.startShift(demoConfig())
    const { server, pairingCode } = buildServer({ session, clientDir: resolve('client'), lan, port: 0 })
    await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
    const port = (server.address() as AddressInfo).port
    const call = (path: string, o: { method?: string; headers?: Record<string, string>; body?: string; from?: string } = {}) => new Promise<{ status: number; body: string; headers: Record<string, unknown> }>((ok, no) => { const r = request({ host: '127.0.0.1', port, path, method: o.method ?? 'GET', headers: { Host: `127.0.0.1:${port}`, ...o.headers }, localAddress: o.from }, res => { let b = ''; res.on('data', d => { b += d }); res.on('end', () => ok({ status: res.statusCode!, body: b, headers: res.headers })) }); r.on('error', no); r.end(o.body) })
    const post = (path: string, body: unknown, headers: Record<string, string> = {}) => call(path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) })
    return { call, post, port, pairingCode, session, stop: async () => { server.closeAllConnections(); await new Promise(r => server.close(r)); session.stop(); db.close() } }
  }
  it('serves the desk and validates every command', async () => {
    const h = await up()
    expect((await h.call('/api/view')).status).toBe(200)
    expect((await h.post('/api/cmd', { type: 'clock', running: true })).status).toBe(200)
    for (const bad of [{ type: 'nope' }, { type: 'clock', speed: 1e9 }, { type: 'tool.act', action: 'x', params: { a: { b: 1 } } }, [], 'null', '{', { type: 'term', line: 'x'.repeat(600), on: 'a' }]) expect((await h.post('/api/cmd', bad)).status, JSON.stringify(bad)).toBe(400)
    expect((await h.post('/api/cmd', { type: 'focus', ticket: 'INC0' })).status).toBe(409)
    expect((await h.post('/api/cmd', 'x'.repeat(70000))).status).toBe(413)
    expect((await h.post('/api/shift', { jobType: 'mars' })).status).toBe(400)
    expect((await h.call('/api/nothing')).status).toBe(404)
    await h.stop()
  })
  it('blocks DNS rebinding, cross-site posts, plain forms and path traversal', async () => {
    const h = await up()
    expect((await h.call('/api/view', { headers: { Host: 'evil.example' } })).status).toBe(403)
    expect((await h.post('/api/cmd', { type: 'clock', running: true }, { Origin: 'http://evil.example' })).status).toBe(403)
    expect((await h.call('/api/cmd', { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: '{}' })).status).toBe(415)
    for (const p of ['/../package.json', '/..%2fpackage.json', '/%2e%2e/%2e%2e/windows/win.ini', '/..\\package.json']) { const r = await h.call(p); expect(r.body.includes('"name": "ticketlab"'), p).toBe(false) }
    await h.stop()
  })
  it('settings cannot switch AI on and have no key field', async () => {
    const h = await up()
    const r = JSON.parse((await h.post('/api/settings', { aiEnabled: true, apiKey: 'sk-x', theme: 'dark' })).body)
    expect(r.settings.aiEnabled).toBe(false)
    expect(r.settings).not.toHaveProperty('apiKey')
    expect(r.settings.theme).toBe('dark')
    expect((await h.post('/api/settings', { aiModel: 'x; rm -rf' })).status).toBe(400)
    await h.stop()
  })
  it('LAN devices must pair, and guessing is limited', async () => {
    const h = await up(true)
    // Loopback is trusted, so exercise the pairing endpoint itself.
    expect(h.pairingCode).toMatch(/^\d{6}$/)
    const wrong = h.pairingCode === '000000' ? '111111' : '000000'
    for (let i = 0; i < 5; i++) expect((await h.post('/api/pair', { code: wrong })).status).toBe(401)
    expect((await h.post('/api/pair', { code: h.pairingCode })).status).toBe(429)
    await h.stop()
    // parallel guesses cannot slip past the counter
    const q = await up(true)
    const burst = await Promise.all(Array.from({ length: 40 }, () => q.post('/api/pair', { code: wrong === q.pairingCode ? '222222' : wrong })))
    expect(burst.filter(r => r.status === 401).length).toBe(5)
    await q.stop()
    const k = await up(true)
    const ok = await k.post('/api/pair', { code: k.pairingCode })
    expect(ok.status).toBe(200)
    expect(String(ok.headers['set-cookie'])).toMatch(/tl_pair=[a-f0-9]{48}; HttpOnly; SameSite=Strict/)
    await k.stop()
  })
  it('another device sees nothing until it pairs, and nothing at all when LAN mode is off', async () => {
    // 127.0.0.2 is not the trusted loopback address, so it stands in for a device on the network.
    const from = '127.0.0.2', json = { 'Content-Type': 'application/json' }
    const off = await up(false)
    expect((await off.call('/api/view', { from })).status).toBe(403)
    expect((await off.call('/', { from })).status).toBe(403)
    await off.stop()
    const h = await up(true)
    for (const p of ['/api/view', '/api/meta', '/api/events', '/api/portfolio', '/api/debrief']) expect((await h.call(p, { from })).status, p).toBe(401)
    expect((await h.call('/api/cmd', { from, method: 'POST', headers: json, body: '{"type":"shift.end"}' })).status).toBe(401)
    expect((await h.call('/api/ai', { from, method: 'POST', headers: json, body: '{"action":"enable"}' })).status).toBe(401)
    expect(JSON.parse((await h.call('/api/hello', { from })).body)).toEqual({ paired: false })
    const ok = await h.call('/api/pair', { from, method: 'POST', headers: json, body: JSON.stringify({ code: h.pairingCode }) })
    const Cookie = String(ok.headers['set-cookie']).split(';')[0]
    expect((await h.call('/api/view', { from, headers: { Cookie } })).status).toBe(200)
    expect((await h.call('/api/view', { from, headers: { Cookie: 'tl_pair=' + 'a'.repeat(48) } })).status).toBe(401)
    await h.stop()
  })
  it('shift configuration is strict', () => {
    expect(ShiftConfig.safeParse(config()).success).toBe(true)
    for (const bad of [{ seed: '<x>' }, { seed: '' }, { volume: 0 }, { volume: 99 }, { tier: '4' }, { aiCap: -1 }, { aiCap: 9999 }, { focus: ['x'] }]) expect(ShiftConfig.safeParse({ ...config(), ...bad }).success, JSON.stringify(bad)).toBe(false)
  })
})
