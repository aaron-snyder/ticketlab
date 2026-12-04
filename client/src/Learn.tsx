import { useEffect, useState } from 'react'
import { APLUS_SOURCE } from '../../shared/aplus'
import { get, post, useStore } from './api'
import { Bars } from './Modals'

interface Agg { key: string; label: string; n: number; avg: number; recent: number; trend: number }
interface L {
  shifts: { id: string; created: number; technical?: number; communication?: number | null; documentation?: number | null; correct?: number; total?: number; org?: string; tier?: string; mode?: string }[]
  total: number; correct: number; bySkill: Agg[]; byTier: Agg[]; byDomain: Agg[]; covered: { seen: number; total: number }
  reviews: { template: string; title: string; tier: number; due: number; isDue: boolean; lastScore: number; lapses: number; intervalDays: number }[]; due: number
}
const DAY = 86_400_000

function Trend({ pts }: { pts: L['shifts'] }) {
  if (pts.length < 2) return <p className="hint">Two or more shifts make a trend.</p>
  const x = (i: number) => 34 + (i / (pts.length - 1)) * 350, y = (v = 0) => 115 - v
  return (
    <svg className="trend" viewBox="0 0 400 130" role="img" aria-label={`Technical scores over ${pts.length} shifts, latest ${pts[pts.length - 1].technical}`}>
      {[0, 50, 100].map(v => <g key={v}><line x1="28" x2="392" y1={y(v)} y2={y(v)} /><text x="0" y={y(v) + 4}>{v}</text></g>)}
      <polyline points={pts.map((p, i) => `${x(i)},${y(p.technical)}`).join(' ')} />
      {pts.map((p, i) => <circle key={p.id} cx={x(i)} cy={y(p.technical)} r="3.5"><title>{new Date(p.created).toLocaleDateString()}: {p.technical}</title></circle>)}
    </svg>
  )
}

export function Learn() {
  const { snap, refresh, go, say, mayReplace } = useStore()
  const [l, setL] = useState<L | null>(null)
  useEffect(() => { void get<L>('/api/learn').then(setL) }, [snap.shift?.ended, snap.shift?.id])
  if (!l) return <div className="page"><p>Loading…</p></div>
  const weak = [...l.reviews].sort((a, b) => Number(b.isDue) - Number(a.isDue) || a.lastScore - b.lastScore)
  const anyDue = weak.some(r => r.isDue)
  const pick = (anyDue ? weak.filter(r => r.isDue) : weak).slice(0, 5)
  const start = async () => {
    if (!(await mayReplace())) return
    const only = pick.map(r => r.template)
    const tier = String(Math.max(...pick.map(r => r.tier)))
    try {
      await post('/api/shift', { jobType: 'corporate', tier, lengthMin: Math.max(45, only.length * 20), speed: 4, volume: only.length, difficulty: 'normal', interruptions: 'some', focus: [], mode: 'practice', seed: `review-${Date.now().toString(36)}`, site: 'HQ1', useAi: snap.ai.mode === 'ready', aiCap: snap.settings.aiCap, only })
      await refresh(); go('desk')
    } catch (e) { say(e instanceof Error ? e.message : 'Could not start.', 'bad') }
  }
  return (
    <div className="page learn">
      <header className="phead"><div><h1>Learn</h1><p className="muted">{l.total ? `${l.correct} of ${l.total} tickets reached the right outcome. ${l.covered.seen} of ${l.covered.total} scenarios seen.` : 'Finish a shift to see trends.'}</p></div><a className="btn" href="/api/portfolio" download data-testid="portfolio">Export portfolio report</a></header>
      <div className="grid2">
        <section className="card"><h2>Due for review <span className="tag">{l.due}</span></h2>
          {weak.length === 0 ? <p className="hint">Scenarios you finish are scheduled here. Low scores come back sooner.</p> : <>
            <table className="parts"><thead><tr><th>Scenario</th><th className="num">Last</th><th>Next</th></tr></thead><tbody>{weak.slice(0, 8).map(r => <tr key={r.template}><td>{r.title}</td><td className="num">{r.lastScore}</td><td>{r.isDue ? <b className="warn">due now</b> : `in ${Math.max(1, Math.round((r.due - Date.now()) / DAY))} d`}</td></tr>)}</tbody></table>
            <button className="primary" disabled={!pick.length} onClick={() => void start()} data-testid="practise">Practise {pick.length} {anyDue ? 'due' : 'weakest'}</button></>}
        </section>
        <section className="card"><h2>Technical score by shift</h2><Trend pts={[...l.shifts].reverse()} />
          {l.shifts.length > 0 && <table className="parts"><thead><tr><th>Date</th><th>Where</th><th>Tier</th><th className="num">Correct</th><th className="num">Technical</th></tr></thead><tbody>{l.shifts.slice(0, 5).map(s => <tr key={s.id}><td>{new Date(s.created).toLocaleDateString()}</td><td>{s.org}</td><td>{s.tier}</td><td className="num">{s.correct}/{s.total}</td><td className="num">{s.technical}</td></tr>)}</tbody></table>}
        </section>
        <section className="card"><h2>By tier</h2><Bars rows={l.byTier} /></section>
        <section className="card"><h2>By A+ domain</h2><Bars rows={l.byDomain} /><p className="muted">Mapped to CompTIA A+ {APLUS_SOURCE.version}. Practice mapping only.</p></section>
        <section className="card wide"><h2>By skill, weakest first</h2><Bars rows={l.bySkill} /></section>
      </div>
    </div>
  )
}
