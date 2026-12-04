import { useState } from 'react'
import { post, useStore } from './api'
import { Dialog } from './Modals'

const STEPS: [string, string][] = [
  ['Your desk', 'Work arrives on the left by portal, chat, phone and walk-up. The clock at the top runs faster than real time. Pause whenever you like; the shift saves itself.'],
  ['Talk, then look', 'Pick a ticket and ask questions in the middle. People only know what they saw, and they may forget things. Ask before you connect to a screen. Never ask for a password.'],
  ['Investigate', 'The tools on the right all share one simulated company. A change in one tool shows in the others. The terminal understands commands such as Get-ADUser, ipconfig and Get-Service. Type help.'],
  ['Act safely', 'Use Verify before account work, Approvals before granting access, and a change request before touching servers. Some requests should be refused, and some belong to another team.'],
  ['Close it out', 'Set category, impact and urgency. Have the user test. Write what you found, then resolve with a cause code. A review shows the real cause, the ideal path and what you missed.'],
]
export function Tutorial() {
  const { setModal, refresh, snap, run } = useStore()
  const [i, setI] = useState(0)
  const done = async () => { setModal(null); if (!snap.settings.tutorialDone) { await post('/api/settings', { tutorialDone: true }); await refresh() } }
  const last = i === STEPS.length - 1
  const next = () => { if (!last) { setI(i + 1); return } void done().then(() => { if (snap.shift && !snap.shift.ended && !snap.shift.running) void run({ type: 'clock', running: true }) }) }
  return (
    <Dialog title={`Quick start ${i + 1} of ${STEPS.length}`} onClose={() => void done()} foot={<><button onClick={() => void done()} data-testid="tut-skip">Skip</button>{i > 0 && <button onClick={() => setI(i - 1)}>Back</button>}<button className="primary" autoFocus onClick={next}>{last ? 'Start the clock' : 'Next'}</button></>}>
      <div className="tut"><h2>{STEPS[i][0]}</h2><p>{STEPS[i][1]}</p><div className="dots" aria-hidden="true">{STEPS.map((_, n) => <i key={n} className={n === i ? 'on' : ''} />)}</div></div>
    </Dialog>
  )
}
