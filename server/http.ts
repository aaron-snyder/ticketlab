import { randomBytes, randomInt, timingSafeEqual } from 'node:crypto'
import { createReadStream, existsSync, statSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { networkInterfaces } from 'node:os'
import { extname, join, normalize, sep } from 'node:path'
import { z } from 'zod'
import { ShiftError } from '../engine/shift'
import { Cmd, Settings, ShiftConfig } from '../shared/schemas'
import { learn } from './learn'
import { portfolio } from './portfolio'
import { demoConfig, Session } from './session'

export interface HttpOptions { session: Session; clientDir: string; lan: boolean; port: number }
const MIME: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json', '.woff2': 'font/woff2' }

export function lanAddresses(): string[] {
  return Object.values(networkInterfaces()).flatMap(l => l ?? []).filter(a => a.family === 'IPv4' && !a.internal).map(a => a.address)
}
const loopback = (a = '') => a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1'

class HttpError extends Error { constructor(readonly status: number, msg: string) { super(msg) } }

export function buildServer(o: HttpOptions): { server: Server; pairingCode: string } {
  const { session } = o
  const pairingCode = String(randomInt(0, 1_000_000)).padStart(6, '0')
  const tokens = new Set<string>()
  let wrongTotal = 0
  const tries = new Map<string, { n: number; until: number }>()
  const allowedHosts = new Set(['127.0.0.1', 'localhost', '[::1]', ...(o.lan ? lanAddresses() : [])])

  const send = (res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) => {
    const text = JSON.stringify(body)
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers })
    res.end(text)
  }
  const body = async (req: IncomingMessage): Promise<unknown> => {
    if (!/^application\/json\b/.test(req.headers['content-type'] ?? '')) throw new HttpError(415, 'Send JSON.')
    const chunks: Buffer[] = []
    let n = 0
    for await (const c of req) { n += (c as Buffer).length; if (n > 64_000) throw new HttpError(413, 'Too large.'); chunks.push(c as Buffer) }
    try { return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') } catch { throw new HttpError(400, 'Not valid JSON.') }
  }
  const parse = <T>(schema: z.ZodType<T>, v: unknown): T => {
    const p = schema.safeParse(v)
    if (!p.success) throw new HttpError(400, p.error.issues.slice(0, 2).map(i => `${i.path.join('.') || 'request'}: ${i.message}`).join('; '))
    return p.data
  }
  const cookie = (req: IncomingMessage) => /(?:^|;\s*)tl_pair=([a-f0-9]{48})/.exec(req.headers.cookie ?? '')?.[1]

  async function handle(req: IncomingMessage, res: ServerResponse) {
    const host = (req.headers.host ?? '').replace(/:\d+$/, '')
    if (!allowedHosts.has(host)) throw new HttpError(403, 'Unknown host.')
    const local = loopback(req.socket.remoteAddress)
    if (!local && !o.lan) throw new HttpError(403, 'LAN mode is off.')
    const url = new URL(req.url ?? '/', 'http://x')
    const path = url.pathname
    const post = req.method === 'POST'
    if (post) {
      const origin = req.headers.origin
      if (origin && new URL(origin).host !== req.headers.host) throw new HttpError(403, 'Wrong origin.')
    }
    const paired = local || (() => { const c = cookie(req); return !!c && tokens.has(c) })()

    if (path === '/api/pair' && post) {
      const { code } = parse(z.object({ code: z.string().regex(/^\d{6}$/, 'Enter the 6 digit code.') }), await body(req))
      // Everything below is synchronous, so parallel guesses are counted one by one.
      const ip = req.socket.remoteAddress ?? ''
      const rec = tries.get(ip) ?? { n: 0, until: 0 }
      if (rec.until > Date.now() || wrongTotal >= 50) throw new HttpError(429, wrongTotal >= 50 ? 'Pairing is closed after too many wrong codes. Restart TicketLab.' : 'Too many tries. Wait a minute.')
      if (!timingSafeEqual(Buffer.from(code), Buffer.from(pairingCode))) {
        rec.n++
        wrongTotal++
        if (rec.n >= 5) { rec.n = 0; rec.until = Date.now() + 60_000 }
        tries.set(ip, rec)
        throw new HttpError(401, 'That code is not right.')
      }
      const t = randomBytes(24).toString('hex')
      tokens.add(t)
      tries.delete(ip)
      return send(res, 200, { ok: true }, { 'Set-Cookie': `tl_pair=${t}; HttpOnly; SameSite=Strict; Path=/; Max-Age=86400` })
    }
    if (path === '/api/hello') return send(res, 200, { paired })
    if (path.startsWith('/api/') && !paired) throw new HttpError(401, 'Pair this device first.')

    if (path === '/api/events') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' })
      let last = 0
      const push = (e: { rev: number; now: number; running: boolean }, force = false) => { const t = Date.now(); if (!force && e.rev === lastRev && t - last < 900) return; last = t; lastRev = e.rev; res.write(`data: ${JSON.stringify(e)}\n\n`) }
      let lastRev = -1
      const off = session.on(e => push(e))
      push({ rev: session.rev, now: session.state?.now ?? 0, running: !!session.state?.running }, true)
      req.on('close', off)
      return
    }
    if (path === '/api/view') return send(res, 200, { rev: session.rev, shift: session.state ? session.view() : null, ai: session.ai.status(), settings: session.db.settings() })
    if (path === '/api/meta') return send(res, 200, Session.meta())
    if (path === '/api/cmd' && post) {
      const c = parse(Cmd, await body(req))
      return send(res, 200, { ok: true, result: await session.exec(c) })
    }
    if (path === '/api/shift' && post) return send(res, 200, { ok: true, id: await session.startShift(parse(ShiftConfig, await body(req))) })
    if (path === '/api/demo' && post) return send(res, 200, { ok: true, id: await session.startShift(demoConfig()) })
    if (path === '/api/review') return send(res, 200, { review: session.review(url.searchParams.get('ticket') ?? '') })
    if (path === '/api/debrief') return send(res, 200, { debrief: session.debrief() })
    if (path === '/api/settings' && post) {
      const cur = session.db.settings()
      const raw = await body(req)
      const next = parse(Settings, { ...cur, ...(raw && typeof raw === 'object' ? raw : {}) })
      session.db.saveSettings({ ...next, aiEnabled: cur.aiEnabled })
      session.ai.model = next.aiModel
      session.touch()
      return send(res, 200, { ok: true, settings: session.db.settings() })
    }
    if (path === '/api/ai' && post) {
      const { action } = parse(z.object({ action: z.enum(['enable', 'disable', 'check', 'test']) }), await body(req))
      const save = (on: boolean) => session.db.saveSettings({ ...session.db.settings(), aiEnabled: on })
      if (action === 'check') { await session.ai.checkLogin(); return send(res, 200, { ok: true, ai: session.ai.status() }) }
      if (action === 'test') { const r = await session.testAi(); return send(res, 200, { ...r, ai: session.ai.status() }) }
      const st = await session.ai.enable(action === 'enable')
      save(st.enabled)
      session.touch()
      return send(res, 200, { ok: st.enabled === (action === 'enable'), ai: session.ai.status() })
    }
    if (path === '/api/models') return send(res, 200, { models: await session.ai.models() })
    if (path === '/api/learn') return send(res, 200, learn(session.db))
    if (path === '/api/portfolio') {
      const html = portfolio(session.db)
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Disposition': 'attachment; filename="ticketlab-portfolio-simulated-practice.html"', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' })
      return res.end(html)
    }
    if (path.startsWith('/api/')) throw new HttpError(404, 'Not found.')

    // static
    if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'Method not allowed.')
    const rel = normalize(decodeURIComponent(path)).replace(/^([/\\])+/, '')
    let file = join(o.clientDir, rel || 'index.html')
    if (!file.startsWith(o.clientDir + sep) && file !== o.clientDir) throw new HttpError(403, 'No.')
    if (!existsSync(file) || !statSync(file).isFile()) { if (extname(rel)) throw new HttpError(404, 'Not found.'); file = join(o.clientDir, 'index.html') }
    res.writeHead(200, {
      'Content-Type': MIME[extname(file)] ?? 'application/octet-stream', 'Cache-Control': file.includes(`${sep}assets${sep}`) ? 'public, max-age=31536000, immutable' : 'no-cache', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    })
    createReadStream(file).pipe(res)
  }

  const server = createServer((req, res) => {
    handle(req, res).catch(e => {
      if (res.headersSent) return res.end()
      if (e instanceof HttpError) return send(res, e.status, { error: e.message })
      if (e instanceof ShiftError) return send(res, 409, { error: e.message })
      console.error(e)
      send(res, 500, { error: 'Something went wrong in TicketLab. The shift is still saved.' })
    })
  })
  server.requestTimeout = 0
  return { server, pairingCode }
}
