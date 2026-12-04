import { learn } from './learn'
import type { Db } from './db'

export const esc = (x: unknown) => String(x).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

/** A standalone report. The label is in the title, the banner and every page footer so it cannot be mistaken for work history. */
export function portfolio(db: Db): string {
  const l = learn(db)
  const rows = db.results()
  const date = new Date().toISOString().slice(0, 10)
  const bar = (a: { label: string; n: number; avg: number }) => `<tr><td>${esc(a.label)}</td><td class="n">${a.n}</td><td><div class="bar"><i style="width:${a.avg}%"></i></div></td><td class="n">${a.avg}</td></tr>`
  const table = (title: string, list: { label: string; n: number; avg: number }[]) => list.length ? `<h2>${title}</h2><table><thead><tr><th>Area</th><th class="n">Tickets</th><th>Average technical score</th><th class="n"></th></tr></thead><tbody>${list.map(bar).join('')}</tbody></table>` : ''
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>TicketLab report (simulated practice)</title><style>
body{font:15px/1.5 system-ui,sans-serif;max-width:820px;margin:32px auto;padding:0 20px;color:#1b2430;background:#fff}h1{margin:0 0 4px;font-size:26px}h2{margin:28px 0 8px;font-size:17px}
.banner{border:2px solid #9a5b00;background:#fff6e5;color:#5c3600;padding:10px 14px;border-radius:8px;font-weight:600;margin:14px 0}
table{border-collapse:collapse;width:100%}th,td{text-align:left;padding:5px 8px;border-bottom:1px solid #dde3ea;vertical-align:top}.n{text-align:right;font-variant-numeric:tabular-nums}.bar{background:#e6ebf1;border-radius:4px;height:10px;min-width:140px}.bar i{display:block;height:10px;border-radius:4px;background:#1f6f8b}
footer{margin-top:32px;color:#566;font-size:13px}@media print{body{margin:0}footer{position:fixed;bottom:0}}</style></head><body>
<h1>Help desk practice report</h1><div>Generated ${date}</div>
<div class="banner">SIMULATED PRACTICE. Every user, organisation, system and ticket here is fictional. This is not employment or production experience.</div>
<p>Completed ${l.shifts.length} simulated shift(s) and ${l.total} ticket(s) in TicketLab. ${l.correct} of ${l.total} reached the correct outcome as checked by code. ${l.covered.seen} of ${l.covered.total} fault scenarios attempted. Technical scores are computed by code from a deterministic simulated environment; communication and documentation scores come from an AI rubric or an offline heuristic and are listed separately.</p>
${table('By tier', l.byTier)}${table('By skill', [...l.bySkill].sort((a, b) => b.n - a.n))}${table('By CompTIA A+ domain (practice mapping, not exam results)', l.byDomain)}
${l.shifts.length ? `<h2>Shifts</h2><table><thead><tr><th>Date</th><th>Organisation</th><th>Tier</th><th>Mode</th><th class="n">Correct</th><th class="n">Technical</th></tr></thead><tbody>${l.shifts.map(s => `<tr><td>${new Date(s.created).toISOString().slice(0, 10)}</td><td>${esc(s.org ?? '')} (fictional)</td><td>${esc(s.tier ?? '')}</td><td>${esc(s.mode ?? '')}</td><td class="n">${s.correct ?? 0}/${s.total ?? 0}</td><td class="n">${s.technical ?? 0}</td></tr>`).join('')}</tbody></table>` : ''}
${rows.length ? `<h2>Tickets</h2><table><thead><tr><th>Scenario</th><th>Tier</th><th>Outcome</th><th class="n">Technical</th><th class="n">Comm.</th><th class="n">Docs</th><th>Graded by</th></tr></thead><tbody>${rows.slice(-60).map(r => `<tr><td>${esc(r.title)}</td><td>${r.tier}</td><td>${esc(r.outcome)}</td><td class="n">${r.technical}</td><td class="n">${r.communication ?? '–'}</td><td class="n">${r.documentation ?? '–'}</td><td>${r.grade_source === 'ai' ? 'AI rubric' : r.grade_source === 'offline' ? 'Offline heuristic' : '–'}</td></tr>`).join('')}</tbody></table>` : '<p>No finished shifts yet.</p>'}
<footer>TicketLab · simulated practice · not affiliated with or endorsed by CompTIA, Microsoft or OpenAI</footer></body></html>`
}
