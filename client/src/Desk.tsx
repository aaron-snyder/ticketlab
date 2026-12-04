import { useEffect, useRef, useState } from 'react'
import { CATEGORIES, RESOLUTION_CODES, TEAMS } from '../../shared/enums'
import { drafts, mins, useStore, type TicketView } from './api'
import { Tools } from './Tools'

const STATE: Record<string, string> = { new: 'New', in_progress: 'In progress', pending: 'Pending', resolved: 'Resolved', closed: 'Closed', escalated: 'Escalated' }
const CH: Record<string, string> = { ticket: 'Portal', chat: 'Chat', phone: 'Phone', walkup: 'Walk-up' }
const done = (t: TicketView) => ['resolved', 'closed', 'escalated'].includes(t.state)

export function Desk() {
  const { snap, go } = useStore()
  const [hideQueue, setHideQueue] = useState(false)
  const [wide, setWide] = useState(false)
  if (!snap.shift) return <div className="empty"><h1>No shift running</h1><p>Set up a shift to open the queue.</p><button className="primary" onClick={() => go('setup')}>Set up a shift</button></div>
  return (
    <div className={`desk ${hideQueue ? 'noq' : ''} ${wide ? 'widetools' : ''}`}>
      {!hideQueue && <Queue />}
      <section className="pane ticket" aria-label="Ticket"><button className="edge" onClick={() => setHideQueue(!hideQueue)} aria-label={hideQueue ? 'Show queue' : 'Hide queue'}>{hideQueue ? '»' : '«'}</button><TicketPane /></section>
      <section className="pane tools" aria-label="Tools"><Tools wide={wide} setWide={setWide} /></section>
    </div>
  )
}

function Queue() {
  const { snap, pick, run } = useStore()
  const s = snap.shift!
  const [tab, setTab] = useState<'open' | 'done'>('open')
  const [sort, setSort] = useState<'sla' | 'new' | 'priority'>('sla')
  const list = s.tickets.filter(t => (tab === 'open' ? !done(t) : done(t)))
  const sorted = [...list].sort((a, b) => (a.ringing !== b.ringing ? (a.ringing ? -1 : 1) : sort === 'new' ? b.opened - a.opened : sort === 'priority' ? (a.priority ?? 5) - (b.priority ?? 5) : a.sla.resolveLeft - b.sla.resolveLeft))
  const openN = s.tickets.filter(t => !done(t)).length
  const waiting = s.pings.filter(p => p.reply === null)
  return (
    <section className="pane queue" aria-label="Queue">
      {s.calls.map(c => <div key={c.id} className={`call ${c.state}`} role="alert">
        <div><b>{c.state === 'ringing' ? (c.kind === 'phone' ? 'Phone ringing' : 'At your desk') : c.kind === 'phone' ? 'On a call' : 'In person'}</b><span>{c.who}{c.state === 'ringing' ? ` · ${mins(c.left)}` : ''}</span></div>
        {c.state === 'ringing' ? <><button className="good" onClick={() => void run({ type: 'call', call: c.id, action: 'answer' })} data-testid="answer">{c.kind === 'phone' ? 'Answer' : 'Greet'} <kbd>A</kbd></button><button onClick={() => void run({ type: 'call', call: c.id, action: 'decline' })}>{c.kind === 'phone' ? 'Decline' : 'Later'}</button></> : <button onClick={() => void run({ type: 'call', call: c.id, action: 'hangup' })}>{c.kind === 'phone' ? 'Hang up' : 'Say goodbye'}</button>}
      </div>)}
      {waiting.map(p => <Ping key={p.id} id={p.id} from={p.from} text={p.text} t={p.t} />)}
      <div className="qhead">
        <div className="seg" role="tablist" aria-label="Queue filter"><button role="tab" aria-selected={tab === 'open'} onClick={() => setTab('open')}>Open {openN}</button><button role="tab" aria-selected={tab === 'done'} onClick={() => setTab('done')}>Done {s.tickets.length - openN}</button></div>
        <label className="sr" htmlFor="qsort">Sort queue</label>
        <select id="qsort" value={sort} onChange={e => setSort(e.target.value as typeof sort)}><option value="sla">By SLA</option><option value="priority">By priority</option><option value="new">Newest</option></select>
      </div>
      <ul className="qlist" data-testid="queue">
        {sorted.map(t => <li key={t.id}><button className={`qitem ${s.focus === t.id ? 'on' : ''} ${t.unread ? 'unread' : ''}`} aria-current={s.focus === t.id} onClick={() => pick(t.id)} data-testid={`q-${t.id}`}>
          <span className={`pri p${t.priority ?? 0}`} title={t.priority ? `Priority ${t.priority}` : 'Priority not set'}>{t.priority ? `P${t.priority}` : '–'}</span>
          <span className="qmain"><b>{t.short}</b><span>{t.caller} · {CH[t.channel]}{t.live && !t.ringing ? ' · live' : ''}</span></span>
          <span className="qside"><SlaChip t={t} /><span className={`st ${t.state}`}>{STATE[t.state]}</span></span>
        </button></li>)}
      </ul>
      {!sorted.length && <p className="hint">{tab === 'open' ? (s.running ? (s.moreToCome ? 'Queue is clear. More work is on the way.' : 'Queue is clear and no more arrivals are planned. End the shift when ready.') : 'Start the clock to open the desk.') : 'Nothing finished yet.'}</p>}
      {s.config.mode === 'practice' && s.consequences.length > 0 && <div className="conseq"><h3>Consequences</h3>{s.consequences.slice(-4).map((c, i) => <p key={i} className={c.sev}>{c.t} {c.text}</p>)}</div>}
    </section>
  )
}

function Ping({ id, from, text, t }: { id: string; from: string; text: string; t: string }) {
  const { run } = useStore()
  const [v, setV] = useState('')
  return <form className="ping" onSubmit={e => { e.preventDefault(); if (v.trim()) void run({ type: 'ping.reply', ping: id, text: v }) }}><div><b>{from}</b> <span>{t}</span></div><p>{text}</p><div className="row"><input aria-label={`Reply to ${from}`} value={v} onChange={e => setV(e.target.value)} placeholder="Quick reply" /><button>Send</button></div></form>
}

function SlaChip({ t }: { t: TicketView }) {
  if (done(t)) return t.sla.resolveMet === false ? <span className="sla bad">SLA missed</span> : <span className="sla ok">SLA met</span>
  if (t.sla.paused) return <span className="sla">paused</span>
  const l = t.sla.resolveLeft
  return <span className={`sla ${l < 0 ? 'bad' : l < 15 ? 'warn' : ''}`} title={t.sla.provisional ? 'Based on P3 until you set a priority' : 'Time left to resolve'}>{l < 0 ? `late ${mins(-l)}` : mins(l)}</span>
}

const ASKS: [string, string][] = [['Exact message', 'What does the message on your screen say, word for word?'], ['When', 'When did this start?'], ['Who else', 'Is anyone else affected, or only you?'], ['What changed', 'Did anything change recently?'], ['Tried', 'What have you tried already?'], ['Device', 'What is the name on your computer sticker?'], ['Connect', 'May I connect to your screen to take a look?'], ['Restart', 'Please save your work and restart your computer.'], ['Sign out', 'Please save your work, sign out and sign back in.'], ['Try again', 'Could you try it again now and tell me if it is working?']]

function TicketPane() {
  const { snap, ticket: t, run, openTool, setModal, say, ask } = useStore()
  const s = snap.shift!
  const [tab, setTab] = useState<'talk' | 'notes' | 'related' | 'resolve'>('talk')
  const [mode, setMode] = useState<'customer' | 'work'>('customer')
  const [text, setText] = useState('')
  const [hint, setHint] = useState('')
  const end = useRef<HTMLDivElement>(null)
  const id = t?.id
  useEffect(() => { setText(id ? drafts[id]?.talk ?? '' : ''); setHint(''); setTab('talk') }, [id])
  const type = (x: string) => { setText(x); if (id) drafts[id] = { ...drafts[id], talk: x } }
  const n = t?.journal.length ?? 0
  useEffect(() => { end.current?.scrollIntoView({ block: 'nearest' }) }, [n, tab, t?.typing])
  if (!t) return <div className="empty small"><h2>Pick a ticket</h2><p>{s.tickets.length ? 'Choose one from the queue, or press J.' : s.running ? 'Work will arrive shortly.' : 'Press Start shift. Work arrives by portal, chat, phone and walk-up.'}</p></div>
  const closed = t.state === 'closed'
  const upd = (patch: Record<string, unknown>) => void run({ type: 'ticket.update', ticket: t.id, patch } as never)
  const send = async (x: string, kind = mode) => { if (!x.trim()) return; const r = await run(kind === 'customer' ? { type: 'say', ticket: t.id, text: x } : { type: 'ticket.note', ticket: t.id, text: x, kind: 'work' }); if (r !== null && x === text) { delete drafts[t.id]?.talk; setText('') } }
  const talk = t.journal.filter(j => j.kind === 'customer')
  const getHint = async () => { const h = await run<string>({ type: 'hint', ticket: t.id }); if (h) setHint(h) }
  return (
    <>
      <div className="thead">
        <div className="ttitle"><span className="tid">{t.id}</span><h2>{t.short}</h2></div>
        <div className="tmeta"><span className={`st ${t.state}`} data-testid="state">{STATE[t.state]}</span><span className={`pri p${t.priority ?? 0}`}>{t.priority ? `P${t.priority}` : 'No priority'}</span><SlaChip t={t} /><span>{CH[t.channel]} {t.openedText}</span>{t.sla.responseMet === null && <span className="sla warn">reply in {mins(t.sla.responseLeft)}</span>}{t.reopens > 0 && <span className="sla bad">reopened {t.reopens}×</span>}</div>
        {t.person && <div className="who"><b>{t.person.name}</b>{t.person.vip && <span className="tag">VIP</span>}<span>{t.person.title}, {t.person.dept}</span><span>{t.person.location}</span><span>from {t.callerNumber}</span><span title="Remembered from earlier shifts at this site">{t.person.history}</span>
          <button className="link" onClick={() => openTool('ad', t.person!.sam)}>Directory</button>{t.device && <button className="link" onClick={() => openTool('inventory', t.device)}>{t.device}</button>}
        </div>}
        <div className="flags">
          {t.identity && <span className={`flag ${t.identity.ok ? 'ok' : 'bad'}`}>{t.identity.ok ? 'Identity verified' : 'Identity check FAILED'}</span>}
          {t.approvals.map(a => <span key={a.kind} className={`flag ${a.status === 'approved' ? 'ok' : a.status === 'denied' ? 'bad' : ''}`}>{a.kind === 'change' ? 'Change' : `${a.kind.replace('_', ' ')} approval`}: {a.status}</span>)}
          {t.consent && <span className="flag ok">Remote consent</span>}{t.confirmed && <span className="flag ok">User confirmed</span>}{t.reported && <span className="flag ok">Security told</span>}{t.escalation && <span className="flag">{t.escalation.team}: {t.escalation.status}</span>}{t.duplicateOf && <span className="flag">Duplicate of {t.duplicateOf}</span>}{t.problemId && <span className="flag">{t.problemId}</span>}
        </div>
        <div className="triage">
          <label>Type<select value={t.kind} disabled={done(t)} onChange={e => upd({ kind: e.target.value })}><option value="incident">Incident</option><option value="request">Service request</option></select></label>
          <label>Category<select value={t.category ?? ''} disabled={done(t)} onChange={e => upd({ category: e.target.value })} data-testid="category"><option value="" disabled>Choose</option>{CATEGORIES.map(c => <option key={c}>{c}</option>)}</select></label>
          <label>Impact<select value={t.impact ?? ''} disabled={done(t)} onChange={e => upd({ impact: Number(e.target.value) })} data-testid="impact"><option value="" disabled>–</option><option value="1">1 Many people</option><option value="2">2 A group</option><option value="3">3 One person</option></select></label>
          <label>Urgency<select value={t.urgency ?? ''} disabled={done(t)} onChange={e => upd({ urgency: Number(e.target.value) })} data-testid="urgency"><option value="" disabled>–</option><option value="1">1 Work stopped</option><option value="2">2 Work slowed</option><option value="3">3 Can wait</option></select></label>
          <label>State<select value={['in_progress', 'pending'].includes(t.state) ? t.state : ''} disabled={done(t)} onChange={e => upd({ state: e.target.value })}><option value="" disabled>{STATE[t.state]}</option><option value="in_progress">In progress</option><option value="pending">Pending user</option></select></label>
        </div>
        <div className="acts">
          <Menu label="Verify" items={[['Callback to number on file', () => run({ type: 'verify', ticket: t.id, method: 'callback' })], ['Ask their manager', () => run({ type: 'verify', ticket: t.id, method: 'manager' })], ...(t.channel === 'walkup' ? [['Check badge photo', () => run({ type: 'verify', ticket: t.id, method: 'badge' })] as [string, () => unknown]] : [])]} disabled={done(t)} />
          <Menu label="Approvals" items={[['Data owner', () => run({ type: 'approval', ticket: t.id, kind: 'data_owner', reason: '' })], ['Manager', () => run({ type: 'approval', ticket: t.id, kind: 'manager', reason: '' })], ['HR', () => run({ type: 'approval', ticket: t.id, kind: 'hr', reason: '' })], ['Change request…', async () => { const r = await ask({ title: 'Change request', text: 'What will you change, and how will you undo it?', input: '', ok: 'Submit change' }); if (r) await run({ type: 'approval', ticket: t.id, kind: 'change', reason: r }) }]]} disabled={done(t)} />
          <Menu label="Dispatch" items={(['drive', 'memory', 'battery', 'dock', 'cable'] as const).map(p => [`Replace ${p}`, () => (t.device ? run({ type: 'hardware.dispatch', ticket: t.id, device: t.device, part: p }) : say('Set a device first.', 'warn'))])} disabled={done(t)} />
          <button disabled={t.reported || done(t)} onClick={() => void ask({ title: 'Report to Security Operations', text: 'What should they know? Caller details, what was asked, what you did.', input: '', ok: 'Send report' }).then(r => { if (r) void run({ type: 'security.report', ticket: t.id, notes: r }) })} data-testid="report">Report to Security</button>
          {s.config.mode === 'practice' && !done(t) && <button onClick={() => void getHint()} data-testid="hint">Hint{t.hintsUsed ? ` (${t.hintsUsed})` : ''}</button>}
          {t.state === 'resolved' && <><button disabled={t.locked} title={t.locked ? 'Final after the review was opened' : undefined} onClick={() => void run({ type: 'ticket.reopen', ticket: t.id })}>Reopen</button><button onClick={() => void run({ type: 'ticket.close', ticket: t.id })}>Close</button></>}
          {t.reviewable && <button className="primary" title={t.locked ? undefined : 'Opening the review makes this ticket final'} onClick={() => setModal({ kind: 'review', ticket: t.id })} data-testid="review">Review</button>}
        </div>
        {hint && <p className="hintbox" role="status">{hint} <button className="link" onClick={() => setHint('')}>dismiss</button></p>}
      </div>
      <div className="tabs" role="tablist" aria-label="Ticket sections">{([['talk', `Conversation ${talk.length}`], ['notes', `Notes & activity ${t.journal.length - talk.length}`], ['related', 'Related'], ['resolve', 'Resolve / escalate']] as const).map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} data-tab={k} onClick={() => setTab(k)}>{l}</button>)}</div>
      <div className="tbody" role="tabpanel">
        {tab === 'talk' && <div className="talk" aria-live="polite">{t.ringing && <p className="hint">{t.channel === 'phone' ? 'Answer the call to hear what they need.' : 'Greet them to hear what they need.'}</p>}{talk.map((j, i) => <div key={i} className={`msg ${j.by}`}><span>{j.by === 'tech' ? 'You' : j.name} · {j.t}</span><p>{j.text}</p></div>)}{t.typing && <div className="msg user typing"><p>…</p></div>}<div ref={end} /></div>}
        {tab === 'notes' && <div className="notes">{t.journal.filter(j => j.kind !== 'customer').map((j, i) => <div key={i} className={`note ${j.kind} ${j.by}`}><span>{j.t} · {j.kind === 'work' ? 'Work note' : j.name}</span><p>{j.text}</p></div>)}{t.journal.length === talk.length && <p className="hint">No notes yet. Write what you checked and why.</p>}<div ref={end} /></div>}
        {tab === 'related' && <Related t={t} />}
        {tab === 'resolve' && <Resolve key={t.id} t={t} />}
      </div>
      {(tab === 'talk' || tab === 'notes') && !closed && <div className="compose">
        {mode === 'customer' && tab === 'talk' && <div className="asks">{ASKS.map(([l, q]) => <button key={l} title={q} onClick={() => void send(q, 'customer')}>{l}</button>)}</div>}
        <div className="cbox">
          <div className="seg"><button data-mode="customer" aria-pressed={mode === 'customer'} onClick={() => setMode('customer')}>Reply</button><button data-mode="work" aria-pressed={mode === 'work'} onClick={() => setMode('work')}>Work note</button></div>
          <textarea id="composer" aria-label={mode === 'customer' ? `Message to ${t.caller}` : 'Work note'} rows={2} value={text} onChange={e => type(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void send(text) } }} placeholder={mode === 'customer' ? (t.channel === 'phone' && t.live ? `Say something to ${t.caller}…` : `Message ${t.caller}…`) : 'Only IT sees this. What did you check or find?'} />
          <button className="primary" onClick={() => void send(text)} disabled={!text.trim()} data-testid="send">{mode === 'customer' ? 'Send' : 'Save'}</button>
        </div>
      </div>}
    </>
  )
}

function Menu({ label, items, disabled }: { label: string; items: [string, () => unknown][]; disabled?: boolean }) {
  const ref = useRef<HTMLDetailsElement>(null)
  useEffect(() => { const close = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) ref.current.open = false }; document.addEventListener('mousedown', close); return () => document.removeEventListener('mousedown', close) }, [])
  if (disabled) return <button disabled>{label}</button>
  return <details className="menu" ref={ref} onKeyDown={e => { if (e.key === 'Escape') ref.current!.open = false }}><summary data-testid={`menu-${label.toLowerCase()}`}>{label} ▾</summary><div>{items.map(([l, f]) => <button key={l} onClick={() => { ref.current!.open = false; void f() }}>{l}</button>)}</div></details>
}

function Related({ t }: { t: TicketView }) {
  const { snap, run, meta } = useStore()
  const s = snap.shift!
  const [title, setTitle] = useState('')
  const others = s.tickets.filter(x => x.id !== t.id && !x.ringing)
  return (
    <div className="related">
      <h3>Same issue as another ticket</h3>
      <div className="row"><select aria-label="Original ticket" value={t.duplicateOf ?? ''} onChange={e => void run({ type: 'ticket.link', ticket: t.id, to: e.target.value, rel: 'duplicate' })} data-testid="dup"><option value="" disabled>Link as duplicate of…</option>{others.map(o => <option key={o.id} value={o.id}>{o.id} {o.short}</option>)}</select>{(t.duplicateOf || t.problemId) && <button onClick={() => void run({ type: 'ticket.unlink', ticket: t.id })}>Unlink</button>}</div>
      <h3>Problem record (shared cause)</h3>
      {s.problems.length > 0 && <div className="row"><select aria-label="Problem record" value={t.problemId ?? ''} onChange={e => void run({ type: 'ticket.link', ticket: t.id, to: e.target.value, rel: 'problem' })} data-testid="prob"><option value="" disabled>Link to problem…</option>{s.problems.map(p => <option key={p.id} value={p.id}>{p.id} {p.title} ({p.tickets.length})</option>)}</select></div>}
      <form className="row" onSubmit={e => { e.preventDefault(); if (title.trim().length > 2) void run({ type: 'problem.create', ticket: t.id, title }).then(() => setTitle('')) }}><input aria-label="New problem title" value={title} onChange={e => setTitle(e.target.value)} placeholder="New problem, e.g. Printing down on 2nd floor" data-testid="newprob" /><button disabled={title.trim().length < 3}>Create and link</button></form>
      <h3>Guides used</h3>
      <div className="row"><select aria-label="Attach a guide" value="" onChange={e => void run({ type: 'ticket.kb', ticket: t.id, kb: e.target.value })}><option value="" disabled>Attach a guide…</option>{meta.kb.map(k => <option key={k.id} value={k.id}>{k.id} {k.title}</option>)}</select></div>
      <ul className="plain">{t.kb.map(k => <li key={k}>{k} {meta.kb.find(x => x.id === k)?.title}</li>)}</ul>
    </div>
  )
}

function Resolve({ t }: { t: TicketView }) {
  const { run, meta } = useStore()
  const d0 = drafts[t.id]?.resolve
  const [kind, setKind] = useState<'resolve' | 'escalate'>(d0?.kind ?? 'resolve')
  const [code, setCode] = useState<string>(d0?.code ?? 'Fixed'), [team, setTeam] = useState<string>(d0?.team ?? ''), [cause, setCause] = useState(d0?.cause ?? ''), [q, setQ] = useState(''), [notes, setNotes] = useState(d0?.notes ?? '')
  useEffect(() => { drafts[t.id] = { ...drafts[t.id], resolve: { kind, code, team, cause, notes } } }, [t.id, kind, code, team, cause, notes])
  if (done(t)) return <div className="related"><h3>{t.resolution?.code ?? STATE[t.state]}</h3><p>{t.resolution?.notes}</p><p className="muted">Cause: {t.resolution ? meta.causes[t.resolution.cause] ?? t.resolution.cause : 'none'}</p></div>
  const causes = Object.entries(meta.causes).filter(([, l]) => l.toLowerCase().includes(q.toLowerCase()))
  const missing = [!t.category && 'category', (!t.impact || !t.urgency) && 'impact and urgency', !cause && 'cause code', notes.trim().length < 5 && 'notes', kind === 'escalate' && !team && 'team'].filter(Boolean)
  const go = () => void run(kind === 'resolve' ? { type: 'ticket.resolve', ticket: t.id, code: code as 'Fixed', cause, notes } : { type: 'ticket.escalate', ticket: t.id, team: team as 'Infrastructure', cause, notes })
  return (
    <div className="related resolve">
      <div className="seg"><button aria-pressed={kind === 'resolve'} onClick={() => setKind('resolve')}>Resolve</button><button aria-pressed={kind === 'escalate'} onClick={() => setKind('escalate')} data-testid="tab-escalate">Escalate</button></div>
      {kind === 'resolve' ? <label>Outcome<select value={code} onChange={e => setCode(e.target.value)} data-testid="rescode">{RESOLUTION_CODES.map(c => <option key={c}>{c}</option>)}</select></label> : <label>Team<select value={team} onChange={e => setTeam(e.target.value)} data-testid="team"><option value="" disabled>Choose a team</option>{TEAMS.map(x => <option key={x}>{x}</option>)}</select></label>}
      <label>Find a cause code<input value={q} onChange={e => setQ(e.target.value)} placeholder="Type to filter, e.g. dns" data-testid="causeq" /></label>
      <label>Cause code<select size={5} value={cause} onChange={e => setCause(e.target.value)} data-testid="cause">{causes.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
      <label>{kind === 'resolve' ? 'Resolution notes (the user sees these)' : 'Handoff notes: impact, what you checked, what you found'}<textarea rows={4} value={notes} onChange={e => setNotes(e.target.value)} data-testid="resnotes" /></label>
      <button className="primary" disabled={missing.length > 0} onClick={go} data-testid="dores">{kind === 'resolve' ? 'Resolve ticket' : 'Escalate ticket'}</button>
      {missing.length > 0 && <p className="hint">Still needed: {missing.join(', ')}.</p>}
    </div>
  )
}
