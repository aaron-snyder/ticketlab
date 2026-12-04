import { useEffect, useRef, useState } from 'react'
import type { Debrief as DebriefT, Review as ReviewT } from '../../engine/score'
import { APLUS_DOMAINS, parseAplus } from '../../shared/aplus'
import { get, useStore, type Ask } from './api'

export function Dialog({ title, onClose, children, wide, foot }: { title: string; onClose: () => void; children: React.ReactNode; wide?: boolean; foot?: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null
    if (!ref.current?.contains(document.activeElement)) ref.current?.focus()
    return () => prev?.focus()
  }, [])
  const trap = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') { e.stopPropagation(); onClose() }
    if (e.key !== 'Tab') return
    const f = [...ref.current!.querySelectorAll<HTMLElement>('button:not([disabled]),input,select,textarea,a[href],summary')].filter(x => x.offsetParent)
    if (!f.length) return
    const i = f.indexOf(document.activeElement as HTMLElement)
    if (e.shiftKey && i <= 0) { e.preventDefault(); f[f.length - 1].focus() } else if (!e.shiftKey && i === f.length - 1) { e.preventDefault(); f[0].focus() }
  }
  return (
    <div className="scrim" onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <div className={`dialog ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-label={title} ref={ref} tabIndex={-1} onKeyDown={trap}>
        <header><h1>{title}</h1><button className="x" onClick={onClose} aria-label="Close">×</button></header>
        <div className="dbody">{children}</div>
        {foot && <footer>{foot}</footer>}
      </div>
    </div>
  )
}

export function AskDialog({ q, done }: { q: Ask; done: (v: string | null) => void }) {
  const [v, setV] = useState(q.input ?? '')
  const needs = q.input !== undefined
  return (
    <Dialog title={q.title} onClose={() => done(null)} foot={<><button onClick={() => done(null)}>Cancel</button><button className={q.danger ? 'danger solid' : 'primary'} disabled={needs && !v.trim()} onClick={() => done(v)} data-testid="ask-ok">{q.ok ?? 'OK'}</button></>}>
      {q.text && <p>{q.text}</p>}
      {needs && <textarea aria-label={q.text ?? q.title} rows={3} autoFocus value={v} onChange={e => setV(e.target.value)} data-testid="ask-input" onKeyDown={e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && v.trim()) done(v) }} />}
    </Dialog>
  )
}

const Score = ({ v, label, sub }: { v: number | null; label: string; sub?: string }) => <div className="score"><b className={v === null ? '' : v >= 85 ? 'ok' : v >= 65 ? 'warn' : 'bad'}>{v ?? '–'}</b><span>{label}</span>{sub && <i>{sub}</i>}</div>

export function Review({ id }: { id: string }) {
  const { setModal, snap } = useStore()
  const [r, setR] = useState<ReviewT | null | undefined>(undefined)
  const rev = snap.rev
  useEffect(() => { void get<{ review: ReviewT | null }>(`/api/review?ticket=${encodeURIComponent(id)}`).then(x => setR(x.review)) }, [id, rev])
  const close = () => setModal(snap.shift?.ended ? { kind: 'debrief' } : null)
  return <Dialog title={`Review ${id}`} wide onClose={close}>{r === undefined ? <p>Scoring…</p> : r === null ? <p>This review is not available yet. In assessment mode reviews open when the shift ends.</p> : <ReviewBody r={r} />}</Dialog>
}

function ReviewBody({ r }: { r: ReviewT }) {
  const gradedBy = r.gradeSource === 'ai' ? 'AI rubric' : r.gradeSource ? 'offline check' : ''
  return (
    <div className="review">
      <div className="rtop">
        <div><h2>{r.title}</h2><p className={`outcome ${r.outcome}`}>{r.outcome === 'correct' ? 'Correct outcome' : r.outcome === 'unfinished' ? 'Unfinished' : 'Wrong outcome'}: {r.outcomeText}</p></div>
        <div className="scores"><Score v={r.technical} label="Technical" sub="scored by code" /><Score v={r.communication} label="Communication" sub={gradedBy} /><Score v={r.documentation} label="Documentation" sub={gradedBy} /></div>
      </div>
      <div className="cols">
        <section>
          <h3>What was really wrong</h3><p>{r.causeText}</p><p className="muted">Cause code: {r.causeLabel}. You chose: {r.yourCause}.</p>
          <h3>Evidence</h3><ul className="checks">{r.evidence.map((e, i) => <li key={i} className={e.found ? 'ok' : 'miss'}>{e.label}</li>)}</ul>
          {r.missed.length > 0 && <><h3>What you missed</h3><ul>{r.missed.map((m, i) => <li key={i}>{m}</li>)}</ul></>}
          <h3>Score</h3><table className="parts"><tbody>{r.parts.map(p => <tr key={p.key}><td>{p.label}</td><td className="num">{p.got}/{p.max}</td><td>{p.notes.join(' ')}</td></tr>)}</tbody></table>
        </section>
        <section>
          <h3>Ideal path</h3><ol className="path">{r.idealPath.map((p, i) => <li key={i}>{p.text}<code>{p.detail}</code></li>)}</ol>
          <h3>Your path</h3><ol className="path mine">{r.yourPath.length ? r.yourPath.map((p, i) => <li key={i} className={p.tone}><time>{p.t}</time> {p.text}</li>) : <li>No recorded actions.</li>}</ol>
        </section>
      </div>
      {r.grade && <section><h3>Rubric ({r.grade.source === 'ai' ? 'graded by ChatGPT, quotes checked by code' : 'offline keyword check, less nuanced than AI'})</h3>
        <div className="cols">{(['communication', 'documentation'] as const).map(k => <table key={k} className="parts"><caption>{k}</caption><tbody>{r.grade![k].map(c => <tr key={c.criterion}><td>{c.criterion}</td><td className="num">{c.score}/4</td><td>{c.comment}{c.quote && <q>{c.quote}</q>}</td></tr>)}</tbody></table>)}</div>
      </section>}
      <p className="muted">Practice tags: {r.aplus.map(a => parseAplus(a)?.label).join(' · ')}</p>
    </div>
  )
}

export function Debrief() {
  const { setModal, go, snap } = useStore()
  const [d, setD] = useState<DebriefT | null>(null)
  const rev = snap.rev
  useEffect(() => { void get<{ debrief: DebriefT | null }>('/api/debrief').then(x => setD(x.debrief)) }, [rev])
  if (!d) return null
  return (
    <Dialog title="Shift debrief" wide onClose={() => setModal(null)} foot={<><button onClick={() => { setModal(null); go('learn') }}>Trends and review</button><button className="primary" onClick={() => { setModal(null); go('setup') }} data-testid="next-shift">Next shift</button></>}>
      <div className="review" data-testid="debrief">
        <div className="scores big">
          <Score v={d.technical} label="Technical" /><Score v={d.communication} label="Communication" /><Score v={d.documentation} label="Documentation" />
          <div className="score"><b>{d.correct}/{d.total}</b><span>Correct outcomes</span></div><div className="score"><b>{d.slaMet}/{d.total}</b><span>Full SLA</span></div><div className="score"><b>{d.pings.answered}/{d.pings.total}</b><span>Lead pings answered</span></div>
        </div>
        <table className="parts"><caption>Tickets</caption><thead><tr><th>Ticket</th><th>Situation</th><th>Outcome</th><th className="num">Score</th><th><span className="sr">Review</span></th></tr></thead><tbody>
          {d.tickets.map(t => <tr key={t.ticket}><td>{t.ticket}</td><td>{t.title}</td><td className={t.outcome === 'correct' ? 'ok' : 'bad'}>{t.outcomeText}</td><td className="num">{t.technical}</td><td><button className="mini" onClick={() => setModal({ kind: 'review', ticket: t.ticket })}>Review</button></td></tr>)}
          {d.children.map(c => <tr key={c.id}><td>{c.id}</td><td>{c.short} <span className="muted">(related report)</span></td><td className={c.ok ? 'ok' : 'bad'}>{c.text}</td><td /><td /></tr>)}
        </tbody></table>
        <div className="cols">
          <section><h3>By skill</h3><Bars rows={Object.entries(d.bySkill).map(([k, v]) => ({ label: k, ...v }))} /></section>
          <section><h3>By A+ domain</h3><Bars rows={Object.entries(d.byAplus).map(([k, v]) => ({ label: `220-${k.split(':')[0]} ${APLUS_DOMAINS[k]?.name ?? k}`, ...v }))} />
            {d.consequences.length > 0 && <><h3>Consequences</h3><ul>{d.consequences.map((c, i) => <li key={i} className={c.sev === 'major' ? 'bad' : ''}>{c.t} {c.text}</li>)}</ul></>}</section>
        </div>
      </div>
    </Dialog>
  )
}

export function Bars({ rows }: { rows: { label: string; n: number; avg: number }[] }) {
  if (!rows.length) return <p className="hint">No data yet.</p>
  return <ul className="bars">{rows.map(r => <li key={r.label}><span>{r.label} <i>{r.n}</i></span><div className="meter" role="img" aria-label={`${r.label}: average ${r.avg} of 100`}><i style={{ width: `${r.avg}%` }} /></div><b>{r.avg}</b></li>)}</ul>
}

export function EndShift() {
  const { setModal, run, snap } = useStore()
  const open = snap.shift?.tickets.filter(t => !['resolved', 'closed', 'escalated'].includes(t.state)).length ?? 0
  return (
    <Dialog title="End this shift?" onClose={() => setModal(null)} foot={<><button onClick={() => setModal(null)}>Keep working</button><button className="primary" data-testid="confirm-end" onClick={() => { setModal(null); void run({ type: 'shift.end' }) }}>End and debrief</button></>}>
      <p>{open ? `${open} ticket(s) are still open and will be scored as unfinished.` : 'Everything in the queue is handled.'}{snap.shift?.moreToCome ? ' More work was still due to arrive.' : ''}</p>
    </Dialog>
  )
}

const KEYS: [string, string][] = [['J / K', 'Next / previous ticket'], ['A', 'Answer the phone or greet a walk-up'], ['R', 'Reply to the user'], ['N', 'Write a work note'], ['E', 'Resolve or escalate'], ['T', 'Terminal'], ['F', 'Find in the current tool'], ['P', 'Pause or resume'], ['Ctrl K', 'Search tools, people, tickets, guides'], ['Esc', 'Close a dialog']]
export function Help() {
  const { setModal, snap } = useStore()
  return (
    <Dialog title="Help" onClose={() => setModal(null)} foot={<button onClick={() => setModal({ kind: 'tutorial' })}>Show the tutorial</button>}>
      <table className="parts"><tbody>{KEYS.map(([k, l]) => <tr key={k}><td><kbd>{k}</kbd></td><td>{l}</td></tr>)}</tbody></table>
      {snap.shift && <><h3>House rules at {snap.shift.org.name}</h3><ul>{snap.shift.org.policies.map(p => <li key={p}>{p}</li>)}</ul><p className="muted">{snap.shift.org.note}</p></>}
      <h3>How scoring works</h3><p>Code scores the technical side out of 100: resolution 30, root cause evidence 20, verification 15, policy 15, triage 10, SLA 10. Communication and documentation are graded separately on a visible rubric.</p>
    </Dialog>
  )
}

export function Palette() {
  const { setModal, meta, snap, openTool, pick, go } = useStore()
  const [q, setQ] = useState(''), [i, setI] = useState(0)
  const s = snap.shift
  const items: { label: string; sub: string; run: () => void }[] = [
    ...meta.tools.filter(t => !s || s.tier >= t.tier).map(t => ({ label: t.label, sub: 'Tool', run: () => openTool(t.id) })),
    ...(s?.tickets ?? []).filter(t => !t.ringing).map(t => ({ label: `${t.id} ${t.short}`, sub: t.caller, run: () => { go('desk'); pick(t.id) } })),
    ...(s?.tickets ?? []).flatMap(t => (t.person ? [{ label: t.person.name, sub: 'Directory', run: () => openTool('ad', t.person!.sam) }, { label: t.person.device, sub: 'Device', run: () => openTool('inventory', t.person!.device) }] : [])),
    ...meta.kb.map(k => ({ label: `${k.id} ${k.title}`, sub: 'Guide', run: () => go('kb') })),
    { label: 'New shift', sub: 'Page', run: () => go('setup') }, { label: 'Learn', sub: 'Page', run: () => go('learn') }, { label: 'AI connection', sub: 'Page', run: () => go('ai') },
  ]
  const hits = items.filter((x, n) => items.findIndex(y => y.label === x.label && y.sub === x.sub) === n && `${x.label} ${x.sub}`.toLowerCase().includes(q.toLowerCase())).slice(0, 10)
  const choose = (n: number) => { const h = hits[n]; if (h) { setModal(null); h.run() } }
  return (
    <div className="scrim top" onMouseDown={e => { if (e.target === e.currentTarget) setModal(null) }}>
      <div className="palette" role="dialog" aria-modal="true" aria-label="Search">
        <input autoFocus aria-label="Search tools, tickets, people and guides" placeholder="Search tools, tickets, people, guides" value={q} onChange={e => { setQ(e.target.value); setI(0) }}
          onKeyDown={e => { if (e.key === 'ArrowDown') { e.preventDefault(); setI(Math.min(hits.length - 1, i + 1)) } else if (e.key === 'ArrowUp') { e.preventDefault(); setI(Math.max(0, i - 1)) } else if (e.key === 'Enter') choose(i); else if (e.key === 'Escape') setModal(null) }} />
        <ul role="listbox" aria-label="Results">{hits.map((h, n) => <li key={`${h.label}${h.sub}`} role="option" aria-selected={n === i}><button onMouseEnter={() => setI(n)} onClick={() => choose(n)}><b>{h.label}</b><span>{h.sub}</span></button></li>)}{!hits.length && <li className="hint">Nothing found.</li>}</ul>
      </div>
    </div>
  )
}
