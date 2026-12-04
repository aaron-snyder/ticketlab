import { randomUUID } from 'node:crypto'
import type { Cmd, Settings, ShiftConfig } from '../shared/schemas'
import { CAUSES } from '../engine/causes'
import { KB } from '../engine/kb'
import { debrief, freezeReview, offlineGrade } from '../engine/score'
import * as S from '../engine/shift'
import { slaFor } from '../engine/sla'
import { TEMPLATES, templateById } from '../engine/templates'
import { ADMIN, COMMANDS } from '../engine/terminal'
import type { ArrivalSpec, ShiftState, Ticket } from '../engine/types'
import { clock, TOOLS } from '../engine/views'
import { person } from '../engine/world'
import type { AiService } from './ai/service'
import { gradeRequest, pingRequest, replyRequest, wordingRequest } from './ai/prompts'
import type { Db } from './db'
import { demoConfig } from './demo'

export interface SessionOptions { autosaveMs?: number; tickMs?: number; now?: () => number }

/** The single owner of the running shift. Everything the browser sees comes from `view()`. */
export class Session {
  state: ShiftState | null = null
  rev = 0
  private last = ''
  private timer: NodeJS.Timeout | null = null
  private saveTimer: NodeJS.Timeout | null = null
  private lastTick = 0
  private lastSeen = 0
  private prep: 'idle' | 'working' | 'done' = 'idle'
  private listeners = new Set<(e: { rev: number; now: number; running: boolean }) => void>()

  constructor(readonly db: Db, readonly ai: AiService, private readonly opts: SessionOptions = {}) { }

  // ---------- lifecycle ----------
  async boot() {
    const s = this.db.activeShift()
    if (s) {
      s.running = false
      this.state = s
      const set = this.db.settings()
      this.ai.model = set.aiModel
      await this.ai.startShift(set.aiEnabled, s.config.aiCap, s.ai.calls, s.ai.limited)
    } else if (!this.db.anyShift()) await this.startShift(demoConfig())
    else { const set = this.db.settings(); this.ai.model = set.aiModel; await this.ai.startShift(set.aiEnabled, set.aiCap) }
    this.start()
  }
  start() {
    if (this.timer) return
    this.lastTick = Date.now()
    this.timer = setInterval(() => this.tick(), this.opts.tickMs ?? 250)
  }
  stop() {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    this.ai.cancelAll()
    this.flush()
    this.stopped = true
    if (this.saveTimer) clearTimeout(this.saveTimer)
  }
  private stopped = false
  on(fn: (e: { rev: number; now: number; running: boolean }) => void) { this.listeners.add(fn); this.lastSeen = Date.now(); return () => { this.listeners.delete(fn); this.lastSeen = Date.now() } }

  private tick() {
    const t = Date.now(), dt = Math.min(2000, t - this.lastTick)
    this.lastTick = t
    const s = this.state
    if (!s || s.ended) return
    if (s.running) {
      // Nobody watching for a while: pause so the day does not run without the player.
      if (!this.listeners.size && t - this.lastSeen > 30000) { s.running = false; this.touch(); return }
      S.advance(s, (dt / 60000) * s.speed)
      this.grades()
    }
    this.emit()
  }

  /** Bumps the revision only when the projection changed. */
  emit(force = false) {
    const s = this.state
    const v = s ? this.view() : null
    const sig = v ? JSON.stringify({ ...v, now: 0, tickets: v.tickets.map(t => ({ ...t, sla: t.sla.resolveMet, age: 0 })) }) + JSON.stringify(this.ai.status()) : JSON.stringify(this.ai.status())
    if (force || sig !== this.last) { this.last = sig; this.rev++ }
    for (const f of this.listeners) f({ rev: this.rev, now: s?.now ?? 0, running: !!s?.running })
    if (s?.running) this.scheduleSave(5000)
  }
  touch() { this.emit(true); this.scheduleSave(this.opts.autosaveMs ?? 300) }
  private scheduleSave(ms: number) { if (!this.saveTimer && !this.stopped) this.saveTimer = setTimeout(() => this.flush(), ms) }
  flush() {
    if (this.saveTimer) clearTimeout(this.saveTimer)
    this.saveTimer = null
    if (this.stopped) return
    const s = this.state
    if (s && !s.ended) { s.ai.calls = this.ai.calls; s.ai.limited = this.ai.limited; this.db.saveShift(s, 'active') }
  }

  async startShift(config: ShiftConfig) {
    if (this.state && !this.state.ended) { this.state.running = false; this.db.saveShift(this.state, 'abandoned') }
    this.ai.cancelAll()
    const set = this.db.settings()
    this.ai.model = set.aiModel
    const id = randomUUID()
    this.state = S.createShift(id, config, this.db.memory(siteKey(config)))
    await this.ai.startShift(set.aiEnabled, config.aiCap)
    this.state.ai.on = this.aiOn
    this.state.ai.note = this.ai.status().note
    this.db.saveShift(this.state, 'active')
    this.prep = 'idle'
    void this.pregenerate()
    this.touch()
    return id
  }

  /** Writes ticket wording ahead of arrival, a few per call, so waiting is never visible. */
  private async pregenerate() {
    const s = this.state
    if (!s || !this.aiOn) { this.prep = 'done'; return }
    this.prep = 'working'
    const todo: { inst: string; spec: ArrivalSpec }[] = []
    for (const e of s.schedule) if (e.type === 'arrive' && e.ticket.role === 'primary' && !s.wording[e.ticket.id]) todo.push({ inst: e.inst, spec: e.ticket })
    const groups: (typeof todo)[] = []
    for (let i = 0; i < todo.length; i += 4) groups.push(todo.slice(i, i + 4))
    await Promise.all(groups.map(async g => {
      const r = await this.ai.run(wordingRequest(s, g))
      if (r.source === 'ai' && this.state === s) for (const t of r.value.tickets) s.wording[t.ref] = { voice: t.voice, short: t.shortDescription, body: t.body }
      this.touch()
    }))
    this.prep = 'done'
    this.touch()
  }

  // ---------- grading ----------
  private grading = new Set<string>()
  /** Grades a primary ticket once it is done. Offline heuristic first, replaced if AI answers. */
  private grades() {
    const s = this.state
    if (!s) return
    for (const t of s.tickets) {
      if (t.role !== 'primary') continue
      const done = ['resolved', 'closed'].includes(t.state) || (t.state === 'escalated' && t.escalation?.status === 'accepted')
      if (!done) { if (s.grades[t.id]) delete s.grades[t.id]; continue }
      if (s.grades[t.id] || this.grading.has(t.id)) continue
      s.grades[t.id] = offlineGrade(t)
      if (!this.aiOn) continue
      this.grading.add(t.id)
      void this.ai.run(gradeRequest(t)).then(r => {
        if (r.source === 'ai' && this.state === s && s.grades[t.id]) { s.grades[t.id] = { source: 'ai', ...r.value }; if (s.ended) this.finish(s, false) }
      }).finally(() => { this.grading.delete(t.id); this.touch() })
    }
  }

  /** AI speaks only in shifts that asked for it. */
  private get aiOn() { return !!this.state?.config.useAi && this.ai.on }

  private finish(s: ShiftState, first = true) {
    const d = debrief(s)
    this.db.addResults(s.id, d.tickets, first)
    s.ai.calls = this.ai.calls
    this.db.saveShift(s, 'ended', JSON.stringify({ technical: d.technical, communication: d.communication, documentation: d.documentation, overall: d.overall, correct: d.correct, total: d.total, org: s.world.org.name, tier: s.config.tier, mode: s.config.mode }))
  }

  endShift() {
    const s = this.state
    if (!s || s.ended) return
    this.grades()
    S.endShift(s)
    this.finish(s)
    const mem = { ...s.memory }
    for (const t of s.tickets) {
      if (t.role !== 'primary' || !t.instId) continue
      const tp = templateById(S.instOf(s, t)!.tpl)
      if (tp.deny) continue
      const good = t.moodTrack[t.moodTrack.length - 1] >= t.moodTrack[0] && ['resolved', 'closed', 'escalated'].includes(t.state)
      const prev = mem[t.personId] ?? { tickets: 0, good: 0, bad: 0, last: '' }
      mem[t.personId] = { tickets: prev.tickets + 1, good: prev.good + (good ? 1 : 0), bad: prev.bad + (good ? 0 : 1), last: REMEMBER[tp.category] }
    }
    this.db.saveMemory(siteKey(s.config), mem)
    this.touch()
  }

  // ---------- commands ----------
  async exec(c: Cmd): Promise<unknown> {
    const s = this.state
    if (!s) throw new S.ShiftError('No shift is running.')
    if (s.ended && !['tool.view', 'kb.read', 'focus'].includes(c.type)) throw new S.ShiftError('This shift has ended.')
    let out: unknown = null
    switch (c.type) {
      case 'clock': if (c.running !== undefined) { s.running = c.running; this.lastTick = Date.now() } if (c.speed !== undefined) s.speed = c.speed; break
      case 'clock.skip': S.skip(s, c.minutes); break
      case 'shift.end': this.endShift(); break
      case 'shift.abandon': s.running = false; s.ended = true; this.db.saveShift(s, 'abandoned'); this.state = null; this.ai.cancelAll(); break
      case 'focus': S.setFocus(s, c.ticket); break
      case 'ticket.update': S.updateTicket(s, c.ticket, c.patch); break
      case 'ticket.note': this.speak(s, c.ticket, c.text, () => S.note(s, c.ticket, c.text, c.kind)); break
      case 'say': this.speak(s, c.ticket, c.text, () => S.say(s, c.ticket, c.text)); break
      case 'ticket.resolve': if (!Object.hasOwn(CAUSES, c.cause)) throw new S.ShiftError('Pick a cause code.'); S.resolve(s, c.ticket, c.code, c.cause, c.notes); break
      case 'ticket.escalate': if (!Object.hasOwn(CAUSES, c.cause)) throw new S.ShiftError('Pick a cause code.'); S.escalate(s, c.ticket, c.team, c.cause, c.notes); break
      case 'ticket.reopen': S.reopen(s, c.ticket); break
      case 'ticket.close': S.closeTicket(s, c.ticket); break
      case 'ticket.link': S.link(s, c.ticket, c.to, c.rel); break
      case 'ticket.unlink': S.unlink(s, c.ticket); break
      case 'ticket.kb': { const t = S.ticketById(s, c.ticket); if (!KB.some(k => k.id === c.kb)) throw new S.ShiftError('No such article.'); if (!t.kb.includes(c.kb)) t.kb.push(c.kb); break }
      case 'problem.create': out = S.createProblem(s, c.ticket, c.title); break
      case 'verify': S.verify(s, c.ticket, c.method); S.advance(s, 0.0001); break
      case 'approval': S.requestApproval(s, c.ticket, c.kind, c.reason); break
      case 'security.report': S.reportSecurity(s, c.ticket, c.notes); break
      case 'hardware.dispatch': S.dispatch(s, c.ticket, c.device, c.part); S.advance(s, 0.0001); break
      case 'call': S.callAction(s, c.call, c.action); break
      case 'ping.reply': S.replyPing(s, c.ping, c.text); break
      case 'hint': out = S.hint(s, c.ticket); break
      case 'tool.view': return S.viewTool(s, c.tool, c.sel, c.tab)
      case 'tool.act': out = S.toolAct(s, c.action, c.params); break
      case 'term': out = S.term(s, c.line, c.on); break
      case 'kb.read': S.readKb(s, c.kb); break
      case 'pin': S.note(s, c.ticket, `Evidence:\n${c.text}`, 'work'); break
    }
    this.grades()
    this.touch()
    return out
  }

  /** Code decides the reply first. With AI on, the words are swapped before it is delivered. */
  private speak(s: ShiftState, id: string, text: string, go: () => S.SayResult | null) {
    const r = go()
    if (!r?.replyId || !this.aiOn) return
    const t = S.ticketById(s, id)
    const req = replyRequest(s, t, text, r)
    if (t.live) S.holdReply(s, r.replyId, Math.max(1, s.speed * 0.8))
    void this.ai.run(req).then(x => { if (this.state === s) { if (x.source === 'ai' || t.live) S.replaceReply(s, r.replyId!, x.value.reply, t.live); if (t.live) S.advance(s, 0); this.touch() } })
  }

  async testAi() { const r = await this.ai.run(pingRequest()); return { ok: r.source === 'ai' && r.value.ok, message: r.source === 'ai' ? r.value.message : r.note } }

  // ---------- projection ----------
  view() {
    const s = this.state!
    const org = s.world.org
    const reviewable = (t: Ticket) => t.role === 'primary' && (s.ended || (s.config.mode === 'practice' && (((t.state === 'resolved' || t.state === 'closed') && !s.schedule.some(e => e.type === 'reopen' && e.ticket === t.id)) || (t.state === 'escalated' && t.escalation?.status === 'accepted'))))
    const tickets = s.tickets.map(t => {
      const ringing = s.calls.some(c => c.ticket === t.id && c.state === 'ringing')
      const p = person(s.world, t.personId)
      const pr = S.prio(t)
      const sla = slaFor(t, pr ?? 3, org, s.now)
      const m = s.memory[t.personId]
      const hidden = ringing && t.channel === 'phone'
      return {
        id: t.id, kind: t.kind, channel: t.channel, short: ringing ? (t.channel === 'phone' ? 'Incoming call' : 'Someone at your desk') : t.short, caller: hidden ? t.callerNumber : t.callerName, callerNumber: t.callerNumber,
        person: hidden ? null : { id: p.id, name: p.name, sam: p.sam, title: p.title, dept: p.dept, client: p.client ?? null, location: p.location, device: p.device, ext: p.ext, vip: p.vip, history: m ? `${m.tickets} earlier contact(s)` : 'First contact' },
        category: t.category, impact: t.impact, urgency: t.urgency, priority: pr, state: t.state, assigned: t.assigned, device: t.device, opened: t.opened, openedText: clock(t.opened), age: Math.floor(s.now - t.opened),
        sla: { responseLeft: Math.round(sla.responseLeft), resolveLeft: Math.round(sla.resolveLeft), responseMet: sla.responseMet, resolveMet: sla.resolveMet, paused: sla.paused, provisional: pr === null },
        journal: ringing ? [] : t.journal.map(j => ({ t: clock(j.t), by: j.by, name: j.name, kind: j.kind, text: j.text })),
        problemId: t.problemId, duplicateOf: t.duplicateOf, kb: t.kb, reopens: t.reopens, resolution: t.resolution, escalation: t.escalation ? { team: t.escalation.team, status: t.escalation.status } : null,
        identity: t.identity ? { method: t.identity.method, ok: t.identity.ok } : null, approvals: t.approvals.map(a => ({ kind: a.kind, status: a.status, by: a.by })), consent: t.consent, live: t.live, ringing, typing: t.typing,
        mood: t.mood, hintsUsed: t.hintsUsed, unread: t.opened1st === null, reported: t.securityReported !== null, confirmed: t.userConfirmed !== null, locked: t.reviewed, reviewable: reviewable(t),
      }
    })
    return {
      id: s.id, now: s.now, clock: clock(s.now), start: s.start, end: s.end, running: s.running, speed: s.speed, ended: s.ended, overtime: s.now > s.end, focus: s.focus, tier: s.tier, hands: s.hands,
      config: { jobType: s.config.jobType, tier: s.config.tier, mode: s.config.mode, seed: s.config.seed, site: s.config.site, difficulty: s.config.difficulty, demo: !!s.config.demo, useAi: s.config.useAi, lengthMin: s.config.lengthMin },
      org: { name: org.name, domain: org.domain, netbios: org.netbios, lob: org.lob, note: org.note, policies: org.policies, userWord: org.userWord, clients: org.clients ?? null }, prep: this.prep,
      tickets, problems: s.problems.map(p => ({ id: p.id, title: p.title, tickets: p.ticketIds })),
      calls: s.calls.filter(c => c.state === 'ringing' || c.state === 'active').map(c => ({ id: c.id, ticket: c.ticket, kind: c.kind, state: c.state, who: c.kind === 'phone' && c.state === 'ringing' ? S.ticketById(s, c.ticket).callerNumber : S.ticketById(s, c.ticket).callerName, left: Math.max(0, Math.round((c.due - s.now) * 10) / 10) })),
      pings: s.pings.map(p => ({ id: p.id, from: p.from, text: p.text, reply: p.reply, t: clock(p.t), late: p.repliedAt === -1 })),
      toasts: s.toasts.slice(-8), consequences: s.config.mode === 'practice' || s.ended ? s.consequences.map(x => ({ t: clock(x.t), text: x.text, sev: x.sev, ticket: x.ticket })) : [],
      moreToCome: s.schedule.some(e => e.type === 'arrive'), kbRead: s.kbRead.map(k => k.id),
    }
  }
  review(id: string) {
    const s = this.state
    if (!s) return null
    const v = this.view().tickets.find(t => t.id === id)
    if (!v?.reviewable) return null
    const r = freezeReview(s, id)
    this.scheduleSave(300)
    return r
  }
  debrief() { return this.state?.ended ? debrief(this.state) : null }
  static meta() {
    return {
      causes: CAUSES, tools: TOOLS, commands: COMMANDS, admin: ADMIN, kb: KB,
      templates: TEMPLATES.map(t => ({ id: t.id, title: t.title, tier: t.tier, aplus: t.aplus, skills: t.skills, topics: t.topics })),
    }
  }
}

const REMEMBER: Record<string, string> = { 'Accounts & Access': 'my account', Hardware: 'my computer', Printing: 'printing', Network: 'my connection', Software: 'that software problem', 'Email & Collaboration': 'my email', Security: 'that security scare', 'Servers & Infrastructure': 'that outage', 'Backup & Recovery': 'those files', Mobile: 'my laptop' }
export const siteKey = (c: ShiftConfig) => `${c.jobType}:${c.custom?.orgName ?? ''}:${c.site}`

export type ShiftView = ReturnType<Session['view']>
export type Meta = ReturnType<typeof Session.meta>
export type { Settings }
export { demoConfig }
