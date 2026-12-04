import { hm, mins, post, useStore } from './api'

export function TopBar() {
  const { snap, now, run, setModal, go, refresh } = useStore()
  const s = snap.shift, ai = snap.ai
  const pct = s ? Math.min(100, Math.max(0, ((now - s.start) / (s.end - s.start)) * 100)) : 0
  const risk = s?.tickets.filter(t => !['resolved', 'closed', 'escalated'].includes(t.state) && t.sla.resolveMet !== false && t.sla.resolveLeft < 15).length ?? 0
  const open = s?.tickets.filter(t => !['resolved', 'closed', 'escalated'].includes(t.state)).length ?? 0
  const theme = async () => { const order = ['system', 'light', 'dark'] as const; const n = order[(order.indexOf(snap.settings.theme) + 1) % 3]; await post('/api/settings', { theme: n }); await refresh() }
  const aiLabel = ai.mode === 'limit' ? 'Plan limit: offline' : ai.mode === 'blocked' ? 'AI blocked: offline' : s?.config.useAi && ai.mode === 'ready' ? `AI ${ai.calls}/${ai.cap}` : 'Offline'
  return (
    <header className="top">
      <div className="brand"><img src="/icon.svg" alt="" width="22" height="22" /><b>TicketLab</b></div>
      {s && <div className="org"><b>{s.org.name}</b><span>{s.config.tier === 'mixed' ? 'All tiers' : `Tier ${s.tier}`} · {s.config.mode}{s.config.demo ? ' · demo' : ''}</span></div>}
      {s && <div className="clockbox">
        <time className="clock" data-testid="clock">{hm(now)}</time>
        <div className="bar" role="progressbar" aria-label="Shift progress" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100}><i style={{ width: `${pct}%` }} /></div>
        <span className="left">{s.ended ? 'ended' : now > s.end ? `overtime ${mins(now - s.end)}` : `${mins(s.end - now)} left`}</span>
      </div>}
      {s && !s.ended && <div className="ctl">
        <button className={s.running ? '' : 'primary'} onClick={() => void run({ type: 'clock', running: !s.running })} data-testid="playpause">{s.running ? 'Pause' : now === s.start ? 'Start shift' : 'Resume'}</button>
        <label className="sr" htmlFor="speed">Time speed</label>
        <select id="speed" value={s.speed} onChange={e => void run({ type: 'clock', speed: Number(e.target.value) })}>{[...new Set([1, 2, 4, 6, 10, 20, 40, s.speed])].sort((a, b) => a - b).map(x => <option key={x} value={x}>{x}×</option>)}</select>
        <button onClick={() => void run({ type: 'clock.skip', minutes: 5 })} title="Skip ahead 5 minutes" data-testid="skip">+5 min</button>
      </div>}
      <span className="grow" />
      {s && <span className="stat"><b>{open}</b> open</span>}
      {risk > 0 && <span className="stat warn"><b>{risk}</b> near SLA</span>}
      <button className={`chip ${ai.mode === 'limit' || ai.mode === 'blocked' ? 'warn' : ''}`} onClick={() => go('ai')} title={ai.note} data-testid="ai-chip">{aiLabel}{ai.active > 0 ? ' …' : ''}</button>
      <button className="chip" onClick={() => setModal({ kind: 'palette' })}>Search <kbd>Ctrl K</kbd></button>
      <button className="chip" onClick={() => void theme()} aria-label={`Theme: ${snap.settings.theme}. Change theme`}>{snap.settings.theme === 'system' ? 'Auto' : snap.settings.theme === 'light' ? 'Light' : 'Dark'}</button>
      {s && (s.ended ? <button className="primary" onClick={() => setModal({ kind: 'debrief' })}>Debrief</button> : <button onClick={() => setModal({ kind: 'end' })} data-testid="end-shift">End shift</button>)}
    </header>
  )
}
