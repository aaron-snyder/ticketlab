import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiError, cmd, Ctx, get, post, type Meta, type Ask, type Modal, type Page, type Snapshot, type Store } from './api'
import { AiScreen } from './AiScreen'
import { Desk } from './Desk'
import { Kb } from './Kb'
import { Learn } from './Learn'
import { AskDialog, Debrief, EndShift, Help, Palette, Review } from './Modals'
import { Setup } from './Setup'
import { TopBar } from './TopBar'
import { Tutorial } from './Tutorial'
import type { Cmd } from '../../shared/schemas'

type Toast = { id: string; text: string; tone: string }
const NAV: { id: Page; label: string; icon: string }[] = [{ id: 'desk', label: 'Desk', icon: 'M3 5h18v11H3zM8 20h8M12 16v4' }, { id: 'kb', label: 'Guides', icon: 'M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3zM9 9h6M9 13h6' }, { id: 'learn', label: 'Learn', icon: 'M4 20V10M10 20V4M16 20v-7M22 20H2' }, { id: 'ai', label: 'AI', icon: 'M5 5h14v10H9l-4 4z' }, { id: 'setup', label: 'New shift', icon: 'M12 5v14M5 12h14' }]

export function App() {
  const [snap, setSnap] = useState<Snapshot | null>(null)
  const [meta, setMeta] = useState<Meta | null>(null)
  const [now, setNow] = useState(0)
  const [page, setPage] = useState<Page>('desk')
  const [tool, setTool] = useState<Store['tool']>({ id: 'ad' })
  const [modal, setModal] = useState<Modal | null>(null)
  const [toasts, setToasts] = useState<Toast[]>([])
  const [pairing, setPairing] = useState(false)
  const [lost, setLost] = useState(false)
  const [asking, setAsking] = useState<{ q: Ask; done: (v: string | null) => void } | null>(null)
  const rev = useRef(-1)
  const seen = useRef<{ shift: string; id: number } | null>(null)

  const say = useCallback((text: string, tone = 'info') => {
    const id = `${Date.now()}-${Math.random()}`
    setToasts(t => [...t.slice(-3), { id, text, tone }])
    setTimeout(() => setToasts(t => t.filter(x => x.id !== id)), tone === 'bad' ? 8000 : 5000)
  }, [])

  const busy = useRef(false), again = useRef(false)
  const refresh = useCallback(async () => {
    if (busy.current) { again.current = true; return }
    busy.current = true
    try {
      do { again.current = false; const s = await get<Snapshot>('/api/view'); rev.current = s.rev; setSnap(s); if (s.shift) setNow(s.shift.now); setLost(false) } while (again.current)
    } catch (e) { if (e instanceof ApiError && e.status === 401) setPairing(true); else setLost(true) } finally { busy.current = false }
  }, [])

  useEffect(() => {
    let es: EventSource | null = null, stop = false
    const open = async () => {
      try { const h = await get<{ paired: boolean }>('/api/hello'); if (!h.paired) { setPairing(true); return } } catch { setLost(true); if (!stop) setTimeout(() => void open(), 2000); return }
      setPairing(false)
      setMeta(await get<Meta>('/api/meta'))
      await refresh()
      es = new EventSource('/api/events')
      es.onmessage = e => { const d = JSON.parse(e.data as string) as { rev: number; now: number }; setNow(d.now); if (d.rev !== rev.current) void refresh() }
      es.onerror = () => setLost(true)
      es.onopen = () => { setLost(false); void refresh() }
    }
    void open()
    return () => { stop = true; es?.close() }
  }, [refresh, pairing])

  // shift notices become toasts once
  const shift = snap?.shift ?? null
  useEffect(() => {
    if (!shift) return
    const last = shift.toasts[shift.toasts.length - 1]?.id ?? 0
    if (!seen.current || seen.current.shift !== shift.id) { seen.current = { shift: shift.id, id: last }; return }
    for (const t of shift.toasts) if (t.id > seen.current.id) say(t.text, t.tone)
    seen.current.id = Math.max(seen.current.id, last)
  }, [shift, say])

  const theme = snap?.settings.theme ?? 'system'
  useEffect(() => { const r = document.documentElement; if (theme === 'system') r.removeAttribute('data-theme'); else r.setAttribute('data-theme', theme) }, [theme])
  useEffect(() => { if (shift?.ended) setModal(m => m ?? { kind: 'debrief' }) }, [shift?.ended, shift?.id])
  const tutorialDone = snap?.settings.tutorialDone
  useEffect(() => { if (shift?.config.demo && tutorialDone === false && !shift.ended) setModal({ kind: 'tutorial' }) }, [shift?.config.demo, shift?.ended, tutorialDone])

  const run = useCallback(async <T,>(c: Cmd, quiet = false): Promise<T | null> => {
    try { const r = await cmd<T>(c); if (c.type !== 'tool.view') await refresh(); return r ?? (true as T) } catch (e) { if (!quiet) say(e instanceof Error ? e.message : 'That did not work.', 'bad'); return null }
  }, [refresh, say])

  const ask = useCallback((q: Ask) => new Promise<string | null>(done => setAsking({ q, done })), [])
  const inProgress = !!shift && !shift.ended && shift.now > shift.start
  const mayReplace = useCallback(async () => !inProgress || (await ask({ title: 'Replace the current shift?', text: 'The shift in progress will be abandoned without a score.', ok: 'Start new shift', danger: true })) !== null, [inProgress, ask])
  const pick = useCallback((id: string | null) => { void run({ type: 'focus', ticket: id }) }, [run])
  const openTool = useCallback((id: string, sel?: string, tab?: string) => { setPage('desk'); setTool({ id, sel, tab }) }, [])
  const ticket = shift?.tickets.find(t => t.id === shift.focus) ?? null

  // keyboard
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setModal(m => m?.kind === 'palette' ? null : { kind: 'palette' }); return }
      if (e.key === 'Escape' && modal && modal.kind !== 'tutorial') { setModal(null); return }
      const el = e.target as HTMLElement
      if (modal || asking || e.ctrlKey || e.metaKey || e.altKey || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) return
      if (!shift) return
      const open = shift.tickets.filter(t => !['closed', 'resolved', 'escalated'].includes(t.state))
      const i = open.findIndex(t => t.id === shift.focus)
      const focusOn = (sel: string) => { e.preventDefault(); setPage('desk'); setTimeout(() => document.querySelector<HTMLElement>(sel)?.focus(), 30) }
      switch (e.key) {
        case 'j': case 'k': { if (!open.length) return; e.preventDefault(); const n = e.key === 'j' ? Math.min(open.length - 1, i + 1) : Math.max(0, i < 0 ? 0 : i - 1); pick(open[n].id); break }
        case 'r': focusOn('#composer'); document.querySelector<HTMLElement>('[data-mode="customer"]')?.click(); break
        case 'n': document.querySelector<HTMLElement>('[data-mode="work"]')?.click(); focusOn('#composer'); break
        case 't': openTool('terminal'); focusOn('#term-input'); break
        case 'f': focusOn('#nav-filter'); break
        case 'p': if (!shift.ended) void run({ type: 'clock', running: !shift.running }); break
        case 'a': { const c = shift.calls.find(x => x.state === 'ringing'); if (c) void run({ type: 'call', call: c.id, action: 'answer' }); break }
        case 'e': document.querySelector<HTMLElement>('[data-tab="resolve"]')?.click(); break
        case '?': setModal({ kind: 'help' }); break
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [shift, modal, asking, pick, run, openTool])

  if (pairing) return <Pair done={() => setPairing(false)} />
  if (!snap || !meta) return <div className="boot">{lost ? 'TicketLab is not answering. Is the server still running?' : 'Opening the desk…'}</div>

  const store: Store = { snap, meta, now, page, go: setPage, run, refresh, say, tool, openTool, ticket, pick, modal, setModal, ask, mayReplace }
  return (
    <Ctx.Provider value={store}>
      <a className="skip" href="#main">Skip to desk</a>
      <div className="app">
        <TopBar />
        <nav className="rail" aria-label="Sections">
          {NAV.map(n => <button key={n.id} className={page === n.id ? 'on' : ''} aria-current={page === n.id ? 'page' : undefined} onClick={() => setPage(n.id)} data-testid={`nav-${n.id}`}><svg viewBox="0 0 24 24" aria-hidden="true"><path d={n.icon} /></svg>{n.label}</button>)}
          <span className="grow" />
          <button onClick={() => setModal({ kind: 'help' })}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 9a3 3 0 1 1 4 2.8c-.8.4-1 .9-1 2.2M12 18v.5" /></svg>Help</button>
        </nav>
        <main id="main" tabIndex={-1}>
          {page === 'desk' && <Desk />}
          {page === 'kb' && <Kb />}
          {page === 'learn' && <Learn />}
          {page === 'ai' && <AiScreen />}
          {page === 'setup' && <Setup />}
        </main>
      </div>
      {modal?.kind === 'review' && <Review id={modal.ticket} />}
      {modal?.kind === 'debrief' && <Debrief />}
      {modal?.kind === 'help' && <Help />}
      {modal?.kind === 'palette' && <Palette />}
      {modal?.kind === 'end' && <EndShift />}
      {modal?.kind === 'tutorial' && <Tutorial />}
      {asking && <AskDialog q={asking.q} done={v => { asking.done(v); setAsking(null) }} />}
      <div className="toasts" role="status" aria-live="polite">{toasts.map(t => <div key={t.id} className={`toast ${t.tone}`}>{t.text}</div>)}</div>
      {lost && <div className="lost" role="alert">Lost contact with the TicketLab server. Trying again…</div>}
    </Ctx.Provider>
  )
}

function Pair({ done }: { done: () => void }) {
  const [code, setCode] = useState(''), [err, setErr] = useState('')
  const go = async (e: React.FormEvent) => { e.preventDefault(); try { await post('/api/pair', { code }); done() } catch (x) { setErr(x instanceof Error ? x.message : 'Failed.') } }
  return <div className="boot"><form className="card pair" onSubmit={e => void go(e)}><h1>Pair this device</h1><p>Enter the 6 digit code shown in the TicketLab window on your PC.</p><label>Pairing code<input inputMode="numeric" autoComplete="off" maxLength={6} value={code} onChange={e => setCode(e.target.value.replace(/\D/g, ''))} autoFocus /></label><button className="primary" disabled={code.length !== 6}>Pair</button>{err && <p className="err" role="alert">{err}</p>}</form></div>
}
