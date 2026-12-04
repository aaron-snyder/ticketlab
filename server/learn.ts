import { APLUS_DOMAINS, parseAplus } from '../shared/aplus'
import { TEMPLATES } from '../engine/templates'
import type { Db, ResultRow } from './db'

const avg = (a: number[]) => (a.length ? Math.round(a.reduce((x, y) => x + y, 0) / a.length) : 0)
interface Agg { key: string; label: string; n: number; avg: number; recent: number; trend: number }

function agg(rows: ResultRow[], keys: (r: ResultRow) => { key: string; label: string }[]): Agg[] {
  const m = new Map<string, { label: string; s: number[] }>()
  for (const r of rows) for (const k of keys(r)) { const e = m.get(k.key) ?? { label: k.label, s: [] }; e.s.push(r.technical); m.set(k.key, e) }
  return [...m].map(([key, e]) => { const last = e.s.slice(-3), first = e.s.slice(0, -3); return { key, label: e.label, n: e.s.length, avg: avg(e.s), recent: avg(last), trend: first.length ? avg(last) - avg(first) : 0 } }).sort((a, b) => a.avg - b.avg)
}

export function learn(db: Db) {
  const rows = db.results()
  const domain = (r: ResultRow) => [...new Set((JSON.parse(r.aplus) as string[]).map(a => parseAplus(a)!.domain))].map(d => ({ key: d, label: `220-${d.split(':')[0]} ${d.split(':')[1]}.0 ${APLUS_DOMAINS[d].name}` }))
  const now = Date.now()
  const reviews = db.reviews().map(r => { const t = TEMPLATES.find(x => x.id === r.template); return { template: r.template, title: t?.title ?? r.template, tier: t?.tier ?? 1, due: r.due, isDue: r.due <= now, lastScore: r.last_score, lapses: r.lapses, intervalDays: r.interval_days } }).filter(r => TEMPLATES.some(t => t.id === r.template))
  return {
    shifts: db.shifts().filter(s => s.status === 'ended').map(s => ({ id: s.id, created: s.created, ...(JSON.parse(s.summary ?? '{}') as { technical?: number; communication?: number | null; documentation?: number | null; overall?: number; correct?: number; total?: number; org?: string; tier?: string; mode?: string }) })),
    total: rows.length, correct: rows.filter(r => r.outcome === 'correct').length,
    bySkill: agg(rows, r => (JSON.parse(r.skills) as string[]).map(k => ({ key: k, label: k }))),
    byTier: agg(rows, r => [{ key: String(r.tier), label: `Tier ${r.tier}` }]).sort((a, b) => a.key.localeCompare(b.key)),
    byDomain: agg(rows, domain).sort((a, b) => a.key.localeCompare(b.key)),
    covered: { seen: new Set(rows.map(r => r.template)).size, total: TEMPLATES.length }, reviews, due: reviews.filter(r => r.isDue).length,
  }
}
