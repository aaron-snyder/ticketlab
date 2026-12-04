import type { Channel, ShiftConfig } from '../shared/schemas'
import { Rng } from './rng'
import { ctx, schedule } from './shift'
import { TEMPLATES, templateById } from './templates'
import type { Instance, ShiftState, Template } from './types'
import { person } from './world'

/** Deterministic shift plan: which faults, whom they hit and when the reports arrive. */
export function plan(s: ShiftState) {
  const cfg = s.config
  const r = new Rng(`${cfg.jobType}:${cfg.site}:${cfg.seed}:${cfg.tier}:${cfg.volume}:${cfg.difficulty}:${cfg.focus.join(',')}/plan`)
  const chosen = cfg.only?.length ? cfg.only.map(templateById) : choose(cfg, s.tier, r.fork('choose'))
  const used = new Set<string>()
  const span = cfg.lengthMin * 0.68
  const pr = r.fork('pick'), tr = r.fork('times')
  const n = chosen.length
  let k = 0
  for (const tp of chosen) {
    const b = tp.pick(s.world, pr, used)
    if (!b) continue
    const at = s.start + (k === 0 ? 0.4 : Math.max(0.5, (span * k) / Math.max(1, n - 1) - tr.int(0, Math.max(1, Math.round(span / n / 2)))))
    const inst: Instance = { id: `i${k + 1}`, tpl: tp.id, b, at, injected: false, fixedAt: null, ticketIds: [], aboveTier: tp.tier > s.tier, teamDue: null, teamFixed: false, everFixed: false, baseline: [] }
    s.instances.push(inst)
    k++
    schedule(s, { at: Math.max(s.start, at - 0.2), type: 'inject', inst: inst.id })
    const c = ctx(s, inst)
    const st = tp.story(c)
    const p = person(s.world, b.p)
    const channel: Channel = tr.pick(tp.channels.filter(x => cfg.interruptions !== 'none' || x === 'ticket' || x === 'chat').length ? tp.channels.filter(x => cfg.interruptions !== 'none' || x === 'ticket' || x === 'chat') : tp.channels)
    schedule(s, { at, type: 'arrive', inst: inst.id, ticket: { id: `${inst.id}-p`, personId: p.id, channel, short: tr.pick(st.short), body: st.body[p.skill], role: 'primary', callerNumber: st.impostor?.number } })
    const kids = tp.children?.(c) ?? []
    kids.forEach((kid, j) => schedule(s, { at: at + 2 + j * tr.int(2, 5), type: 'arrive', inst: inst.id, ticket: { id: `${inst.id}-c${j}`, personId: kid.personId, channel: j === 0 && cfg.interruptions !== 'none' ? 'chat' : 'ticket', short: kid.short, body: kid.body, role: 'child' } }))
    if (!kids.length && !tp.deny && tr.chance(cfg.difficulty === 'easy' ? 0.1 : 0.22)) schedule(s, { at: at + tr.int(6, 14), type: 'arrive', inst: inst.id, ticket: { id: `${inst.id}-d`, personId: p.id, channel: 'ticket', short: `${st.short[0]} (again)`, body: `Not sure if my earlier message went through. ${st.body[p.skill]}`, role: 'duplicate' } })
  }
  const pings = cfg.interruptions === 'none' ? 0 : cfg.interruptions === 'some' ? 2 : 5
  const lead = 'Jordan Reyes (team lead)'
  const texts = ['Quick one: how many open tickets do you have right now, and is anything at risk of missing SLA?', 'Can you give me a one-line status on your highest priority ticket?', 'A manager is asking me for an update on the oldest ticket. What should I tell them?', 'Reminder: put the cause in your notes before you resolve. Anything you are stuck on?', 'Do you need help from another team on anything?']
  const ir = r.fork('pings')
  for (let j = 0; j < pings; j++) schedule(s, { at: s.start + cfg.lengthMin * (0.2 + (0.6 * (j + ir.next() * 0.5)) / pings), type: 'ping', id: `ping${j + 1}`, from: lead, text: texts[j % texts.length] })
  s.planNote = `${k} situations planned`
}

function choose(cfg: ShiftConfig, tier: number, r: Rng): Template[] {
  const n = cfg.volume
  const weight = (t: Template) => {
    let w: number
    if (cfg.tier === 'mixed') w = 1
    else if (t.tier === tier) w = 1
    else if (t.tier === tier + 1) w = cfg.difficulty === 'easy' ? 0 : 0.14
    else if (t.tier === tier - 1) w = 0.22
    else w = 0
    if (cfg.focus.length) w *= t.topics.some(x => cfg.focus.includes(x)) ? 4 : 0.25
    if (cfg.difficulty === 'easy' && (t.deny || t.children)) w *= 0.3
    if (cfg.difficulty === 'hard' && (t.deny || t.children || t.escalate)) w *= 1.8
    return w
  }
  const out: Template[] = []
  let outage = false
  // Most of the work belongs to the chosen tier.
  const offTier = (t: Template) => cfg.tier !== 'mixed' && t.tier !== tier
  const offMax = Math.max(1, Math.round(n * 0.4))
  const draw = (pool: Template[]) => {
    const live = pool.filter(t => !out.includes(t) && !(t.children && outage) && weight(t) > 0 && !(offTier(t) && out.filter(offTier).length >= offMax))
    if (!live.length) return false
    let x = r.next() * live.reduce((a, t) => a + weight(t), 0)
    const t = live.find(q => (x -= weight(q)) <= 0) ?? live[live.length - 1]
    out.push(t)
    if (t.children) outage = true
    return true
  }
  // Longer shifts always include judgement calls, not only repairs.
  if (n >= 5 && cfg.difficulty !== 'easy') { draw(TEMPLATES.filter(t => t.deny)); draw(TEMPLATES.filter(t => t.escalate || (cfg.tier !== 'mixed' && t.tier > tier))) }
  if (n >= 8) draw(TEMPLATES.filter(t => t.children))
  while (out.length < n && draw(TEMPLATES));
  return r.shuffle(out)
}
