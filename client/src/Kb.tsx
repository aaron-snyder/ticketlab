import { useState } from 'react'
import { useStore } from './api'

export function Kb() {
  const { meta, run, snap, ticket, say } = useStore()
  const [q, setQ] = useState(''), [id, setId] = useState(meta.kb[0].id)
  const list = meta.kb.filter(k => `${k.id} ${k.title} ${k.tags.join(' ')} ${k.body}`.toLowerCase().includes(q.toLowerCase()))
  const a = meta.kb.find(k => k.id === id)!
  const open = (k: string) => { setId(k); if (snap.shift && !snap.shift.ended) void run({ type: 'kb.read', kb: k }, true) }
  return (
    <div className="kb page">
      <aside><input aria-label="Search guides" placeholder="Search guides" value={q} onChange={e => setQ(e.target.value)} autoFocus /><ul>{list.map(k => <li key={k.id}><button className={k.id === id ? 'on' : ''} onClick={() => open(k.id)}><b>{k.title}</b><span>{k.id}</span></button></li>)}</ul></aside>
      <article><p className="muted">{a.id}</p><h1>{a.title}</h1><pre className="prose">{a.body}</pre>{ticket && !snap.shift?.ended && <button onClick={() => void run({ type: 'ticket.kb', ticket: ticket.id, kb: a.id }).then(() => say(`Attached to ${ticket.id}.`, 'good'))}>Attach to {ticket.id}</button>}</article>
    </div>
  )
}
