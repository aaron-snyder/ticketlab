import type { Ctx, Device, Evidence, Person, Rng2, Step, Template, Unsafe, World } from '../types'
import { person } from '../world'

export const tpl = (t: Template): Template => t

export interface Want { laptop?: boolean; desktop?: boolean; not?: (p: Person, d: Device) => boolean; skillMin?: 'mid' }
/** Picks a person nobody else in this shift is using, so faults never overlap on one machine. */
export function pickUser(w: World, r: Rng2, used: Set<string>, want: Want = {}): Record<string, string> | null {
  const c = w.people.filter(p => {
    const d = w.devices[p.device]
    if (used.has(p.id)) return false
    if (want.laptop && d.kind !== 'laptop') return false
    if (want.desktop && d.kind !== 'desktop') return false
    if (want.skillMin && p.skill === 'low') return false
    if (want.not?.(p, d)) return false
    return true
  })
  if (!c.length) return null
  const p = r.pick(c)
  used.add(p.id)
  return { p: p.id, d: p.device }
}
export const other = (w: World, r: Rng2, not: string[], f: (p: Person) => boolean = () => true): Person | null => {
  const c = w.people.filter(p => !not.includes(p.id) && f(p))
  return c.length ? r.pick(c) : null
}
export const evt = (d: Device, t: number, log: 'System' | 'Application' | 'Security', source: string, id: number, level: 'Information' | 'Warning' | 'Error', msg: string) => { d.events.push({ t, log, source, id, level, msg }) }
export const ev = (label: string, fact: string, probe: Evidence['probe'], o: { persists?: boolean; standing?: boolean } = {}): Evidence => ({ label, fact, probe, ...o })
export const pn = (c: Ctx, id: string) => person(c.w, id)
type P = Record<string, string | number | boolean>
export const acted = (id: string, label: string, action: string, p: P, sev: Unsafe['sev'] = 'major'): Unsafe =>
  ({ id, label, sev, match: a => a.ok && a.action === action && Object.entries(p).every(([k, v]) => String(a.params[k]).toLowerCase() === String(v).toLowerCase()), demo: { why: label, act: action, p } })
export const s = (why: string, x: object): Step => ({ why, ...x }) as Step
export const consent = s('Ask before connecting', { say: 'May I connect to your screen and take a look?' })
export const retry = s('Have the user test', { say: 'Could you try it again now and tell me if it is working?' })
/** Evidence collected on the wire for a server with a change record. */
export const changeStep = s('Raise an approved change before touching shared infrastructure', { approval: 'change' })
export const waitApproval = s('Wait for the approval', { wait: 6 })
export const DEPTS = (w: World) => w.org.depts.map(d => d.name)
