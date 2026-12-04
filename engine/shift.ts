import { priorityOf, type Channel, type ShiftConfig, type Team, type Tier } from '../shared/schemas'
import { act, type Params } from './actions'
import { intentOf, openingLine, respond } from './people'
import { plan } from './plan'
import { slaFor } from './sla'
import { templateById } from './templates'
import { runTerminal, type TermResult } from './terminal'
import type { ArrivalSpec, Ctx, Device, Instance, JournalEntry, Sched, ShiftState, Template, Ticket } from './types'
import { buildView, clock } from './views'
import { generateWorld, hrLead, person } from './world'

export class ShiftError extends Error {}
const bad = (m: string): never => { throw new ShiftError(m) }

export const START = 8 * 60

export function createShift(id: string, config: ShiftConfig, memory: ShiftState['memory'] = {}): ShiftState {
  const tier: Tier = config.tier === 'mixed' ? 3 : (Number(config.tier) as Tier)
  const world = generateWorld(config.jobType, config.site, config.seed, START, config.custom)
  const s: ShiftState = {
    id, config, tier, world, now: START, start: START, end: START + config.lengthMin, running: false, speed: config.speed, ended: false,
    schedule: [], instances: [], tickets: [], problems: [], pings: [], calls: [], audit: [], facts: {}, consequences: [], focus: null, kbRead: [], seq: 0,
    toasts: [], ai: { calls: 0, on: false, note: '' }, memory, hands: [], skipMin: 0, wording: {}, grades: {}, frozen: {}, planNote: '',
  }
  plan(s)
  return s
}

// ---------- context ----------
export function ctx(s: ShiftState, inst: Instance): Ctx {
  return { w: s.world, b: inst.b, p: person(s.world, inst.b.p), d: s.world.devices[inst.b.d], org: s.world.org, now: s.now, s, inst }
}
export const instOf = (s: ShiftState, t: Ticket) => (t.instId ? s.instances.find(i => i.id === t.instId) ?? null : null)
export const ticketById = (s: ShiftState, id: string): Ticket => s.tickets.find(t => t.id === id) ?? bad('No such ticket.')
export const live = (t: Ticket) => t.live
export const isOpen = (t: Ticket) => !['resolved', 'closed', 'escalated'].includes(t.state)
export const isFixed = (s: ShiftState, inst: Instance) => inst.injected && templateById(inst.tpl).fixed(ctx(s, inst))
const toast = (s: ShiftState, text: string, tone: 'info' | 'good' | 'warn' | 'bad' = 'info') => { s.toasts.push({ id: ++s.seq, t: s.now, text, tone }); if (s.toasts.length > 40) s.toasts.shift() }
const journal = (t: Ticket, e: JournalEntry) => { t.journal.push(e) }
const sys = (s: ShiftState, t: Ticket, text: string, by: JournalEntry['by'] = 'system', name = 'TicketLab') => journal(t, { t: s.now, by, name, kind: 'system', text })
export function screensFor(s: ShiftState, d: Device) {
  const out: { title: string; text: string }[] = []
  for (const i of s.instances) {
    if (!i.injected || i.b.d !== d.name) continue
    const tp = templateById(i.tpl)
    if (tp.screen && !tp.fixed(ctx(s, i))) out.push(...tp.screen(ctx(s, i)))
  }
  return out
}
export function schedule(s: ShiftState, e: Sched) { s.schedule.push(e); s.schedule.sort((a, b) => a.at - b.at) }

// ---------- clock ----------
/** Advances simulated time, firing every due event in order. */
export function advance(s: ShiftState, minutes: number) {
  if (s.ended) return
  let budget = minutes + s.skipMin
  s.skipMin = 0
  while (budget > 0) {
    const next = s.schedule[0]
    const step = next ? Math.max(0, Math.min(budget, next.at - s.now)) : budget
    s.now += step
    budget -= step
    let fired = false
    while (s.schedule.length && s.schedule[0].at <= s.now + 1e-9) { fire(s, s.schedule.shift()!); fired = true }
    if (!fired && step === 0) break
  }
  upkeep(s)
}

/** Player-driven skip. Stops early when someone calls or walks up, so nothing is missed. */
export function skip(s: ShiftState, minutes: number) {
  const ringing = () => s.calls.filter(c => c.state === 'ringing').length
  const before = ringing()
  for (let m = 0; m < minutes; m += 0.5) { advance(s, 0.5); if (ringing() > before) break }
}

function upkeep(s: ShiftState) {
  for (const i of s.instances) {
    if (!i.injected) continue
    const tp = templateById(i.tpl)
    tp.tick?.(ctx(s, i))
  }
  recheck(s)
  for (const c of s.calls) if (c.state === 'ringing' && s.now >= c.due) missCall(s, c.id)
  for (const p of s.pings) if (p.reply === null && s.now >= p.due && p.repliedAt === null) p.repliedAt = -1
}

/** Updates fixedAt from the world. Regression clears it. */
export function recheck(s: ShiftState) {
  for (const i of s.instances) {
    if (!i.injected) continue
    const f = templateById(i.tpl).fixed(ctx(s, i))
    if (f && i.fixedAt === null) { i.fixedAt = s.now; i.everFixed = true }
    if (!f && i.fixedAt !== null) i.fixedAt = null
  }
}

function fire(s: ShiftState, e: Sched) {
  switch (e.type) {
    case 'inject': {
      const i = s.instances.find(x => x.id === e.inst)!
      const tp = templateById(i.tpl)
      i.injected = true
      tp.inject(ctx(s, i))
      recheck(s)
      break
    }
    case 'arrive': if (s.now <= s.end + 1 || e.ticket.role === 'primary') arrive(s, e.inst, e.ticket); break
    case 'ping': s.pings.push({ id: e.id, t: s.now, from: e.from, text: e.text, reply: null, due: s.now + 15, repliedAt: null }); toast(s, `Message from ${e.from}`, 'info'); break
    case 'reply': {
      const t = s.tickets.find(x => x.id === e.ticket)
      if (!t || t.state === 'closed') break
      t.typing = s.schedule.some(x => x.type === 'reply' && x.ticket === t.id)
      journal(t, { t: s.now, by: 'user', name: t.callerName, kind: 'customer', text: e.text })
      if (t.state === 'pending' && !t.live) { endPending(s, t); t.state = 'in_progress' }
      if (!t.live) toast(s, `${t.callerName} replied on ${t.id}`)
      break
    }
    case 'teamFix': teamFix(s, e.inst, e.ticket); break
    case 'teamBounce': {
      const t = ticketById(s, e.ticket)
      if (t.state !== 'escalated') break
      t.state = 'in_progress'
      if (t.escalation) t.escalation.status = 'bounced'
      sys(s, t, e.text, 'team', t.escalation?.team ?? 'Team')
      toast(s, `${t.id} was returned to you`, 'warn')
      break
    }
    case 'approval': {
      const t = ticketById(s, e.ticket), a = t.approvals.find(x => x.kind === e.kind && x.status === 'waiting')
      if (!a) break
      const inst = instOf(s, t), tp = inst ? templateById(inst.tpl) : null
      const pol = tp?.policy?.approval
      if (e.kind === 'change') { const okNote = a.note.length >= 10; a.status = okNote ? 'approved' : 'denied'; sys(s, t, okNote ? `Change ${t.id.replace(/^\D+/, 'CHG')} approved by the on-call change manager.` : 'Change rejected: describe what you will change and how you will undo it.', 'team', a.by) }
      else if (pol && pol.kind === e.kind) { a.status = pol.grant ? 'approved' : 'denied'; sys(s, t, `${a.by}: ${pol.note}`, 'team', a.by) }
      else { a.status = 'denied'; sys(s, t, `${a.by}: "I don't see anything here that needs my approval."`, 'team', a.by) }
      toast(s, `${a.kind === 'change' ? 'Change' : 'Approval'} ${a.status} on ${t.id}`, a.status === 'approved' ? 'good' : 'warn')
      break
    }
    case 'reopen': {
      const t = ticketById(s, e.ticket), inst = instOf(s, t)
      if (t.state !== 'resolved' || !inst || t.reviewed) break
      if (isFixed(s, inst) && t.resolution?.code !== 'Denied per policy') break
      t.state = 'in_progress'; t.reopens++; t.resolvedAt = null; t.mood -= 1; t.moodTrack.push(t.mood)
      journal(t, { t: s.now, by: 'user', name: t.callerName, kind: 'customer', text: `This is marked resolved but it is not. ${templateById(inst.tpl).story(ctx(s, inst)).broken}` })
      toast(s, `${t.id} was reopened by ${t.callerName}`, 'bad')
      break
    }
    case 'autoclose': { const t = ticketById(s, e.ticket); if (t.state === 'resolved') { t.state = 'closed'; t.closedAt = s.now; sys(s, t, 'Closed automatically after resolution.') } break }
    case 'complaint': toast(s, `${person(s.world, e.personId).name}: ${e.text}`, 'bad'); break
  }
}

// ---------- arrivals ----------
function nextNumber(s: ShiftState, kind: 'incident' | 'request') { return `${kind === 'incident' ? 'INC' : 'REQ'}${String(10240 + s.tickets.length + s.problems.length * 3 + 1)}` }

function arrive(s: ShiftState, instId: string, spec: ArrivalSpec) {
  const inst = s.instances.find(i => i.id === instId)!
  const tp = templateById(inst.tpl)
  const p = person(s.world, spec.personId)
  if (spec.role === 'duplicate' && inst.ticketIds.some(id => !isOpen(ticketById(s, id)) && ticketById(s, id).role === 'primary')) return
  const w = s.wording[spec.id]
  const id = nextNumber(s, tp.kind)
  const isLive = spec.channel !== 'ticket'
  const t: Ticket = {
    id, instId, kind: tp.kind, channel: spec.channel, personId: spec.personId, callerName: spec.callerName ?? p.name, callerNumber: spec.callerNumber ?? `x${p.ext}`,
    short: w?.short ?? spec.short, body: w?.body ?? spec.body, category: null, impact: null, urgency: null, state: 'new', assigned: false, device: p.device,
    opened: s.now, firstResponse: null, resolvedAt: null, closedAt: null, pendingSince: null, pendingTotal: 0, journal: [], problemId: null, duplicateOf: null, kb: [], reopens: 0,
    resolution: null, escalation: null, role: spec.role, identity: null, approvals: [], userConfirmed: null, asked: [], said: {}, consent: false, mood: p.mood, moodTrack: [p.mood], hintsUsed: 0, opened1st: null,
    live: isLive, waitUntil: null, typing: false, voice: w?.voice ?? p.style, confirmedReply: 0, reviewed: false, securityReported: null, dispatched: [],
  }
  s.tickets.push(t)
  inst.ticketIds.push(id)
  const first = openingLine(s, t, t.body)
  if (spec.channel === 'ticket') { journal(t, { t: s.now, by: 'user', name: t.callerName, kind: 'customer', text: first }); toast(s, `New ${tp.kind}: ${t.short}`) }
  else if (spec.channel === 'chat') { journal(t, { t: s.now, by: 'user', name: t.callerName, kind: 'customer', text: first }); toast(s, `${t.callerName} started a chat`, 'info') }
  else {
    const wait = spec.channel === 'phone' ? Math.max(2, 0.6 * s.speed) : Math.max(p.patience / 2, 0.9 * s.speed)
    t.waitUntil = s.now + wait
    s.calls.push({ id: `c-${id}`, ticket: id, kind: spec.channel, state: 'ringing', t: s.now, due: t.waitUntil })
    toast(s, spec.channel === 'phone' ? `Phone ringing: ${t.callerNumber}` : `${t.callerName} is at your desk`, 'warn')
  }
}

function missCall(s: ShiftState, id: string) {
  const c = s.calls.find(x => x.id === id)!
  const t = ticketById(s, c.ticket)
  c.state = 'missed'; t.live = false; t.mood -= 1; t.moodTrack.push(t.mood)
  journal(t, { t: s.now, by: 'user', name: t.callerName, kind: 'customer', text: `${c.kind === 'phone' ? 'Voicemail' : 'Left a note at the desk'}: ${openingLine(s, t, t.body)}` })
  toast(s, c.kind === 'phone' ? `Missed call from ${t.callerName}` : `${t.callerName} gave up waiting`, 'bad')
}

// ---------- player commands ----------
export function setFocus(s: ShiftState, id: string | null) {
  if (id) { const t = ticketById(s, id); if (t.opened1st === null) t.opened1st = s.now }
  s.focus = id
}
function touch(t: Ticket) {
  if (!isOpen(t)) bad(`${t.id} is ${t.state}. Reopen it first.`)
  t.assigned = true
  if (t.state === 'new') t.state = 'in_progress'
}
function respondMark(s: ShiftState, t: Ticket) { if (t.firstResponse === null) t.firstResponse = s.now }
function endPending(s: ShiftState, t: Ticket) { if (t.pendingSince !== null) { t.pendingTotal += s.now - t.pendingSince; t.pendingSince = null } }

export function callAction(s: ShiftState, id: string, action: 'answer' | 'decline' | 'hangup') {
  const c = s.calls.find(x => x.id === id) ?? bad('No such call.')
  const t = ticketById(s, c.ticket)
  if (action === 'answer') {
    if (c.state !== 'ringing') bad('That call is over.')
    for (const x of s.calls) if (x.state === 'active') { x.state = 'ended'; const o = ticketById(s, x.ticket); o.live = false }
    c.state = 'active'; t.live = true; respondMark(s, t); touch(t); setFocus(s, t.id)
    journal(t, { t: s.now, by: 'user', name: t.callerName, kind: 'customer', text: openingLine(s, t, t.body) })
  } else if (action === 'decline') { if (c.state === 'ringing') missCall(s, id) }
  else if (c.state === 'active') { c.state = 'ended'; t.live = false; sys(s, t, c.kind === 'phone' ? 'Call ended.' : `${t.callerName} went back to their desk.`) }
}

export interface SayResult { replyId: string | null; topic: string; text: string }
export function say(s: ShiftState, id: string, text: string): SayResult {
  const t = ticketById(s, id)
  if (t.state === 'closed') bad(`${id} is closed.`)
  const ring = s.calls.find(c => c.ticket === id && c.state === 'ringing')
  if (ring) bad(ring.kind === 'phone' ? 'Answer the call first.' : `Greet ${t.callerName} first.`)
  if (t.state === 'new') touch(t)
  t.assigned = true
  journal(t, { t: s.now, by: 'tech', name: 'You', kind: 'customer', text })
  respondMark(s, t)
  const r = respond(s, t, text)
  if (!r) return { replyId: null, topic: 'none', text: '' }
  const replyId = `r${++s.seq}`
  t.typing = t.live
  const p = person(s.world, t.personId)
  const delay = t.live ? 0.035 * s.speed : 2 + (p.sam.length % 4)
  schedule(s, { at: s.now + delay, type: 'reply', id: replyId, ticket: t.id, text: r.text, topic: r.topic })
  recheck(s)
  return { replyId, topic: r.topic, text: r.text }
}
/** Lets the server swap in AI wording for a reply that code already decided. */
export function replaceReply(s: ShiftState, replyId: string, text: string, deliverNow: boolean) {
  const e = s.schedule.find(x => x.type === 'reply' && x.id === replyId)
  if (e && e.type === 'reply') { e.text = text; if (deliverNow) e.at = Math.min(e.at, s.now); s.schedule.sort((a, b) => a.at - b.at); return true }
  return false
}
export function holdReply(s: ShiftState, replyId: string, minutes: number) {
  const e = s.schedule.find(x => x.type === 'reply' && x.id === replyId)
  if (e) { e.at = Math.max(e.at, s.now + minutes); s.schedule.sort((a, b) => a.at - b.at) }
}

export function note(s: ShiftState, id: string, text: string, kind: 'work' | 'customer'): SayResult | null {
  if (kind === 'customer') return say(s, id, text)
  const t = ticketById(s, id)
  if (isOpen(t)) t.assigned = true
  journal(t, { t: s.now, by: 'tech', name: 'You', kind: 'work', text })
  return null
}

export function updateTicket(s: ShiftState, id: string, patch: { category?: Ticket['category']; kind?: Ticket['kind']; impact?: number; urgency?: number; state?: 'in_progress' | 'pending'; assigned?: boolean; device?: string }) {
  const t = ticketById(s, id)
  if (!isOpen(t)) bad(`${t.id} is ${t.state}. Reopen it to make changes.`)
  if (patch.category !== undefined) t.category = patch.category
  if (patch.kind !== undefined) t.kind = patch.kind
  if (patch.impact !== undefined) t.impact = patch.impact
  if (patch.urgency !== undefined) t.urgency = patch.urgency
  if (patch.device !== undefined) { if (patch.device && !Object.hasOwn(s.world.devices, patch.device)) bad('Unknown device.'); t.device = patch.device }
  if (patch.assigned !== undefined) t.assigned = patch.assigned
  if (patch.state) {
    if (!isOpen(t)) bad(`${t.id} is ${t.state}.`)
    if (patch.state === 'pending' && t.state !== 'pending') t.pendingSince = s.now
    if (patch.state === 'in_progress') endPending(s, t)
    t.state = patch.state; t.assigned = true
  }
}

export const prio = (t: Ticket) => (t.impact && t.urgency ? priorityOf(t.impact, t.urgency) : null)

function needTriage(t: Ticket) {
  if (!t.category) bad('Set a category first.')
  if (!t.impact || !t.urgency) bad('Set impact and urgency first.')
}

export function resolve(s: ShiftState, id: string, code: string, cause: string, notes: string) {
  const t = ticketById(s, id)
  if (!isOpen(t)) bad(`${t.id} is already ${t.state}.`)
  needTriage(t)
  if (code === 'Duplicate' && !t.duplicateOf && !t.problemId) bad('Link the ticket this duplicates first.')
  endPending(s, t)
  t.state = 'resolved'; t.resolvedAt = s.now; t.assigned = true; t.resolution = { code, cause, notes }
  respondMark(s, t)
  journal(t, { t: s.now, by: 'tech', name: 'You', kind: 'customer', text: `Resolved (${code}): ${notes}` })
  const c = s.calls.find(x => x.ticket === id && x.state === 'active')
  if (c) { c.state = 'ended'; t.live = false }
  t.live = false
  const inst = instOf(s, t)
  const tp = inst ? templateById(inst.tpl) : null
  // People come back when nothing changed for them, including a valid request closed as denied.
  const refusedRight = !!tp?.deny && code === 'Denied per policy'
  const linked = code === 'Duplicate' && t.role !== 'primary'
  if (inst && tp && !refusedRight && !linked && !isFixed(s, inst) && t.reopens < 2) schedule(s, { at: s.now + 4 + (t.id.length % 3), type: 'reopen', ticket: t.id })
  else schedule(s, { at: s.now + 12, type: 'autoclose', ticket: t.id })
}
export function reopen(s: ShiftState, id: string) {
  const t = ticketById(s, id)
  if (isOpen(t)) bad('The ticket is already open.')
  if (t.reviewed) bad('You have seen the review, so this ticket is final.')
  if (t.state === 'closed') bad('Closed tickets cannot be reopened. Open a new one.')
  t.state = 'in_progress'; t.resolvedAt = null; t.reopens++
  s.schedule = s.schedule.filter(e => !((e.type === 'autoclose' || e.type === 'reopen') && e.ticket === id))
  sys(s, t, 'Reopened by you.')
}
export function closeTicket(s: ShiftState, id: string) {
  const t = ticketById(s, id)
  if (t.state !== 'resolved') bad('Resolve the ticket before closing it.')
  const inst = instOf(s, t)
  if (inst && s.schedule.some(e => e.type === 'reopen' && e.ticket === id)) bad(`${t.callerName} has not confirmed the fix yet.`)
  t.state = 'closed'; t.closedAt = s.now
}

/** Teams that can legitimately own a template. */
export function teamsFor(tp: Template, above: boolean): Team[] {
  const out = new Set<Team>()
  if (tp.escalate) out.add(tp.escalate.team)
  if (above) {
    if (tp.tier === 2) out.add('Tier 2 Support')
    if (tp.tier === 3) out.add('Infrastructure')
    if (tp.topics.includes('network') && tp.tier === 3) out.add('Network Operations')
    if (tp.topics.includes('security')) out.add('Security Operations')
    if (tp.topics.includes('endpoint') && tp.tier === 3) out.add('Tier 2 Support')
  }
  if (tp.deny && tp.report) out.add('Security Operations')
  return [...out]
}

export function escalate(s: ShiftState, id: string, team: Team, cause: string, notes: string) {
  const t = ticketById(s, id)
  if (!isOpen(t)) bad(`${t.id} is already ${t.state}.`)
  needTriage(t)
  endPending(s, t)
  t.state = 'escalated'; t.assigned = true; t.escalation = { team, notes, t: s.now, status: 'sent' }; t.resolution = { code: 'Escalated', cause, notes }; t.live = false
  const call = s.calls.find(x => x.ticket === id && x.state === 'active')
  if (call) call.state = 'ended'
  journal(t, { t: s.now, by: 'tech', name: 'You', kind: 'work', text: `Escalated to ${team}: ${notes}` })
  const inst = instOf(s, t)
  const tp = inst ? templateById(inst.tpl) : null
  if (inst && tp && teamsFor(tp, inst.aboveTier).includes(team)) {
    t.escalation.status = 'accepted'
    sys(s, t, `${team} accepted the handoff.`, 'team', team)
    schedule(s, { at: s.now + 7, type: 'teamFix', inst: inst.id, ticket: t.id })
  } else schedule(s, { at: s.now + 4, type: 'teamBounce', ticket: t.id, text: tp?.escalate || inst?.aboveTier ? `${team} cannot action this. It belongs with another team.` : `${team} returned this: it is within your remit. Please work it at your tier.` })
}

function teamFix(s: ShiftState, instId: string, ticketId: string) {
  const inst = s.instances.find(i => i.id === instId)!, t = ticketById(s, ticketId), tp = templateById(inst.tpl)
  const c = ctx(s, inst)
  if (!tp.deny && !isFixed(s, inst)) {
    if (tp.teamFix) tp.teamFix(c)
    else for (const st of tp.solution(c)) {
      const keep = [...s.hands]
      if (!s.hands.includes(c.d.name)) s.hands.push(c.d.name)
      if ('act' in st) act(s, st.act, st.p, 'team')
      else if ('cmd' in st) runAsTeam(s, st.cmd, st.on ?? 'ADMIN-WS')
      s.hands = keep
    }
    inst.teamFixed = true
  }
  recheck(s)
  if (t.state === 'escalated') { t.state = 'resolved'; t.resolvedAt = s.now; sys(s, t, tp.deny ? `${t.escalation?.team} took over the investigation.` : `${t.escalation?.team} completed the work and confirmed service with ${t.callerName}.`, 'team', t.escalation?.team ?? 'Team'); schedule(s, { at: s.now + 12, type: 'autoclose', ticket: t.id }) }
}
function runAsTeam(s: ShiftState, cmd: string, on: string) {
  const tier = s.tier, cons = s.consequences, len = s.audit.length
  s.tier = 3; s.consequences = []
  runTerminal(s, cmd, on)
  s.tier = tier; s.consequences = cons
  for (const a of s.audit.slice(len)) a.via = 'team'
}

export function link(s: ShiftState, id: string, to: string, rel: 'duplicate' | 'problem') {
  const t = ticketById(s, id)
  if (rel === 'duplicate') { const o = ticketById(s, to); if (o === t) bad('A ticket cannot duplicate itself.'); if (o.duplicateOf === t.id) bad('Those tickets are already linked the other way.'); t.duplicateOf = o.id; sys(s, t, `Linked as duplicate of ${o.id}.`) }
  else { const pr = s.problems.find(x => x.id === to) ?? bad('No such problem record.'); t.problemId = pr.id; if (!pr.ticketIds.includes(t.id)) pr.ticketIds.push(t.id); sys(s, t, `Linked to ${pr.id} ${pr.title}.`) }
}
export function unlink(s: ShiftState, id: string) {
  const t = ticketById(s, id)
  t.duplicateOf = null
  for (const p of s.problems) p.ticketIds = p.ticketIds.filter(x => x !== id)
  t.problemId = null
}
export function createProblem(s: ShiftState, id: string, title: string) {
  const t = ticketById(s, id)
  const p = { id: `PRB${4100 + s.problems.length + 1}`, title, ticketIds: [], t: s.now }
  s.problems.push(p)
  link(s, t.id, p.id, 'problem')
  return p.id
}

export function verify(s: ShiftState, id: string, method: 'callback' | 'badge' | 'manager') {
  const t = ticketById(s, id)
  if (!isOpen(t)) bad(`${t.id} is ${t.state}.`)
  const inst = instOf(s, t), st = inst ? templateById(inst.tpl).story(ctx(s, inst)) : null
  const p = person(s.world, t.personId)
  if (method === 'badge' && t.channel !== 'walkup') bad('A badge check only works in person.')
  const real = !st?.impostor
  const ok = real
  t.identity = { method, t: s.now, ok }
  t.assigned = true
  if (t.state === 'new') t.state = 'in_progress'
  const boss = person(s.world, p.managerId)
  sys(s, t, method === 'badge' ? `Badge photo matches ${p.name}.` : method === 'callback'
    ? real ? `Called ${p.name} back on the number on file (x${p.ext}). They answered and confirmed the request.` : `Called the number on file for ${p.name} (x${p.ext}). The real ${p.first} answered: "I have not contacted IT today."`
    : real ? `${boss.id === p.id ? 'Front office' : boss.name} confirmed they know about ${p.first}'s request.` : `${boss.id === p.id ? 'Front office' : boss.name} says ${p.first} is not making this request.`)
  s.skipMin += 2
}

export function requestApproval(s: ShiftState, id: string, kind: 'manager' | 'data_owner' | 'hr' | 'change', reason: string) {
  const t = ticketById(s, id)
  if (t.approvals.some(a => a.kind === kind && a.status !== 'denied')) bad('That approval is already on this ticket.')
  const p = person(s.world, t.personId)
  const inst = instOf(s, t)
  const owner = inst?.b.owner ? person(s.world, inst.b.owner) : person(s.world, p.managerId)
  const by = kind === 'change' ? 'Change desk' : kind === 'hr' ? hrLead(s.world).name : kind === 'data_owner' ? owner.name : person(s.world, p.managerId).name
  t.approvals = t.approvals.filter(a => a.kind !== kind)
  t.approvals.push({ kind, t: s.now, due: s.now + (kind === 'change' ? 3 : 5), status: 'waiting', by, note: reason })
  sys(s, t, `${kind === 'change' ? 'Change request' : 'Approval request'} sent to ${by}${reason ? `: ${reason}` : ''}.`)
  schedule(s, { at: s.now + (kind === 'change' ? 3 : 5), type: 'approval', ticket: id, kind })
}

export function reportSecurity(s: ShiftState, id: string, notes: string) {
  const t = ticketById(s, id)
  if (!isOpen(t)) bad(`${t.id} is ${t.state}. Reopen it to add a report.`)
  t.securityReported = s.now
  t.assigned = true
  s.audit.push({ t: s.now, action: 'security.report', params: { ticket: id }, ok: true, msg: notes, via: 'desk', ticket: id })
  sys(s, t, `Reported to Security Operations: ${notes}`)
}

export function dispatch(s: ShiftState, id: string, device: string, part: string) {
  const t = ticketById(s, id)
  if (!isOpen(t)) bad(`${t.id} is ${t.state}.`)
  if (!Object.hasOwn(s.world.devices, device)) bad('Unknown device.')
  const inst = instOf(s, t)
  const d = s.world.devices[device]
  t.dispatched.push(part)
  s.audit.push({ t: s.now, action: 'hardware.dispatch', params: { device, part }, ok: true, msg: '', via: 'desk', ticket: id })
  const spare = inst?.b.part === part && inst.b.d === device
  if (spare && part === 'drive') { const k = d.disks[0]; if (!d.backedUp) s.consequences.push({ t: s.now, text: `Swapped the drive in ${device} before the data was backed up.`, sev: 'major', key: `swap:${device}`, ticket: id, points: 15 }); k.health = 'Healthy' }
  if (spare && part === 'battery') d.battery = { health: 100 }
  if (spare) d.swapped = part
  sys(s, t, `Field tech fitted a replacement ${part} for ${device}.`)
  s.skipMin += 6
  recheck(s)
}

export function replyPing(s: ShiftState, id: string, text: string) {
  const p = s.pings.find(x => x.id === id) ?? bad('No such message.')
  if (p.reply !== null) bad('You already replied.')
  p.reply = text; p.repliedAt = p.repliedAt === -1 ? -1 : s.now
}

export function hint(s: ShiftState, id: string): string {
  if (s.config.mode !== 'practice') bad('Hints are off in assessment mode.')
  const t = ticketById(s, id), inst = instOf(s, t)
  if (!inst) return bad('No hints for this ticket.')
  const list = templateById(inst.tpl).hints(ctx(s, inst))
  const above = inst.aboveTier ? ['This needs rights your tier does not have. Gather evidence, then hand it off with clear notes.', ...list.slice(0, 1)] : list
  if (t.hintsUsed >= above.length) bad('No more hints for this ticket.')
  return above[t.hintsUsed++]
}

// ---------- tools ----------
export function recordFacts(s: ShiftState, facts: string[]) { for (const f of facts) { const e = s.facts[f]; s.facts[f] = e ? [e[0], s.now] : [s.now, s.now] } }
export function viewTool(s: ShiftState, tool: string, sel?: string, tab?: string) {
  const r = buildView(s, tool, sel, tab, d => screensFor(s, d))
  if ('error' in r) return bad(r.error)
  recordFacts(s, r.facts)
  return r.view
}
export function toolAct(s: ShiftState, action: string, params: Params) {
  const r = act(s, action, params, 'gui')
  after(s)
  return r
}
export function term(s: ShiftState, line: string, on: string): TermResult {
  const r = runTerminal(s, line, on)
  recordFacts(s, r.facts)
  after(s)
  return r
}
function after(s: ShiftState) {
  recheck(s)
  if (s.skipMin) advance(s, 0.0001)
}
export function readKb(s: ShiftState, kb: string) { s.kbRead.push({ id: kb, t: s.now }) }

export function endShift(s: ShiftState) {
  if (s.ended) return
  s.running = false; s.ended = true
  for (const t of s.tickets) if (t.pendingSince !== null) endPending(s, t)
}

export { clock, slaFor, intentOf, isFixed as fixedNow }
export type { Channel }
