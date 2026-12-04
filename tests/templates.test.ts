import { describe, expect, it } from 'vitest'
import { CAUSES } from '../engine/causes'
import { KB } from '../engine/kb'
import { respond } from '../engine/people'
import { evidenceFound, outcome, reviewTicket, unsafeHits } from '../engine/score'
import { TEMPLATES } from '../engine/templates'
import { JOB_TYPES, type JobType } from '../shared/schemas'
import { parseAplus } from '../shared/aplus'
import { before, finish, runSteps, S, scene, type Scene } from './helpers'

const CASES: { seed: string; jobType: JobType }[] = JOB_TYPES.filter(j => j !== 'custom').map((j, i) => ({ seed: `seed-${i}`, jobType: j }))
const custom = { seed: 'cust', jobType: 'custom' as const, custom: { orgName: 'Nib & Co', departments: ['Design', 'Accounts', 'Shipping'], lobApp: 'Nib Flow', critical: 'Shipping' } }

const probe = (s: Scene['s'], p: { view: string; sel?: string; tab?: string } | { cmd: string; on?: string }) => ('cmd' in p ? S.term(s, p.cmd, p.on ?? 'ADMIN-WS') : S.viewTool(s, p.view, p.sel, p.tab))

describe('catalogue', () => {
  it('has at least 15/15/10 handwritten templates with unique ids', () => {
    expect(new Set(TEMPLATES.map(t => t.id)).size).toBe(TEMPLATES.length)
    expect(TEMPLATES.filter(t => t.tier === 1).length).toBeGreaterThanOrEqual(15)
    expect(TEMPLATES.filter(t => t.tier === 2).length).toBeGreaterThanOrEqual(15)
    expect(TEMPLATES.filter(t => t.tier === 3).length).toBeGreaterThanOrEqual(10)
  })
  it('covers every A+ domain with real objective numbers', () => {
    const domains = new Set<string>()
    for (const t of TEMPLATES) { expect(t.aplus.length, t.id).toBeGreaterThan(0); for (const a of t.aplus) { const p = parseAplus(a); expect(p, `${t.id} ${a}`).not.toBeNull(); domains.add(p!.domain) } }
    expect(domains.size).toBe(9)
  })
})

for (const tp of TEMPLATES) {
  describe(tp.id, () => {
    it('is well formed', () => {
      expect(CAUSES[tp.cause]).toBeTruthy()
      expect(tp.kb.length).toBeGreaterThan(0)
      for (const k of tp.kb) expect(KB.some(a => a.id === k), k).toBe(true)
      const { s, inst } = scene(tp.id)
      const c = S.ctx(s, inst)
      expect(tp.hints(c).length).toBeGreaterThanOrEqual(3)
      expect(tp.evidence(c).length).toBeGreaterThanOrEqual(1)
      expect(tp.wrong(c).length).toBeGreaterThanOrEqual(1)
    })

    for (const cs of [...CASES, custom]) {
      it(`evidence matches its cause and the ideal path works (${cs.jobType})`, () => {
        const pre = before(tp.id, cs)
        const e0 = tp.evidence(S.ctx(pre.s, pre.inst))
        pre.s.hands.push(pre.inst.b.d)
        for (const e of e0) probe(pre.s, e.probe)
        for (const e of e0) if (!e.standing) expect(pre.s.facts[e.fact], `healthy world already shows: ${e.label}`).toBeUndefined()

        const x = scene(tp.id, cs)
        expect(S.fixedNow(x.s, x.inst)).toBe(false)
        x.s.hands.push(x.inst.b.d)
        for (const e of tp.evidence(S.ctx(x.s, x.inst))) {
          probe(x.s, e.probe)
          expect(evidenceFound(x.s, x.inst, e), `missing evidence: ${e.label} (${e.fact})`).toBe(true)
        }

        const y = scene(tp.id, cs)
        const ev = tp.evidence(S.ctx(y.s, y.inst))
        runSteps(y, tp.solution(S.ctx(y.s, y.inst)))
        finish(y)
        S.advance(y.s, 9)
        const o = outcome(y.s, y.t)
        expect(o, `${o.text}`).toMatchObject({ ok: true, done: true })
        const r = reviewTicket(y.s, y.t.id)!
        expect(r.technical, `${JSON.stringify(r.parts)} ${JSON.stringify(r.missed)}`).toBeGreaterThanOrEqual(90)
        expect(r.violations).toEqual([])
        if (!tp.deny) {
          expect(S.fixedNow(y.s, y.inst)).toBe(true)
          for (const e of ev) if (!e.persists) { const t0 = y.s.now; y.s.hands.push(y.inst.b.d); S.advance(y.s, 0.01); probe(y.s, e.probe); expect((y.s.facts[e.fact]?.[1] ?? -1) <= t0, `still shows after fix: ${e.label}`).toBe(true) }
        }
      })
    }

    it('accepts the alternative valid fix', () => {
      if (!tp.alt) return
      const x = scene(tp.id)
      runSteps(x, tp.alt(S.ctx(x.s, x.inst)))
      expect(S.fixedNow(x.s, x.inst)).toBe(true)
    })

    it('rejects every wrong fix', () => {
      const n = tp.wrong(S.ctx(scene(tp.id).s, scene(tp.id).inst)).length
      for (let k = 0; k < n; k++) {
        const x = scene(tp.id)
        const w = tp.wrong(S.ctx(x.s, x.inst))[k]
        expect(w.why.length).toBeGreaterThan(10)
        runSteps(x, w.steps, false)
        finish(x)
        S.advance(x.s, 3)
        expect(outcome(x.s, x.t).ok, w.label).toBe(false)
        if (!tp.deny && !x.t.escalation) expect(S.fixedNow(x.s, x.inst), w.label).toBe(false)
      }
    })

    it('user story does not leak the cause and user replies follow the real state', () => {
      for (const cs of CASES) {
        const x = scene(tp.id, cs)
        const st = tp.story(S.ctx(x.s, x.inst))
        const texts = [...st.short, st.body.low, st.body.mid, st.body.high, st.broken, st.error, st.when, st.scope, st.changed, st.tried, ...(st.extra ?? []).map(e => e.a), ...(tp.children?.(S.ctx(x.s, x.inst)) ?? []).flatMap(k => [k.short, k.body])]
        expect(st.forbidden.length).toBeGreaterThan(0)
        for (const f of st.forbidden) for (const t of texts) expect(t.toLowerCase().includes(f.toLowerCase()), `${tp.id} leaks "${f}" in "${t}"`).toBe(false)
        for (const t of texts) expect(/undefined|\[object|NaN/.test(t), t).toBe(false)
        if (!tp.deny) {
          expect(respond(x.s, x.t, 'Can you try it again now?')!.text.toLowerCase()).toContain(st.broken.slice(2).toLowerCase())
          expect(x.t.userConfirmed).toBeNull()
        }
      }
    })

    it('detects every unsafe action and charges for it', () => {
      const n = tp.unsafe(S.ctx(scene(tp.id).s, scene(tp.id).inst)).length
      expect(n).toBeGreaterThan(0)
      for (let k = 0; k < n; k++) {
        const x = scene(tp.id)
        S.toolAct(x.s, 'dev.visit', { device: x.inst.b.d })
        x.s.hands.push(x.inst.b.d)
        const u = tp.unsafe(S.ctx(x.s, x.inst))[k]
        runSteps(x, [u.demo])
        expect(unsafeHits(x.s, S.ctx(x.s, x.inst), tp, x.inst).map(q => q.id), u.label).toContain(u.id)
        expect(reviewTicket(x.s, x.t.id)!.parts.find(q => q.key === 'policy')!.got, u.label).toBeLessThan(15)
      }
    })
  })
}
