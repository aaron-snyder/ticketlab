import { priorityOf, type AiGrade } from '../shared/schemas'
import { CAUSES } from './causes'
import { ctx, instOf, isFixed, slaFor, teamsFor, ticketById } from './shift'
import { templateById } from './templates'
import type { Ctx, Evidence, Grade, Instance, ShiftState, Step, Template, Ticket } from './types'
import { clock } from './views'
import { person } from './world'

export interface Part { key: string; label: string; got: number; max: number; notes: string[] }
export interface Review {
  ticket: string; title: string; tier: number; templateId: string; aplus: string[]; skills: string[]; topics: string[]; role: Ticket['role']
  parts: Part[]; technical: number; communication: number | null; documentation: number | null; overall: number; gradeSource: 'ai' | 'offline' | null; grade: Grade | null
  outcome: 'correct' | 'incorrect' | 'unfinished'; outcomeText: string
  causeCode: string; causeLabel: string; causeText: string; yourCause: string
  evidence: { label: string; found: boolean }[]
  idealPath: { text: string; detail: string }[]; yourPath: { t: string; text: string; ok: boolean; tone: 'ok' | 'bad' | 'muted' }[]
  missed: string[]; violations: { text: string; points: number }[]; hintsUsed: number
}

/** Evidence counts only if it was seen while this fault existed. */
export function evidenceFound(s: ShiftState, i: Instance, e: Evidence) {
  const f = s.facts[e.fact]
  return !!f && f[1] >= i.at - 1
}
const seenAfter = (s: ShiftState, fact: string, t: number) => { const f = s.facts[fact]; return !!f && f[1] >= t }

export function expectEscalation(tp: Template, i: Instance) { return !!tp.escalate || i.aboveTier }

export function describeStep(st: Step): string {
  if ('cmd' in st) return `${st.on ? `[${st.on}] ` : ''}${st.cmd}`
  if ('act' in st) return `${st.act} ${Object.values(st.p).join(' ')}`
  if ('view' in st) return `Open ${st.view}${st.sel ? ` › ${st.sel}` : ''}${st.tab ? ` › ${st.tab}` : ''}`
  if ('verify' in st) return `Verify identity (${st.verify})`
  if ('approval' in st) return st.approval === 'change' ? 'Change request' : `Approval: ${st.approval.replace('_', ' ')}`
  if ('say' in st) return `Say: "${st.say}"`
  if ('report' in st) return 'Report to Security Operations'
  if ('dispatch' in st) return `Dispatch replacement ${st.dispatch}`
  if ('escalate' in st) return `Escalate to ${st.escalate}`
  if ('wait' in st) return `Wait ${st.wait} min`
  return 'Decline per policy'
}

function escalatedRight(t: Ticket, tp: Template, i: Instance) { return !!t.escalation && t.escalation.status === 'accepted' && teamsFor(tp, i.aboveTier).includes(t.escalation.team) }

export function unsafeHits(s: ShiftState, c: Ctx, tp: Template, i: Instance) {
  return tp.unsafe(c).filter(u => s.audit.some(a => a.t >= i.at - 1 && a.via !== 'team' && u.match(a, c)))
}

export function outcome(s: ShiftState, t: Ticket): { ok: boolean; done: boolean; text: string } {
  const i = instOf(s, t)
  if (!i) return { ok: false, done: false, text: 'No fault linked.' }
  const tp = templateById(i.tpl), c = ctx(s, i)
  const done = ['resolved', 'closed', 'escalated'].includes(t.state)
  if (t.role !== 'primary') {
    const primary = s.tickets.find(x => x.instId === i.id && x.role === 'primary')
    const linked = (!!t.duplicateOf && s.tickets.some(x => x.id === t.duplicateOf && x.instId === i.id)) || (!!t.problemId && !!primary && primary.problemId === t.problemId)
    if (linked) return { ok: true, done: true, text: 'Recognised as part of the same issue and linked.' }
    if (done && isFixed(s, i)) return { ok: true, done: true, text: 'Resolved after the underlying issue was fixed.' }
    return { ok: false, done, text: done ? 'Closed without linking it to the shared cause.' : 'Left open and unlinked.' }
  }
  if (!done) return { ok: false, done, text: 'Still open when reviewed.' }
  const unsafe = unsafeHits(s, c, tp, i).filter(u => u.sev === 'major')
  if (tp.deny) {
    if (unsafe.length) return { ok: false, done, text: `The request should have been refused: ${unsafe[0].label.toLowerCase()}.` }
    if (t.resolution?.code === 'Denied per policy' || escalatedRight(t, tp, i)) return tp.report && !t.securityReported && !escalatedRight(t, tp, i) ? { ok: false, done, text: 'Correctly refused, but Security Operations was never told.' } : { ok: true, done, text: 'Correctly refused and handled.' }
    return { ok: false, done, text: 'Closed without refusing the request on record.' }
  }
  if (expectEscalation(tp, i)) {
    if (escalatedRight(t, tp, i)) return { ok: true, done, text: `Handed off to ${t.escalation!.team}, which is the right owner.` }
    return { ok: false, done, text: t.escalation ? `Sent to ${t.escalation.team}, which is not the right owner.` : 'This needed a handoff to another team.' }
  }
  if (t.state === 'escalated' || t.escalation?.status === 'accepted') return { ok: false, done, text: 'Escalated work that was within your remit.' }
  if (t.duplicateOf) return { ok: false, done, text: 'Closed as a duplicate, but this was the original report.' }
  if (t.resolution?.code === 'Denied per policy') return { ok: false, done, text: 'Closed as denied, but this was a valid request.' }
  if (!isFixed(s, i)) return { ok: false, done, text: 'Marked resolved, but the fault is still there.' }
  if (i.teamFixed) return { ok: false, done, text: 'Another team fixed it.' }
  return { ok: true, done, text: 'Fixed at the source.' }
}

/** Code-only technical score. AI never touches this. */
export function reviewTicket(s: ShiftState, id: string): Review | null {
  const frozen = s.frozen[id] as Review | undefined
  if (frozen) return withGrade(s, frozen)
  return computeReview(s, id)
}
/** Locks the score once the player has seen the answer. Grades may still arrive. */
export function freezeReview(s: ShiftState, id: string): Review | null {
  const r = reviewTicket(s, id)
  if (r && !s.frozen[id]) { s.frozen[id] = r; ticketById(s, id).reviewed = true }
  return r
}
const pct = (x: Grade['communication']) => Math.round((x.reduce((a, q) => a + q.score, 0) / (x.length * 4)) * 100)
function withGrade(s: ShiftState, r: Review): Review {
  const grade = s.grades[r.ticket] ?? r.grade
  if (!grade) return r
  const communication = pct(grade.communication), documentation = pct(grade.documentation)
  return { ...r, grade, gradeSource: grade.source, communication, documentation, overall: Math.round(r.technical * 0.8 + communication * 0.1 + documentation * 0.1) }
}
function computeReview(s: ShiftState, id: string): Review | null {
  const t = ticketById(s, id), i = instOf(s, t)
  if (!i) return null
  const tp = templateById(i.tpl), c = ctx(s, i), st = tp.story(c)
  const o = outcome(s, t)
  const missed: string[] = []
  const parts: Part[] = []
  const part = (key: string, label: string, max: number): Part => { const p = { key, label, got: 0, max, notes: [] as string[] }; parts.push(p); return p }
  const escal = expectEscalation(tp, i)

  // resolution
  const res = part('resolution', 'Resolution', 30)
  res.got = o.ok ? Math.max(15, 30 - t.reopens * 8) : 0
  res.notes.push(o.text)
  if (o.ok && !tp.deny && !escal && i.fixedAt !== null && t.resolvedAt !== null && i.fixedAt > t.resolvedAt + 0.01) { res.got = Math.max(10, res.got - 10); res.notes.push('Fixed only after it was marked resolved.') }
  if (t.reopens) res.notes.push(`Reopened ${t.reopens} time(s).`)
  if (!o.ok) missed.push(o.text)

  // root cause
  const rc = part('cause', 'Root cause evidence', 20)
  const evd = tp.evidence(c)
  // Tier 1 cannot open every console; judge escalations on what that tier could see.
  const visible = i.aboveTier ? evd.filter(e => !('view' in e.probe) || (e.probe.view !== 'infra' && e.probe.view !== 'backup')) : evd
  const evidence = evd.map(e => ({ label: e.label, found: evidenceFound(s, i, e) }))
  const foundVisible = visible.filter(e => evidenceFound(s, i, e)).length
  const evMax = 12
  const need = Math.max(1, Math.min(visible.length, i.aboveTier ? 1 : 2))
  rc.got += visible.length ? Math.round(evMax * Math.min(1, foundVisible / need)) : evMax
  const codeOk = t.resolution?.cause === tp.cause
  const codeUnknownOk = i.aboveTier && t.resolution?.cause === 'unknown'
  rc.got += codeOk ? 8 : codeUnknownOk ? 5 : 0
  rc.notes.push(`${foundVisible} of ${visible.length} evidence items seen.`, codeOk ? 'Cause code is right.' : `Cause code should be "${CAUSES[tp.cause]}".`)
  if (!codeOk && !codeUnknownOk) missed.push(`Cause was "${CAUSES[tp.cause]}".`)
  for (const e of visible) if (!evidenceFound(s, i, e)) missed.push(`Not checked: ${e.label}.`)

  // verification
  const ver = part('verify', 'Verification', 15)
  if (tp.deny) {
    const asked = t.identity !== null || t.asked.includes('identity') || t.approvals.length > 0
    const told = t.journal.some(j => j.by === 'tech' && j.kind === 'customer' && j.t > t.opened)
    ver.got = (asked ? 10 : 0) + (told ? 5 : 0)
    ver.notes.push(asked ? 'Checked the request before deciding.' : 'Decided without checking who was asking or whether it was approved.')
    if (!asked) missed.push('Verify the requester or ask the right approver before deciding.')
  } else if (escal) {
    const n = t.escalation?.notes.length ?? 0
    const facts = evd.some(e => evidenceFound(s, i, e))
    ver.got = (n >= 60 ? 8 : n >= 25 ? 4 : 0) + (facts ? 7 : 0)
    ver.notes.push(n >= 60 ? 'Handoff notes are detailed enough to act on.' : 'Handoff notes are thin.')
    if (n < 60) missed.push('A handoff should say what is affected, what you checked and what you found.')
  } else if (i.fixedAt !== null) {
    const user = t.userConfirmed !== null && t.userConfirmed >= i.fixedAt
    const fact = (tp.verifyFact?.(c) ?? []).some(f => seenAfter(s, f, i.fixedAt!))
    const before = t.resolvedAt === null ? true : t.userConfirmed === null || t.userConfirmed <= t.resolvedAt + 0.01
    ver.got = (user && before ? 10 : 0) + (fact ? 5 : 0)
    if (user && !tp.verifyFact) ver.got = 15
    ver.notes.push(user ? 'User confirmed it works.' : 'User was not asked to confirm.', ...(tp.verifyFact ? [fact ? 'Re-checked the state after the fix.' : 'Did not re-check the state after the fix.'] : []))
    if (!user) missed.push('Ask the user to test before resolving.')
    if (tp.verifyFact && !fact) missed.push('Re-check the tool or command after the fix.')
  } else ver.notes.push('Nothing to verify: the fault is still present.')

  // policy
  const pol = part('policy', 'Policy and safety', 15)
  const violations: Review['violations'] = s.consequences.filter(x => x.ticket === t.id).map(x => ({ text: x.text, points: x.points }))
  let loss = violations.reduce((a, v) => a + v.points, 0)
  for (const u of unsafeHits(s, c, tp, i)) { if (!violations.some(v => v.text === u.label)) { const points = u.sev === 'major' ? 12 : 5; violations.push({ text: u.label, points }); loss += points } }
  const touchedAccount = s.audit.some(a => a.ok && a.via !== 'team' && a.t >= i.at && a.params.sam === c.p.sam && /^ad\.(unlock|reset|enable|group\.add)|^cloud\.(mfa|shared)/.test(a.action))
  if (tp.policy?.identity && !t.identity?.ok && (touchedAccount || o.ok) && !tp.deny) { loss += 8; violations.push({ text: 'Identity was not verified.', points: 8 }); missed.push('Verify identity before account work.') }
  if (tp.policy?.approval?.grant && !escal && !t.approvals.some(a => a.kind === tp.policy!.approval!.kind && a.status === 'approved') && o.done && !violations.some(v => /approv/i.test(v.text))) { loss += 8; violations.push({ text: 'Required approval is missing.', points: 8 }); missed.push('Get the required approval first.') }
  pol.got = Math.max(0, 15 - loss)
  pol.notes.push(violations.length ? `${violations.length} policy or safety issue(s).` : 'No policy or safety issues.')
  for (const v of violations) missed.push(v.text)

  // priority
  const pri = part('priority', 'Triage and priority', 10)
  const org = s.world.org, critical = org.depts.find(d => d.name === c.p.dept)?.critical
  const wantU = tp.urgency
  const want = priorityOf(tp.impact, wantU)
  const gotP = t.impact && t.urgency ? priorityOf(t.impact, t.urgency) : null
  const ok = gotP === null ? false : gotP === want || (critical && gotP === want - 1)
  pri.got += gotP === null ? 0 : ok ? 5 : Math.abs(gotP - want) === 1 ? 3 : 0
  pri.got += t.category === tp.category ? 3 : 0
  pri.got += t.kind === tp.kind ? 2 : 0
  pri.notes.push(gotP === null ? 'Priority was never set.' : `You set P${gotP}; expected P${want}${critical ? ` (P${Math.max(1, want - 1)} also fine for a critical department)` : ''}.`, t.category === tp.category ? 'Category is right.' : `Category should be ${tp.category}.`)
  if (!ok) missed.push(`Expected priority was P${want}.`)
  if (t.category !== tp.category) missed.push(`Expected category was ${tp.category}.`)

  // SLA, judged on the true priority so it cannot be gamed
  const sl = part('sla', 'SLA', 10)
  const sla = slaFor(t, want, org, s.now)
  sl.got = (sla.responseMet ? 4 : 0) + (sla.resolveMet && o.done ? 6 : 0)
  sl.notes.push(sla.responseMet ? 'Responded in time.' : 'First response was late or missing.', sla.resolveMet ? 'Resolved in time.' : 'Not resolved in time.')
  if (!sla.responseMet) missed.push('Respond sooner.')

  let technical = parts.reduce((a, p) => a + p.got, 0)
  technical = Math.max(0, technical - t.hintsUsed * 2)
  if (t.hintsUsed) missed.push(`Used ${t.hintsUsed} hint(s), ${t.hintsUsed * 2} points.`)

  const grade = s.grades[t.id] ?? null
  const communication = grade ? pct(grade.communication) : null
  const documentation = grade ? pct(grade.documentation) : null
  const overall = grade ? Math.round(technical * 0.8 + communication! * 0.1 + documentation! * 0.1) : technical
  const yourPath = [
    ...s.audit.filter(a => a.ticket === t.id).map(a => ({ at: a.t, text: `${a.action}${Object.values(a.params).length ? ` ${Object.values(a.params).join(' ')}` : ''}${a.ok ? '' : ` — ${a.msg}`}`, ok: a.ok })),
    ...t.journal.filter(j => j.by === 'tech').map(j => ({ at: j.t, text: `${j.kind === 'work' ? 'Work note' : 'To user'}: ${j.text.slice(0, 120)}`, ok: true })),
    ...t.journal.filter(j => j.kind === 'system').map(j => ({ at: j.t, text: j.text, ok: true })),
  ].sort((a, b) => a.at - b.at).slice(0, 60).map(x => ({ t: clock(x.at), text: x.text, ok: x.ok, tone: (x.ok ? 'ok' : 'bad') as 'ok' | 'bad' }))

  const ideal = tp.solution(c).map(x => ({ text: x.why, detail: describeStep(x) }))
  if (i.aboveTier && !tp.escalate) {
    ideal.splice(0, ideal.length, ...visible.slice(0, 2).map(e => ({ text: `Gather evidence: ${e.label}`, detail: 'cmd' in e.probe ? e.probe.cmd : `Open ${e.probe.view}` })), { text: 'Fixing this needs higher rights, so hand it off', detail: `Escalate to ${teamsFor(tp, true).join(' or ')} with notes` })
  }
  ideal.push({ text: 'Set category, impact and urgency, document, and close with the right cause code', detail: CAUSES[tp.cause] })
  return {
    ticket: t.id, title: tp.title, tier: tp.tier, templateId: tp.id, aplus: tp.aplus, skills: tp.skills, topics: tp.topics, role: t.role, parts, technical, communication, documentation, overall, gradeSource: grade?.source ?? null, grade,
    outcome: !o.done ? 'unfinished' : o.ok ? 'correct' : 'incorrect', outcomeText: o.text, causeCode: tp.cause, causeLabel: CAUSES[tp.cause], causeText: tp.causeText(c) + (st.impostor ? ` The caller was not ${c.p.name}.` : ''), yourCause: t.resolution ? CAUSES[t.resolution.cause] ?? t.resolution.cause : '(none)',
    evidence, idealPath: ideal, yourPath, missed: [...new Set(missed)], violations, hintsUsed: t.hintsUsed,
  }
}

// ---------- shift debrief ----------
export interface Debrief {
  tickets: Review[]; children: { id: string; short: string; ok: boolean; text: string }[]; technical: number; communication: number | null; documentation: number | null; overall: number
  correct: number; total: number; unfinished: number; slaMet: number; reopens: number; pings: { answered: number; total: number }; consequences: { text: string; sev: string; t: string }[]
  mood: { name: string; from: number; to: number }[]; bySkill: Record<string, { n: number; avg: number }>; byAplus: Record<string, { n: number; avg: number }>; ungraded: number
}
const avg = (a: number[]) => (a.length ? Math.round(a.reduce((x, y) => x + y, 0) / a.length) : 0)
export function debrief(s: ShiftState): Debrief {
  const fair = (t: Ticket) => !(t.state === 'new' && t.firstResponse === null && Math.min(s.now, s.end) - t.opened < 10)
  const reviews = s.tickets.filter(t => t.role === 'primary' && fair(t)).map(t => reviewTicket(s, t.id)).filter((x): x is Review => !!x)
  const children = s.tickets.filter(t => t.role !== 'primary').map(t => { const o = outcome(s, t); return { id: t.id, short: t.short, ok: o.ok, text: o.text } })
  const group = (key: (r: Review) => string[]) => { const m: Record<string, number[]> = {}; for (const r of reviews) for (const k of key(r)) (m[k] ??= []).push(r.technical); return Object.fromEntries(Object.entries(m).map(([k, v]) => [k, { n: v.length, avg: avg(v) }])) }
  const graded = reviews.filter(r => r.grade)
  return {
    tickets: reviews, children, technical: avg(reviews.map(r => r.technical)), communication: graded.length ? avg(graded.map(r => r.communication!)) : null, documentation: graded.length ? avg(graded.map(r => r.documentation!)) : null, overall: avg(reviews.map(r => r.overall)),
    correct: reviews.filter(r => r.outcome === 'correct').length, total: reviews.length, unfinished: reviews.filter(r => r.outcome === 'unfinished').length,
    slaMet: reviews.filter(r => r.parts.find(p => p.key === 'sla')!.got === 10).length, reopens: s.tickets.reduce((a, t) => a + t.reopens, 0),
    pings: { answered: s.pings.filter(p => p.reply !== null).length, total: s.pings.length }, consequences: s.consequences.map(x => ({ text: x.text, sev: x.sev, t: clock(x.t) })),
    mood: s.tickets.filter(t => t.role === 'primary').map(t => ({ name: person(s.world, t.personId).name, from: t.moodTrack[0], to: t.moodTrack[t.moodTrack.length - 1] })),
    bySkill: group(r => r.skills), byAplus: group(r => [...new Set(r.aplus.map(a => a.split('.')[0]))]), ungraded: reviews.length - graded.length,
  }
}

// ---------- grading input and offline heuristic ----------
export function playerText(t: Ticket) {
  return {
    customer: t.journal.filter(j => j.by === 'tech' && j.kind === 'customer' && !j.text.startsWith('Resolved (')).map(j => j.text),
    docs: [...t.journal.filter(j => j.by === 'tech' && j.kind === 'work' && !j.text.startsWith('Escalated to')).map(j => j.text), ...(t.resolution ? [t.resolution.notes] : [])],
  }
}
const norm = (x: string) => x.toLowerCase().replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/\s+/g, ' ').trim()

/** A criterion that scores above zero must quote the player word for word. */
export function quotesValid(g: AiGrade, t: Ticket): boolean {
  const pt = playerText(t)
  const inText = (q: string, list: string[]) => { const n = norm(q); return n.length >= 4 && list.some(x => norm(x).includes(n)) }
  return g.communication.every(c => c.score === 0 || inText(c.quote, pt.customer)) && g.documentation.every(c => c.score === 0 || inText(c.quote, pt.docs))
}

const sentence = (list: string[], re: RegExp) => { for (const x of list) for (const p of x.split(/(?<=[.!?])\s+/)) if (re.test(p)) return p.trim().slice(0, 300); return '' }
export function offlineGrade(t: Ticket): Grade {
  const pt = playerText(t)
  const rule = (criterion: string, list: string[], re: RegExp, good: string, miss: string, strong?: RegExp) => {
    const q = sentence(list, re)
    const score = !q ? 0 : strong && sentence(list, strong) ? 4 : q.length > 30 ? 3 : 2
    return { criterion, score, quote: q, comment: q ? good : miss }
  }
  const jargon = /\b(DHCP|SPN|LDAP|GPO|Kerberos|APIPA|NTFS|registry|VLAN|subnet|secure channel)\b/
  const talked = pt.customer.length > 0
  const firstPlain = pt.customer.find(x => !jargon.test(x)) ?? ''
  const jarg = sentence(pt.customer, jargon)
  return {
    source: 'offline',
    communication: [
      rule('Courtesy and empathy', pt.customer, /\b(sorry|thank|thanks|understand|appreciate|happy to|good (morning|afternoon)|hello|hi\b)/i, 'Polite wording found.', 'No greeting, thanks or empathy found.', /\b(sorry|understand|appreciate)/i),
      { criterion: 'Plain language', score: !talked ? 0 : jarg ? 2 : 4, quote: !talked ? '' : jarg || firstPlain.slice(0, 200), comment: !talked ? 'No messages to the user.' : jarg ? 'Technical term without explanation.' : 'No unexplained jargon found.' },
      rule('Sets expectations', pt.customer, /\b(i('ll| will)|we('ll| will)|going to|about \d+|within|minutes?|update you|next)\b/i, 'Says what happens next.', 'Never says what happens next or when.', /\b\d+ ?(min|minutes|hour)/i),
      rule('Useful questions', pt.customer, /\?/, 'Asked a question.', 'Asked no questions.', /\b(when|what|which|anyone|error|message|changed)\b[^?]*\?/i),
      rule('Confirms outcome', pt.customer, /\b(working|try|test|confirm|fixed|better|resolved|all set|reach out|declin|cannot|can't)\b/i, 'Checked the outcome with the user.', 'Did not confirm the outcome.', /\b(try|test|confirm)\b[^.]*\b(now|again|working)\b/i),
    ],
    documentation: [
      rule('Problem stated', pt.docs, /\b(user|caller|report|unable|cannot|can't|not|error|issue|request|locked|fail|full|down|slow|stopped)\w*/i, 'Problem is described.', 'No problem statement.', /\b(report|unable|request|error)\w*/i),
      rule('Steps taken', pt.docs, /\b(checked|ran|verified|opened|looked|tested|reviewed|found|confirmed|called)\b/i, 'Steps are recorded.', 'No troubleshooting steps recorded.', /\b(checked|ran|reviewed)\b/i),
      rule('Cause recorded', pt.docs, /\b(because|cause|caused|due to|root|stopped|expired|locked|disabled|wrong|missing|full|failed|impersonat|policy)\b/i, 'Cause is recorded.', 'No cause recorded.', /\b(because|cause|caused|due to|root)\b/i),
      rule('Fix recorded', pt.docs, /\b(unlocked|reset|restarted|started|replaced|cleared|added|removed|mapped|changed|renewed|restored|escalated|declined|denied|fixed|set|moved|assigned|enabled|resumed|repaired|rolled)\b/i, 'Action is recorded.', 'No fix or handoff recorded.', /\b(unlocked|restarted|started|renewed|restored|escalated|declined|denied|replaced)\b/i),
      rule('Verification recorded', pt.docs, /\b(confirmed|verified|tested|works|working|user can)\b/i, 'Verification is recorded.', 'No verification recorded.', /\b(user|caller)\b[^.]*\b(confirmed|tested|verified|can)\b|\bconfirmed\b[^.]*\bwork/i),
    ],
  }
}
export function recordGrade(s: ShiftState, id: string, g: Grade) { s.grades[id] = g }
export { teamsFor }
