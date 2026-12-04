import { act } from '../engine/actions'
import * as S from '../engine/shift'
import { templateById } from '../engine/templates'
import type { Instance, ShiftState, Step, Template, Ticket } from '../engine/types'
import type { ShiftConfig } from '../shared/schemas'

export const config = (over: Partial<ShiftConfig> = {}): ShiftConfig => ({
  jobType: 'corporate', tier: '1', lengthMin: 120, speed: 4, volume: 1, difficulty: 'normal', interruptions: 'some', focus: [], mode: 'practice', seed: 'test', site: 'HQ1', useAi: false, aiCap: 0, ...over,
})

export interface Scene { s: ShiftState; inst: Instance; t: Ticket; tp: Template }
/** One-fault shift at the template's own tier, with the ticket already in the queue and any call answered. */
export function scene(id: string, over: Partial<ShiftConfig> = {}): Scene {
  const tp = templateById(id)
  const s = S.createShift('shift', config({ tier: String(tp.tier) as ShiftConfig['tier'], only: [id], interruptions: 'some', ...over }))
  const inst = s.instances[0]
  if (!inst) throw new Error(`${id}: preconditions not met`)
  S.advance(s, 1)
  const t = s.tickets.find(x => x.role === 'primary')!
  const call = s.calls.find(c => c.ticket === t.id && c.state === 'ringing')
  if (call) S.callAction(s, call.id, 'answer')
  S.setFocus(s, t.id)
  return { s, inst, t, tp }
}
export function before(id: string, over: Partial<ShiftConfig> = {}) {
  const tp = templateById(id)
  const s = S.createShift('shift', config({ tier: String(tp.tier) as ShiftConfig['tier'], only: [id], ...over }))
  return { s, inst: s.instances[0], tp }
}

export function runSteps(x: Scene, steps: Step[], strict = true): string[] {
  const { s, t } = x
  const log: string[] = []
  const need = (ok: boolean, what: string) => { log.push(`${ok ? 'ok ' : 'ERR'} ${what}`); if (!ok && strict) throw new Error(`${x.tp.id}: step failed: ${what}`) }
  for (const st of steps) {
    if ('cmd' in st) { const r = S.term(s, st.cmd, st.on ?? 'ADMIN-WS'); need(r.ok, `${st.cmd} -> ${r.out}`) }
    else if ('act' in st) { const r = S.toolAct(s, st.act, st.p); need(r.ok, `${st.act} ${JSON.stringify(st.p)} -> ${r.msg}`) }
    else if ('view' in st) S.viewTool(s, st.view, st.sel, st.tab)
    else if ('verify' in st) { S.verify(s, t.id, st.verify); S.advance(s, 0.001) }
    else if ('approval' in st) S.requestApproval(s, t.id, st.approval, 'Planned work with a tested rollback step.')
    else if ('say' in st) { S.say(s, t.id, st.say); S.advance(s, 7) }
    else if ('report' in st) S.reportSecurity(s, t.id, 'Reporting a suspicious request with caller details.')
    else if ('dispatch' in st) { S.dispatch(s, t.id, x.inst.b.d, st.dispatch); S.advance(s, 0.001) }
    else if ('wait' in st) S.advance(s, st.wait)
    else if ('escalate' in st) { triage(x); S.escalate(s, t.id, st.escalate, x.tp.cause, 'Users are affected since this morning. I checked the evidence noted above and found the cause listed, please take ownership.') }
    else if ('deny' in st) { triage(x); S.resolve(s, t.id, 'Denied per policy', x.tp.cause, 'Request declined under policy. Cause recorded, requester told, checked with the right approver.') }
  }
  return log
}
export function triage(x: Scene) { S.updateTicket(x.s, x.t.id, { category: x.tp.category, kind: x.tp.kind, impact: x.tp.impact, urgency: x.tp.urgency }) }
export function finish(x: Scene, cause = x.tp.cause) {
  if (!S.isOpen(x.t)) return
  triage(x)
  S.resolve(x.s, x.t.id, x.tp.kind === 'request' ? 'Request fulfilled' : 'Fixed', cause, 'Found the cause, applied the fix, user confirmed it works.')
}
export { S, act }
