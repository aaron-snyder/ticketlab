import { describe, expect, it } from 'vitest'
import { offlineGrade, recordGrade, reviewTicket } from '../engine/score'
import { S, scene, triage } from './helpers'

describe('one complete Tier 1 ticket: persona, chat, tools, fix, score', () => {
  it('plays through like a real call', () => {
    const { s, t, tp, inst } = scene('t1-account-locked')
    const who = s.world.people.find(p => p.id === t.personId)!
    expect(t.journal[0].by).toBe('user')
    S.say(s, t.id, `Good morning ${who.first}, sorry about that. What does the message on your screen say?`)
    S.advance(s, 1)
    expect(t.journal.at(-1)!.text).toContain('locked out')
    S.say(s, t.id, 'Did anything change recently?')
    S.advance(s, 1)
    S.verify(s, t.id, 'callback')
    S.advance(s, 0.01)
    expect(t.identity?.ok).toBe(true)
    const r1 = S.term(s, `Get-ADUser ${who.sam}`, 'ADMIN-WS')
    expect(r1.out).toMatch(/LockedOut\s+: True/)
    expect(S.term(s, `Unlock-ADAccount ${who.sam}`, 'ADMIN-WS').ok).toBe(true)
    // same state in the GUI
    const v = S.viewTool(s, 'ad', who.sam, 'account')
    expect(JSON.stringify(v.blocks)).toContain('"k":"Locked out","v":"No"')
    S.say(s, t.id, 'I have unlocked it. Could you try signing in again now?')
    S.advance(s, 1)
    expect(t.userConfirmed).not.toBeNull()
    S.note(s, t.id, 'User reported sign-in failing. Checked account in AD: locked due to repeated bad passwords from their own PC.', 'work')
    triage({ s, t, tp, inst })
    S.resolve(s, t.id, 'Fixed', 'acct-lockout', 'Verified identity by callback, unlocked account, user confirmed sign-in works.')
    recordGrade(s, t.id, offlineGrade(t))
    const rev = reviewTicket(s, t.id)!
    expect(rev.outcome).toBe('correct')
    expect(rev.technical).toBeGreaterThanOrEqual(95)
    expect(rev.grade!.source).toBe('offline')
    expect(rev.communication!).toBeGreaterThan(60)
  })
})
