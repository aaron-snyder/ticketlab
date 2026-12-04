import { useEffect, useState } from 'react'
import { get, post, useStore, type AiStatus } from './api'

type Model = { id: string; label: string; light: boolean }

export function AiScreen() {
  const { snap, refresh, say } = useStore()
  const ai = snap.ai, set = snap.settings
  const [busy, setBusy] = useState(''), [res, setRes] = useState<{ ok: boolean; message: string } | null>(null)
  const [models, setModels] = useState<Model[]>([])
  useEffect(() => { void get<{ models: Model[] }>('/api/models').then(m => setModels(m.models)).catch(() => undefined) }, [])
  const act = async (action: 'enable' | 'disable' | 'check' | 'test') => {
    setBusy(action); setRes(null)
    try {
      const r = await post<{ ok: boolean; message?: string; ai: AiStatus }>('/api/ai', { action })
      if (action === 'test') setRes({ ok: r.ok, message: r.message ?? '' })
      await refresh()
    } catch (e) { say(e instanceof Error ? e.message : 'Failed.', 'bad') } finally { setBusy('') }
  }
  const save = async (p: object) => { await post('/api/settings', p); await refresh() }
  const good = ai.login.state === 'chatgpt'
  const mode = ai.mode === 'ready' ? 'ChatGPT through Codex' : ai.mode === 'limit' ? 'Plan limit reached, offline' : ai.mode === 'blocked' ? 'Blocked, offline' : 'Offline demo'
  return (
    <div className="page aiscreen">
      <header className="phead"><div><h1>AI connection</h1><p className="muted">AI only plays the users and grades writing. Code decides every technical fact. Everything works offline too.</p></div></header>
      <div className="grid2">
        <section className="card"><h2>Status</h2>
          <dl className="kv">
            <div><dt>Codex login</dt><dd className={good ? 'ok' : ai.login.state === 'unknown' ? '' : 'bad'} data-testid="login">{ai.login.text}</dd></div>
            <div><dt>Mode</dt><dd data-testid="aimode">{mode}</dd></div>
            <div><dt>Calls this shift</dt><dd data-testid="aicalls">{ai.calls} of {ai.cap}{ai.active ? `, ${ai.active} running` : ''}{ai.queued ? `, ${ai.queued} waiting` : ''}</dd></div>
          </dl>
          <p className={`tnote ${ai.mode === 'limit' || ai.mode === 'blocked' ? 'warn' : ''}`} role="status">{ai.note}</p>
          {ai.lastError && <p className="muted">Last problem: {ai.lastError}</p>}
          <div className="row">
            {ai.enabled ? <button onClick={() => void act('disable')} disabled={!!busy}>Turn AI off</button> : <button className="primary" onClick={() => void act('enable')} disabled={!!busy} data-testid="ai-enable">{busy === 'enable' ? 'Checking login…' : 'Turn AI on'}</button>}
            <button onClick={() => void act('check')} disabled={!!busy}>Check login</button>
            <button onClick={() => void act('test')} disabled={!!busy || ai.mode !== 'ready'} title={ai.mode !== 'ready' ? 'Turn AI on first' : 'Sends one small call'} data-testid="ai-test">{busy === 'test' ? 'Testing…' : 'Test (1 call)'}</button>
          </div>
          {res && <p className={`result ${res.ok ? 'ok' : 'bad'}`} role="status">{res.ok ? `Answered: ${res.message}` : res.message}</p>}
          {snap.shift && !snap.shift.config.useAi && ai.mode === 'ready' && <p className="hint">This shift was started offline. AI is used in the next shift you start with AI turned on.</p>}
        </section>
        <section className="card"><h2>Usage</h2>
          <label>Model<select value={set.aiModel} onChange={e => void save({ aiModel: e.target.value })}>{[...new Set([set.aiModel, ...models.map(m => m.id)])].map(m => { const x = models.find(q => q.id === m); return <option key={m} value={m}>{x?.label ?? m}{x?.light ? ' (lighter)' : ''}</option> })}</select></label>
          <label>Maximum AI calls per shift<input type="number" min={0} max={500} value={set.aiCap} onChange={e => { const n = Number(e.target.value); if (n >= 0 && n <= 500) void save({ aiCap: n }) }} /></label>
          <p className="muted">Applies to new shifts. Retries count. Expect one or two calls to write tickets, one per chat message and one grade per ticket.</p>
        </section>
        <section className="card wide"><h2>How billing stays on your ChatGPT plan</h2>
          <ul>
            <li>TicketLab only runs the official Codex CLI you already signed in to. It never sees your login.</li>
            <li>Every call first checks that <code>codex login status</code> says exactly "Logged in using ChatGPT". An API-key login is refused.</li>
            <li><code>OPENAI_API_KEY</code>, <code>CODEX_API_KEY</code>, <code>CODEX_ACCESS_TOKEN</code> and <code>OPENAI_BASE_URL</code> are removed from every Codex process.</li>
            <li>If your plan limit is reached, AI stops for the shift and the desk continues offline. Nothing is ever bought.</li>
          </ul>
          {!good && <div className="tnote warn"><b>To sign in:</b> open a terminal, run <code>codex login</code>, choose "Sign in with ChatGPT" in the browser, then press Check login here. If you are signed in with an API key, run <code>codex logout</code> first.</div>}
        </section>
      </div>
    </div>
  )
}
