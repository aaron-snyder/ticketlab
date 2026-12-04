import { useState } from 'react'
import { FOCUS, type Focus, type JobType } from '../../shared/enums'
import type { ShiftConfig } from '../../shared/schemas'
import { ORGS } from '../../engine/org'
import { post, useStore } from './api'

const JOBS: { id: JobType; label: string }[] = [{ id: 'corporate', label: 'Corporate help desk' }, { id: 'msp', label: 'Managed service provider' }, { id: 'hospital', label: 'Hospital' }, { id: 'school', label: 'School district' }, { id: 'city', label: 'City government' }, { id: 'police', label: 'Law enforcement' }, { id: 'hotel', label: 'Hotel / resort' }, { id: 'custom', label: 'Custom' }]
const TIERS = { '1': 'Accounts, printers, basics', '2': 'Endpoints, directory, networking, deployment', '3': 'Servers, DNS/DHCP, policy, backups, outages', mixed: 'Everything, full rights' } as const
const FL: Record<Focus, string> = { accounts: 'Accounts', printing: 'Printing', network: 'Network', endpoint: 'Endpoint', software: 'Software', email: 'Email', security: 'Security', servers: 'Servers', backup: 'Backup', requests: 'Requests' }
const newSeed = () => Math.random().toString(36).slice(2, 8)

export function Setup() {
  const { snap, refresh, go, say, setModal, ask } = useStore()
  const [c, setC] = useState<ShiftConfig>({ jobType: 'corporate', tier: '1', lengthMin: 120, speed: 4, volume: 6, difficulty: 'normal', interruptions: 'some', focus: [], mode: 'practice', seed: newSeed(), site: 'HQ1', useAi: snap.ai.mode === 'ready', aiCap: snap.settings.aiCap })
  const [cu, setCu] = useState({ orgName: '', departments: 'Sales, Operations, Finance', lobApp: '', critical: '' })
  const [busy, setBusy] = useState(false), [err, setErr] = useState('')
  const up = (p: Partial<ShiftConfig>) => setC(x => ({ ...x, ...p }))
  const org = c.jobType === 'custom' ? null : ORGS[c.jobType]
  const start = async (path: string, body: unknown) => {
    if (snap.shift && !snap.shift.ended && snap.shift.now > snap.shift.start && (await ask({ title: 'Replace the current shift?', text: 'The shift in progress will be abandoned without a score.', ok: 'Start new shift', danger: true })) === null) return
    setBusy(true); setErr('')
    try { await post(path, body); setModal(null); await refresh(); go('desk') } catch (e) { setErr(e instanceof Error ? e.message : 'Could not start.'); say('Could not start the shift.', 'bad') } finally { setBusy(false) }
  }
  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    const custom = c.jobType === 'custom' ? { orgName: cu.orgName, departments: cu.departments.split(',').map(x => x.trim()).filter(Boolean), lobApp: cu.lobApp, critical: cu.critical } : undefined
    void start('/api/shift', { ...c, custom })
  }
  return (
    <div className="page setup">
      <header className="phead"><div><h1>New shift</h1><p className="muted">The same settings and seed always give the same staff, faults and arrival times.</p></div><button onClick={() => void start('/api/demo', {})} disabled={busy} data-testid="start-demo">Play the 10 minute demo</button></header>
      <form onSubmit={submit}>
        <section className="card"><h2>Where</h2>
          <div className="pick" role="radiogroup" aria-label="Job type">{JOBS.map(j => <label key={j.id} className={c.jobType === j.id ? 'on' : ''}><input type="radio" name="job" checked={c.jobType === j.id} onChange={() => up({ jobType: j.id })} />{j.label}</label>)}</div>
          {org ? <p className="muted">{org.name}. Main system: {org.lob.name}, the {org.lob.what}. {org.note}</p> : <div className="frow">
            <label>Organisation name<input required minLength={2} maxLength={60} value={cu.orgName} onChange={e => setCu({ ...cu, orgName: e.target.value })} /></label>
            <label>Departments, separated by commas<input required value={cu.departments} onChange={e => setCu({ ...cu, departments: e.target.value })} /></label>
            <label>Main application<input required minLength={2} value={cu.lobApp} onChange={e => setCu({ ...cu, lobApp: e.target.value })} /></label>
            <label>Critical department<input value={cu.critical} onChange={e => setCu({ ...cu, critical: e.target.value })} /></label></div>}
        </section>
        <section className="card"><h2>Your role</h2>
          <div className="pick" role="radiogroup" aria-label="Tier">{(Object.keys(TIERS) as (keyof typeof TIERS)[]).map(t => <label key={t} className={c.tier === t ? 'on' : ''}><input type="radio" name="tier" checked={c.tier === t} onChange={() => up({ tier: t })} data-testid={`tier-${t}`} /><span><b>{t === 'mixed' ? 'Mixed' : `Tier ${t}`}</b><i>{TIERS[t]}</i></span></label>)}</div>
          <div className="seg"><button type="button" aria-pressed={c.mode === 'practice'} onClick={() => up({ mode: 'practice' })}>Practice: hints and reviews</button><button type="button" aria-pressed={c.mode === 'assessment'} onClick={() => up({ mode: 'assessment' })}>Assessment: no hints, results at the end</button></div>
        </section>
        <section className="card"><h2>The day</h2>
          <div className="frow">
            <label>Shift length<select value={c.lengthMin} onChange={e => up({ lengthMin: Number(e.target.value) })}>{[45, 60, 90, 120, 180, 240, 480].map(m => <option key={m} value={m}>{m < 60 ? `${m} min` : `${m / 60} h`}</option>)}</select></label>
            <label>Time speed<select value={c.speed} onChange={e => up({ speed: Number(e.target.value) })}>{[1, 2, 4, 6, 10, 20].map(m => <option key={m} value={m}>{m}× ({Math.round(c.lengthMin / m)} real min)</option>)}</select></label>
            <label>Situations<input type="number" min={1} max={20} value={c.volume} onChange={e => up({ volume: Math.max(1, Math.min(20, Number(e.target.value) || 1)) })} data-testid="volume" /></label>
            <label>Difficulty<select value={c.difficulty} onChange={e => up({ difficulty: e.target.value as ShiftConfig['difficulty'] })}><option value="easy">Easy</option><option value="normal">Normal</option><option value="hard">Hard: more outages and trick requests</option></select></label>
            <label>Interruptions<select value={c.interruptions} onChange={e => up({ interruptions: e.target.value as ShiftConfig['interruptions'] })}><option value="none">None: portal and chat only</option><option value="some">Some calls and walk-ups</option><option value="many">Many</option></select></label>
          </div>
          <fieldset className="focus"><legend>Focus topics (optional)</legend>{FOCUS.map(f => <label key={f} className={c.focus.includes(f) ? 'on' : ''}><input type="checkbox" checked={c.focus.includes(f)} onChange={() => up({ focus: c.focus.includes(f) ? c.focus.filter(x => x !== f) : [...c.focus, f] })} />{FL[f]}</label>)}</fieldset>
        </section>
        <section className="card"><h2>World and AI</h2>
          <div className="frow">
            <label>Seed<span className="with"><input required maxLength={40} value={c.seed} onChange={e => up({ seed: e.target.value })} data-testid="seed" /><button type="button" onClick={() => up({ seed: newSeed() })}>New</button></span></label>
            <label>Site code<input required maxLength={20} value={c.site} onChange={e => up({ site: e.target.value })} title="Keeps the same staff between shifts, so people remember you" /></label>
            <label>AI calls at most<input type="number" min={0} max={500} value={c.aiCap} onChange={e => up({ aiCap: Math.max(0, Math.min(500, Number(e.target.value) || 0)) })} disabled={!c.useAi} /></label>
            <label className="check"><input type="checkbox" checked={c.useAi} disabled={snap.ai.mode !== 'ready'} onChange={e => up({ useAi: e.target.checked })} /><span>Use ChatGPT for people and grading{snap.ai.mode !== 'ready' && <i> (turn it on under AI first)</i>}</span></label>
          </div>
        </section>
        {err && <p className="err" role="alert">{err}</p>}
        <button className="primary big" disabled={busy} data-testid="start-shift">{busy ? 'Preparing…' : 'Create shift'}</button>
      </form>
    </div>
  )
}
