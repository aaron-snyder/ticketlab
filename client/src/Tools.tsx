import { useCallback, useEffect, useRef, useState } from 'react'
import type { ActionDef, Block } from '../../engine/types'
import type { TermResult } from '../../engine/terminal'
import { useStore, type ToolView } from './api'

const ICON: Record<string, string> = {
  ad: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 20c1-4 4-6 8-6s7 2 8 6', inventory: 'M4 5h16v10H4zM2 19h20', remote: 'M3 4h18v12H3zM8 20h8M10 8l4 3-4 3z', devmgr: 'M8 4v4M16 4v4M5 8h14v5a7 7 0 0 1-14 0zM12 20v2',
  services: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2', events: 'M5 3h11l3 3v15H5zM9 9h6M9 13h6M9 17h3', printers: 'M7 9V3h10v6M5 9h14v8H5zM8 14h8v7H8z', network: 'M12 3v6M5 21v-6h14v6M12 9v6M9 3h6v4H9zM3 21h4M17 21h4', cloud: 'M7 18a4 4 0 0 1 0-8 6 6 0 0 1 11-1 4.5 4.5 0 0 1 0 9z', mdm: 'M7 2h10v20H7zM11 18h2', backup: 'M4 6h16v4H4zM4 14h16v4H4zM8 8h.1M8 16h.1', infra: 'M4 4h16v5H4zM4 11h16v5H4zM12 16v5M7 21h10', terminal: 'M3 4h18v16H3zM7 9l3 3-3 3M12 15h5',
}

export function Tools({ wide, setWide }: { wide: boolean; setWide: (w: boolean) => void }) {
  const { meta, tool, openTool, snap, ticket } = useStore()
  // Open on what the current ticket is about.
  const start = (id: string) => (['inventory', 'remote', 'devmgr', 'services', 'events', 'network', 'mdm'].includes(id) ? ticket?.device || undefined : ['ad', 'cloud'].includes(id) ? ticket?.person?.sam : undefined)
  const tier = snap.shift!.tier
  return (
    <>
      <div className="toolbar" role="tablist" aria-label="Tools">
        {meta.tools.map(t => <button key={t.id} role="tab" aria-selected={tool.id === t.id} title={tier < t.tier ? `${t.label} (Tier ${t.tier})` : t.label} aria-label={t.label} disabled={tier < t.tier} onClick={() => openTool(t.id, start(t.id))} data-testid={`tool-${t.id}`}><svg viewBox="0 0 24 24" aria-hidden="true"><path d={ICON[t.id]} /></svg></button>)}
        <button className="widen" onClick={() => setWide(!wide)} aria-label={wide ? 'Narrow tools' : 'Widen tools'} title={wide ? 'Narrow' : 'Widen'}>{wide ? '⇥' : '⇤'}</button>
      </div>
      {tool.id === 'terminal' ? <Terminal /> : <Tool key={tool.id} />}
    </>
  )
}

function Tool() {
  const { tool, openTool, run, say, snap, ticket, ask } = useStore()
  const [view, setView] = useState<ToolView | null>(null)
  const [filter, setFilter] = useState('')
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const { id, sel, tab } = tool
  // Only the newest request may paint, so a slow earlier answer cannot undo a click.
  const seq = useRef(0)
  const load = useCallback(async () => { const n = ++seq.current; const v = await run<ToolView>({ type: 'tool.view', tool: id, sel, tab }); if (v && n === seq.current) setView(v) }, [run, id, sel, tab])
  useEffect(() => { setMsg(null); void load() }, [load])
  const rev = snap.rev
  const first = useRef(true)
  useEffect(() => { if (first.current) { first.current = false; return } const h = setTimeout(() => void load(), 250); return () => clearTimeout(h) }, [rev, load])

  const act = async (a: ActionDef, extra: Record<string, string | number | boolean>) => {
    if (a.confirm && (await ask({ title: a.label, text: a.confirm, ok: a.label, danger: a.danger })) === null) return
    const r = await run<{ ok: boolean; msg: string }>({ type: 'tool.act', action: a.id, params: { ...a.fixed, ...extra } })
    if (r) { setMsg({ ok: r.ok, text: r.msg }); await load() }
  }
  const pin = () => {
    if (!view || !ticket) return say('Pick a ticket first.', 'warn')
    const lines = view.blocks.flatMap(b => (b.type === 'props' ? b.rows.map(r => `${r.k}: ${r.v}`) : b.type === 'table' ? b.rows.slice(0, 8).map(r => r.cells.join(' | ')) : b.type === 'note' ? [b.text] : []))
    void run({ type: 'pin', ticket: ticket.id, text: `${view.title}${view.subtitle ? ` › ${view.subtitle}` : ''}\n${lines.join('\n')}`.slice(0, 2900) }).then(() => say('Saved to work notes.', 'good'))
  }
  if (!view || view.tool !== id) return <div className="empty small">Loading…</div>
  const nav = view.nav.filter(n => `${n.label} ${n.sub ?? ''}`.toLowerCase().includes(filter.toLowerCase()))
  return (
    <div className="tool">
      <aside className="tnav">
        <input id="nav-filter" aria-label={`Filter ${view.title}`} placeholder={`Find in ${view.title}`} value={filter} onChange={e => setFilter(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && nav[0]) openTool(id, nav[0].id) }} />
        <ul>{nav.map(n => <li key={n.id}><button className={view.sel === n.id ? 'on' : ''} onClick={() => openTool(id, n.id)} data-testid={`nav-${n.id}`}><b>{n.label}</b>{n.sub && <span>{n.sub}</span>}</button></li>)}</ul>
      </aside>
      <div className="tview" data-testid="toolview">
        <div className="tvhead"><h2>{view.title}{view.subtitle && <span> › {view.subtitle}</span>}</h2>{view.sel && <button className="link" onClick={pin} title="Copy what you see into the ticket's work notes">Save to ticket</button>}</div>
        {view.tabs.length > 0 && <div className="tabs" role="tablist">{view.tabs.map(t => <button key={t.id} role="tab" aria-selected={view.tab === t.id} onClick={() => openTool(id, sel, t.id)} data-testid={`ttab-${t.id}`}>{t.label}</button>)}</div>}
        {msg && <p className={`result ${msg.ok ? 'ok' : 'bad'}`} role="status" data-testid="result">{msg.text}</p>}
        {view.blocks.map((b, i) => <BlockView key={i} b={b} act={act} go={openTool} />)}
      </div>
    </div>
  )
}

type Act = (a: ActionDef, extra: Record<string, string | number | boolean>) => Promise<void>
function BlockView({ b, act, go }: { b: Block; act: Act; go: (t: string, s?: string) => void }) {
  if (b.type === 'note') return <p className={`tnote ${b.tone ?? ''}`}>{b.text}</p>
  if (b.type === 'props') return <div className="props">{b.title && <h3>{b.title}</h3>}<dl>{b.rows.map((r, i) => <div key={i}><dt>{r.k}</dt><dd className={r.tone ?? ''}>{r.v}</dd></div>)}</dl></div>
  if (b.type === 'actions') return <div className="actions">{b.title && <h3>{b.title}</h3>}<div>{b.actions.map((a, i) => <ActionButton key={`${a.id}-${i}-${a.label}`} a={a} act={act} />)}</div></div>
  if (b.type === 'desktop') return <div className={`desktop ${b.wallpaper}`} role="img" aria-label={`Desktop of ${b.user}`}><div className="dicons">{b.icons.map(i => <span key={i}>{i}</span>)}</div>{b.windows.map((w, i) => <div key={i} className="win" style={{ top: 34 + i * 26, left: 120 + i * 30 }}><b>{w.title}</b><p>{w.text}</p><i>OK</i></div>)}<div className="dtask"><span>{b.user}</span><span className="grow" />{b.tray.map(t => <span key={t}>{t}</span>)}</div></div>
  return (
    <div className="tbl">{b.title && <h3>{b.title}</h3>}
      {b.rows.length === 0 ? <p className="hint">{b.empty ?? 'Nothing to show.'}</p> : <div className="scroll"><table><thead><tr>{b.cols.map(c => <th key={c} scope="col">{c}</th>)}{b.rows.some(r => r.actions?.length || r.go) && <th scope="col"><span className="sr">Actions</span></th>}</tr></thead>
        <tbody>{b.rows.map((r, i) => <tr key={`${i}-${r.cells[0]}`} className={r.tone ?? ''}>{r.cells.map((c, j) => <td key={j}>{c}</td>)}{(r.actions?.length || r.go) && <td className="ra"><div>{r.actions?.map((a, k) => <ActionButton key={`${a.id}-${k}`} a={a} act={act} small />)}{r.go && <button className="mini" onClick={() => go(r.go!.tool, r.go!.sel)}>Open</button>}</div></td>}</tr>)}</tbody></table></div>}
    </div>
  )
}

function ActionButton({ a, act, small }: { a: ActionDef; act: Act; small?: boolean }) {
  const init = () => Object.fromEntries((a.params ?? []).map(p => [p.name, p.def ?? (p.type === 'bool' ? false : p.type === 'select' ? p.options?.[0]?.v ?? '' : '')]))
  const [open, setOpen] = useState(false)
  const [v, setV] = useState<Record<string, string | number | boolean>>(init)
  const tid = `act-${a.id}${a.fixed ? `-${Object.values(a.fixed).join('-')}` : ''}`
  if (!a.params?.length) return <button className={`${small ? 'mini' : ''} ${a.danger ? 'danger' : ''}`} onClick={() => void act(a, {})} data-testid={tid}>{a.label}</button>
  return (
    <span className={`pform ${open ? 'open' : ''}`}>
      <button className={`${small ? 'mini' : ''} ${a.danger ? 'danger' : ''}`} aria-expanded={open} onClick={() => { setV(init()); setOpen(!open) }} data-testid={tid}>{a.label}…</button>
      {open && <form onSubmit={e => { e.preventDefault(); setOpen(false); void act(a, v) }}>
        {a.params.map(p => <label key={p.name}>{p.label}{p.type === 'select' ? <select name={p.name} value={String(v[p.name])} onChange={e => setV({ ...v, [p.name]: e.target.value })}>{p.options?.map(o => <option key={o.v} value={o.v}>{o.l}</option>)}</select> : p.type === 'bool' ? <input name={p.name} type="checkbox" checked={!!v[p.name]} onChange={e => setV({ ...v, [p.name]: e.target.checked })} /> : <input name={p.name} value={String(v[p.name] ?? '')} onChange={e => setV({ ...v, [p.name]: e.target.value })} />}</label>)}
        <button className="primary">Apply</button>
      </form>}
    </span>
  )
}

// ---------- terminal ----------
interface Line { p: string; cmd: string; out: string; ok: boolean }
const saved: { lines: Line[]; on: string; hist: string[]; shift: string } = { lines: [], on: '', hist: [], shift: '' }
function Terminal() {
  const { run, meta, snap, ticket, say } = useStore()
  const shift = snap.shift!.id
  if (saved.shift !== shift) { saved.shift = shift; saved.lines = []; saved.on = meta.admin; saved.hist = [] }
  const [lines, setLines] = useState(saved.lines), [on, setOn] = useState(saved.on), [v, setV] = useState(''), [hi, setHi] = useState(-1)
  const end = useRef<HTMLDivElement>(null)
  useEffect(() => { saved.lines = lines; saved.on = on; end.current?.scrollIntoView({ block: 'nearest' }) }, [lines, on])
  const prompt = on === meta.admin ? 'PS C:\\Admin>' : `[${on}] PS C:\\>`
  const exec = async () => {
    const line = v.trim()
    setV(''); setHi(-1)
    if (!line) return
    saved.hist = [line, ...saved.hist.filter(h => h !== line)].slice(0, 60)
    const r = await run<TermResult>({ type: 'term', line, on })
    if (!r) return
    setOn(r.on)
    setLines(l => (r.clear ? [] : [...l.slice(-120), { p: prompt, cmd: line, out: r.out, ok: r.ok }]))
  }
  const key = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') { e.preventDefault(); void exec() }
    else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); const n = e.key === 'ArrowUp' ? Math.min(saved.hist.length - 1, hi + 1) : hi - 1; setHi(Math.max(-1, n)); setV(n < 0 ? '' : saved.hist[n] ?? '') }
    else if (e.key === 'Tab' && v && !v.includes(' ')) { const m = meta.commands.find(c => c.toLowerCase().startsWith(v.toLowerCase())); if (m) { e.preventDefault(); setV(`${m} `) } }
    else if (e.key === 'Escape') (e.target as HTMLElement).blur()
  }
  const last = lines[lines.length - 1]
  return (
    <div className="term" onClick={e => { if (!window.getSelection()?.toString() && (e.target as HTMLElement).tagName !== 'BUTTON') document.getElementById('term-input')?.focus() }}>
      <div className="termbar"><b>{on}</b><span>Simulated shell. Type help. Nothing here runs on your PC.</span>{ticket?.device && on === meta.admin && <button className="mini" onClick={() => void run<TermResult>({ type: 'term', line: `Enter-PSSession ${ticket.device}`, on }).then(r => { if (r) { setOn(r.on); setLines(l => [...l, { p: prompt, cmd: `Enter-PSSession ${ticket.device}`, out: r.out, ok: r.ok }]) } })}>Connect to {ticket.device}</button>}{on !== meta.admin && <button className="mini" onClick={() => setOn(meta.admin)}>Disconnect</button>}{last && <button className="mini" onClick={() => { if (!ticket) return say('Pick a ticket first.', 'warn'); void run({ type: 'pin', ticket: ticket.id, text: `${last.p} ${last.cmd}\n${last.out}`.slice(0, 2900) }).then(() => say('Saved to work notes.', 'good')) }}>Save last to ticket</button>}</div>
      <div className="termout" aria-live="polite" data-testid="termout">{lines.map((l, i) => <div key={i}><span className="tp">{l.p}</span> {l.cmd}{'\n'}{l.out && <span className={l.ok ? '' : 'terr'}>{l.out}{'\n'}</span>}</div>)}<div ref={end} /></div>
      <label className="termin"><span className="tp">{prompt}</span><input id="term-input" aria-label="Terminal command" autoComplete="off" spellCheck={false} value={v} onChange={e => setV(e.target.value)} onKeyDown={key} /></label>
    </div>
  )
}
