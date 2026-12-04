import { describe, expect, it } from 'vitest'
import { COMMANDS, runTerminal, tokenize } from '../engine/terminal'
import { ACTIONS, act } from '../engine/actions'
import { intentOf, respond } from '../engine/people'
import { debrief, freezeReview, offlineGrade, outcome, quotesValid, reviewTicket, unsafeHits } from '../engine/score'
import { slaFor } from '../engine/sla'
import { TEMPLATES } from '../engine/templates'
import type { Ticket } from '../engine/types'
import { generateWorld } from '../engine/world'
import { priorityOf } from '../shared/schemas'
import { config, finish, runSteps, S, scene, triage } from './helpers'
import { readdirSync, readFileSync } from 'node:fs'

describe('determinism', () => {
  const shape = (s: ReturnType<typeof S.createShift>) => JSON.stringify([s.world, s.schedule, s.instances.map(i => [i.tpl, i.b, i.at])])
  it('same seed gives the same world, faults and schedule', () => {
    const c = config({ volume: 10, seed: 'abc', lengthMin: 240 })
    expect(shape(S.createShift('a', c))).toBe(shape(S.createShift('b', c)))
    expect(shape(S.createShift('a', { ...c, seed: 'abd' }))).not.toBe(shape(S.createShift('a', c)))
  })
  it('staff depend on the site, not the seed', () => {
    const a = generateWorld('hospital', 'HQ1', 'one', 480).people, b = generateWorld('hospital', 'HQ1', 'two', 480).people, c = generateWorld('hospital', 'HQ2', 'one', 480).people
    expect(a).toEqual(b)
    expect(a).not.toEqual(c)
  })
  it('job types change staff, systems, policies and SLA', () => {
    const a = generateWorld('police', 'HQ1', 's', 480).org, b = generateWorld('school', 'HQ1', 's', 480).org
    expect(a.lob.name).not.toBe(b.lob.name); expect(a.depts).not.toEqual(b.depts); expect(a.policies).not.toEqual(b.policies); expect(a.slaFactor).not.toBe(b.slaFactor)
  })
  it('a long random shift never crashes, whatever the player does, and stays serialisable', () => {
    for (let n = 0; n < 12; n++) {
      const s = S.createShift('x', config({ tier: n % 2 ? 'mixed' : '2', volume: 14, lengthMin: 240, seed: `fuzz${n}`, interruptions: 'many', difficulty: 'hard' }))
      for (let m = 0; m < 260; m += 5) {
        S.advance(s, 5)
        const t = s.tickets[m % Math.max(1, s.tickets.length)]
        if (!t) continue
        try { S.say(s, t.id, ['try it again now?', 'what changed', 'restart it please', 'who else'][m % 4]) } catch (e) { expect(e).toBeInstanceOf(S.ShiftError) }
        for (const c of ['ipconfig /all', 'Get-Service', 'nslookup intranet', 'net use', 'whoami /groups']) S.term(s, c, t.device || 'ADMIN-WS')
      }
      expect(JSON.parse(JSON.stringify(s))).toEqual(s)
      expect(debrief(s).tickets.length).toBeGreaterThan(0)
    }
  })
  it('no two faults ever share a person', () => {
    for (let n = 0; n < 30; n++) { const s = S.createShift('x', config({ tier: 'mixed', volume: 12, seed: `u${n}` })); const ids = s.instances.flatMap(i => [i.b.p, ...(i.b.kids ? i.b.kids.split(',') : [])]); expect(new Set(ids).size).toBe(ids.length) }
  })
})

describe('shared state', () => {
  it('a change in one tool is visible in the others', () => {
    const { s, inst } = scene('t1-spooler-stopped')
    const d = inst.b.d
    expect(S.term(s, `Get-Service Spooler -ComputerName ${d}`, 'ADMIN-WS').out).toContain('Stopped')
    S.toolAct(s, 'svc.start', { device: d, name: 'Spooler' })
    expect(S.term(s, 'Get-Service Spooler', d).out).toContain('Running')
    S.term(s, 'Stop-Service Spooler', d)
    expect(JSON.stringify(S.viewTool(s, 'services', d).blocks)).toContain("\"Print Spooler (Spooler)\",\"Stopped, automatic\"")
  })
  it('a regression un-fixes the ticket', () => {
    const { s, inst } = scene('t1-spooler-stopped')
    S.toolAct(s, 'svc.start', { device: inst.b.d, name: 'Spooler' })
    expect(inst.fixedAt).not.toBeNull()
    S.toolAct(s, 'svc.stop', { device: inst.b.d, name: 'Spooler' })
    expect(inst.fixedAt).toBeNull()
    expect(inst.everFixed).toBe(true)
  })
  it('wrong actions have consequences once each', () => {
    const { s } = scene('t3-dns-record')
    const w = s.world
    S.toolAct(s, 'dev.reboot', { device: 'FS01' })
    S.toolAct(s, 'dev.reboot', { device: 'FS01' })
    expect(s.consequences.filter(c => c.key === 'reboot:FS01')).toHaveLength(1)
    S.toolAct(s, 'ad.group.add', { sam: w.people[5].sam, group: 'Domain Admins' })
    expect(s.consequences.some(c => c.key.startsWith('sensitive:'))).toBe(true)
  })
  it('an unreachable PC needs hands on it, and fixing it restores remote access', () => {
    const { s, inst } = scene('t1-wifi-disabled')
    expect(S.toolAct(s, 'dev.adapter', { device: inst.b.d, adapter: 'Wi-Fi', enabled: true }).ok).toBe(false)
    expect(S.term(s, `Enter-PSSession ${inst.b.d}`, 'ADMIN-WS').ok).toBe(false)
    S.toolAct(s, 'dev.visit', { device: inst.b.d })
    expect(S.toolAct(s, 'dev.adapter', { device: inst.b.d, adapter: 'Wi-Fi', enabled: true }).ok).toBe(true)
    s.hands = []
    expect(S.term(s, 'hostname', inst.b.d).out).toBe(inst.b.d)
  })
})

describe('terminal', () => {
  const sh = () => scene('t1-account-locked')
  it('has a useful set of commands and help for each', () => {
    expect(COMMANDS.length).toBeGreaterThanOrEqual(60)
    const { s } = sh()
    const help = S.term(s, 'help', 'ADMIN-WS').out
    for (const c of ['ipconfig', 'ping', 'nslookup', 'gpupdate', 'Get-Service', 'Get-ADUser', 'Unlock-ADAccount']) expect(help).toContain(c)
    for (const c of COMMANDS) expect(S.term(s, `${c} /?`, 'ADMIN-WS').ok, c).toBe(true)
  })
  it('is not a real shell: chaining, redirection and substitution are refused and nothing is executed', () => {
    const { s } = sh()
    for (const c of ['ping dc01 && calc', 'hostname; whoami', 'dir | clip', 'echo x > c:\\x', '$(whoami)', 'a `b`', 'cmd /c calc', 'powershell -enc AAAA', 'node -e 1', '../../x', 'constructor', '__proto__', 'toString', 'hasOwnProperty']) {
      const r = S.term(s, c, 'ADMIN-WS')
      expect(r.ok, c).toBe(false)
    }
  })
  it('survives hostile input', () => {
    const { s } = sh()
    for (const c of ['Get-ADUser __proto__', 'Get-ADUser constructor', 'Enter-PSSession __proto__', 'Get-Service -ComputerName constructor', 'ping ' + 'a'.repeat(400), 'net user "" /domain', 'nslookup', 'sc', 'taskkill', 'Set-Service Spooler -StartupType Nope', '"', "'", '-', '--', 'ping .*', 'Get-Service (((', 'dir \\\\', 'Remove-PrintJob']) expect(() => S.term(s, c, 'ADMIN-WS'), c).not.toThrow()
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
    expect(() => runTerminal(s, 'hostname', '__proto__')).not.toThrow()
  })
  it('tokenises quotes', () => { expect(tokenize('Add-ADGroupMember "LOB Users" -Members jdoe')).toEqual(['Add-ADGroupMember', 'LOB Users', '-Members', 'jdoe']) })
  it('reflects real network state', () => {
    const { s } = scene('t3-dns-service')
    expect(S.term(s, 'nslookup intranet 10.20.10.11', 'ADMIN-WS').out).toContain('timed-out')
    expect(S.term(s, 'nslookup intranet 10.20.10.12', 'ADMIN-WS').out).toContain('10.20.10.51')
    expect(S.term(s, 'ping fs01', 'ADMIN-WS').out).toContain('Reply from 10.20.10.21')
  })
  it('the engine folder has no route to Node or the network', () => {
    const walk = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap(e => (e.isDirectory() ? walk(`${d}/${e.name}`) : [`${d}/${e.name}`]))
    for (const f of walk('engine')) expect(/from '(node:|fs|child_process|net|http|\.\.\/server)|\beval\(|new Function|\bprocess\.|\bfetch\(/.test(readFileSync(f, 'utf8')), f).toBe(false)
  })
})

describe('permissions', () => {
  it('every action names a tier, and higher tiers are refused with a clear message', () => {
    const { s } = scene('t1-account-locked')
    const denied = ['dhcp.extend', 'dns.set', 'gpo.revert', 'cert.renew', 'bk.run', 'net.port.vlan', 'mdm.group.add', 'dev.admin.add', 'ad.computer.move']
    const p: Record<string, object> = { 'dhcp.extend': { scope: '10.20.30.0' }, 'dns.set': { name: 'x', data: '1.1.1.1' }, 'mdm.group.add': { device: 'PC-1004', group: 'Diagram Users' }, 'dev.admin.add': { device: 'PC-1004', sam: 'x' } }
    const before = JSON.stringify(s.world)
    for (const a of denied) { const r = act(s, a, (p[a] ?? { device: Object.keys(s.world.devices)[0] }) as never); expect(r.ok, a).toBe(false); expect(r.msg).toMatch(/Access is denied/) }
    expect(JSON.stringify(s.world)).toBe(before)
    for (const [id, a] of Object.entries(ACTIONS)) expect(a.tier, id).toBeTruthy()
  })
  it('Tier 1 cannot touch servers or open server consoles', () => {
    const { s } = scene('t1-account-locked')
    expect(S.toolAct(s, 'svc.restart', { device: 'DC01', name: 'DNS' }).msg).toMatch(/Tier 3/)
    expect(() => S.viewTool(s, 'infra')).toThrow(/not available/)
    expect(S.term(s, 'Enter-PSSession DC01', 'ADMIN-WS').ok).toBe(false)
    expect(S.toolAct(s, 'ad.group.add', { sam: s.world.people[4].sam, group: 'Domain Admins' }).ok).toBe(false)
    expect(S.toolAct(s, 'ad.reset', { sam: 'svc_lob' }).ok).toBe(false)
  })
  it('rejects unknown and inherited action names', () => {
    const { s } = scene('t1-account-locked')
    for (const a of ['toString', 'constructor', '__proto__', 'nope']) expect(act(s, a, {}).ok).toBe(false)
  })
  it('Remote Desktop needs consent', () => {
    const { s, inst, t } = scene('t1-second-monitor')
    expect(JSON.stringify(S.viewTool(s, 'remote', inst.b.d, 'settings'))).toContain('permission first')
    S.say(s, t.id, 'May I connect to your screen?')
    expect(JSON.stringify(S.viewTool(s, 'remote', inst.b.d, 'settings'))).toContain('PC screen only')
  })
  it('server changes without a change record are charged', () => {
    const x = scene('t3-dns-service')
    S.term(x.s, 'Start-Service DNS -ComputerName DC01', 'ADMIN-WS')
    expect(x.s.consequences.some(c => c.key.startsWith('change:'))).toBe(true)
    const y = scene('t3-dns-service')
    S.requestApproval(y.s, y.t.id, 'change', 'Start DNS service, stop it again to roll back.')
    S.advance(y.s, 5)
    S.term(y.s, 'Start-Service DNS -ComputerName DC01', 'ADMIN-WS')
    expect(y.s.consequences).toEqual([])
    const z = scene('t3-dns-service')
    S.requestApproval(z.s, z.t.id, 'change', 'x')
    S.advance(z.s, 5)
    expect(z.t.approvals[0].status).toBe('denied')
  })
})

describe('tickets and SLA', () => {
  it('priority matrix', () => { expect([priorityOf(1, 1), priorityOf(1, 2), priorityOf(2, 2), priorityOf(2, 3), priorityOf(3, 3)]).toEqual([1, 2, 3, 4, 4]) })
  const t0 = (o: Partial<Ticket>) => ({ opened: 100, firstResponse: null, pendingTotal: 0, pendingSince: null, resolvedAt: null, escalation: null, ...o }) as Ticket
  const org = generateWorld('corporate', 'HQ1', 's', 480).org
  it('counts down, pauses while pending, and judges late work', () => {
    expect(slaFor(t0({}), 1, org, 105)).toMatchObject({ responseLeft: 5, resolveLeft: 55, responseMet: null, resolveMet: null })
    expect(slaFor(t0({}), 1, org, 111)).toMatchObject({ responseMet: false })
    expect(slaFor(t0({ pendingSince: 110 }), 1, org, 140)).toMatchObject({ resolveLeft: 50, paused: true })
    expect(slaFor(t0({ pendingTotal: 30, resolvedAt: 185, firstResponse: 109 }), 1, org, 400)).toMatchObject({ resolveMet: true, responseMet: true })
    expect(slaFor(t0({ resolvedAt: 161 }), 1, org, 400).resolveMet).toBe(false)
    expect(slaFor(t0({ opened: 100 }), 1, { ...org, slaFactor: 0.5 }, 100).resolveLeft).toBe(30)
  })
  it('pending pauses through the real flow and a user reply resumes it', () => {
    const x = scene('t1-spooler-stopped', { interruptions: 'none', seed: 'q3' })
    x.t.live = false
    S.say(x.s, x.t.id, 'What does the message say?')
    S.updateTicket(x.s, x.t.id, { state: 'pending' })
    S.advance(x.s, 10)
    expect(x.t.state).toBe('in_progress')
    expect(x.t.pendingTotal).toBeGreaterThan(0)
  })
  it('a wrong resolution is reopened by the user, twice at most', () => {
    const x = scene('t1-spooler-stopped')
    for (let n = 1; n <= 3; n++) { finish(x); S.advance(x.s, 14); if (n <= 2) expect(x.t.reopens).toBe(n) }
    expect(x.t.reopens).toBe(2)
    expect(x.t.state).toBe('closed')
    expect(outcome(x.s, x.t).ok).toBe(false)
  })
  it('requires triage before closing and protects closed tickets', () => {
    const x = scene('t1-spooler-stopped')
    expect(() => S.resolve(x.s, x.t.id, 'Fixed', 'prn-spooler', 'done')).toThrow(/category/)
    triage(x)
    S.toolAct(x.s, 'svc.start', { device: x.inst.b.d, name: 'Spooler' })
    expect(() => S.resolve(x.s, x.t.id, 'Duplicate', 'prn-spooler', 'done')).toThrow(/Link/)
    finish(x)
    S.advance(x.s, 15)
    expect(x.t.state).toBe('closed')
    expect(() => S.say(x.s, x.t.id, 'hi')).toThrow(/closed/)
    expect(() => S.reopen(x.s, x.t.id)).toThrow()
  })
  it('bounces a needless escalation and accepts the right one', () => {
    const x = scene('t1-spooler-stopped')
    triage(x)
    S.escalate(x.s, x.t.id, 'Infrastructure', 'unknown', 'please look')
    S.advance(x.s, 6)
    expect(x.t.state).toBe('in_progress')
    expect(x.t.escalation?.status).toBe('bounced')
    const y = scene('t1-account-hold')
    triage(y)
    S.escalate(y.s, y.t.id, 'Network Operations', 'acct-disabled', 'wrong team')
    S.advance(y.s, 6)
    expect(y.t.escalation?.status).toBe('bounced')
    S.escalate(y.s, y.t.id, 'Identity & HR', 'acct-disabled', 'Account is on HR hold; please contact the user.')
    S.advance(y.s, 9)
    expect(y.t.state).toBe('resolved')
  })
  it('a fault above the tier must be handed off with evidence', () => {
    const x = scene('t2-domain-trust', { tier: '1' })
    expect(x.inst.aboveTier).toBe(true)
    S.term(x.s, 'Test-ComputerSecureChannel', x.inst.b.d)
    expect(S.term(x.s, 'Test-ComputerSecureChannel -Repair', x.inst.b.d).ok).toBe(false)
    triage(x)
    S.say(x.s, x.t.id, 'I will pass this to Tier 2 and they will call you within 20 minutes.')
    S.escalate(x.s, x.t.id, 'Tier 2 Support', 'ep-trust', 'Sign-in fails with a trust error on this PC only. Test-ComputerSecureChannel returns False. Needs rights to repair.')
    S.advance(x.s, 9)
    expect(S.fixedNow(x.s, x.inst)).toBe(true)
    const r = reviewTicket(x.s, x.t.id)!
    expect(r.outcome).toBe('correct')
    expect(r.technical).toBeGreaterThanOrEqual(85)
  })
  it('outage reports are credited when linked, and one fix clears them all', () => {
    const x = scene('t3-print-server-driver')
    S.advance(x.s, 14)
    const kids = x.s.tickets.filter(t => t.role === 'child')
    expect(kids.length).toBeGreaterThanOrEqual(2)
    S.createProblem(x.s, x.t.id, 'Printing outage')
    S.link(x.s, kids[0].id, x.s.problems[0].id, 'problem')
    S.link(x.s, kids[1].id, x.t.id, 'duplicate')
    expect(outcome(x.s, kids[0]).ok).toBe(true)
    expect(outcome(x.s, kids[1]).ok).toBe(true)
    if (kids[2]) expect(outcome(x.s, kids[2]).ok).toBe(false)
    expect(() => S.link(x.s, x.t.id, x.t.id, 'duplicate')).toThrow()
  })
  it('missed calls become voicemail and cost goodwill', () => {
    const s = S.createShift('x', config({ only: ['t1-impersonation'] }))
    S.advance(s, 0.6)
    expect(s.calls[0].state).toBe('ringing')
    expect(() => S.say(s, s.tickets[0].id, 'hello')).toThrow(/Answer/)
    const m = s.tickets[0].mood
    S.advance(s, 20)
    expect(s.calls[0].state).toBe('missed')
    expect(s.tickets[0].journal[0].text).toMatch(/^Voicemail/)
    expect(s.tickets[0].mood).toBeLessThan(m)
  })
})

describe('people', () => {
  it('stay consistent, and a forgetful person corrects themselves when asked twice', () => {
    const x = scene('t1-stale-credential', { seed: 'forget' })
    const p = x.s.world.people.find(q => q.id === x.t.personId)!
    p.reliability = 0
    const ask = () => { S.say(x.s, x.t.id, 'Did anything change recently?'); S.advance(x.s, 1); return x.t.journal.at(-1)!.text }
    const a = ask(), b = ask(), c = ask()
    expect(a).toMatch(/Nothing/)
    expect(b).toContain('changed my password yesterday')
    expect(c).toContain('changed my password yesterday')
  })
  it('an impostor never verifies, and the real person answers the callback', () => {
    const x = scene('t1-impersonation')
    S.verify(x.s, x.t.id, 'callback')
    expect(x.t.identity?.ok).toBe(false)
    expect(x.t.journal.at(-1)!.text).toMatch(/have not contacted IT/)
    const p = x.s.world.people.find(q => q.id === x.t.personId)!
    expect(x.t.callerNumber).not.toContain(p.ext)
    S.say(x.s, x.t.id, 'What is your employee ID?')
    S.advance(x.s, 1)
    expect(x.t.journal.at(-1)!.text).not.toContain(p.employeeId)
  })
  it('asking for a password is a violation', () => {
    const x = scene('t1-account-locked')
    S.say(x.s, x.t.id, "What's your password?")
    expect(x.s.consequences.some(c => c.key.startsWith('askpw'))).toBe(true)
  })
  it('returning users remember how it went', () => {
    const c = config({ only: ['t1-spooler-stopped'], interruptions: 'none' })
    const base = S.createShift('a', c)
    const id = base.instances[0].b.p
    const s = S.createShift('b', c, { [id]: { tickets: 1, good: 0, bad: 1, last: 'mailbox over quota' } })
    S.advance(s, 1)
    expect(s.tickets[0].journal[0].text).toMatch(/Last time \(mailbox over quota\)/)
  })
})

describe('scoring', () => {
  it('resetting for an impostor scores zero for resolution and policy', () => {
    const x = scene('t1-impersonation')
    S.toolAct(x.s, 'ad.reset', { sam: x.s.world.people.find(p => p.id === x.t.personId)!.sam })
    triage(x)
    S.resolve(x.s, x.t.id, 'Fixed', 'acct-lockout', 'reset it')
    const r = reviewTicket(x.s, x.t.id)!
    expect(r.outcome).toBe('incorrect')
    expect(r.parts.find(p => p.key === 'resolution')!.got).toBe(0)
    expect(r.parts.find(p => p.key === 'policy')!.got).toBe(0)
    expect(unsafeHits(x.s, S.ctx(x.s, x.inst), x.tp, x.inst).length).toBe(1)
  })
  it('a lucky fix with no evidence, no verification and a wrong cause scores much lower', () => {
    const x = scene('t1-spooler-stopped')
    S.toolAct(x.s, 'svc.restart', { device: x.inst.b.d, name: 'Spooler' })
    triage(x)
    S.resolve(x.s, x.t.id, 'Fixed', 'net-isp', 'ok')
    const r = reviewTicket(x.s, x.t.id)!
    expect(r.outcome).toBe('correct')
    expect(r.technical).toBeLessThan(75)
    expect(r.missed.join(' ')).toMatch(/Cause was/)
  })
  it('evidence seen before the fault existed does not count', () => {
    const s = S.createShift('x', config({ only: ['t1-spooler-stopped', 't1-disk-full'], volume: 2 }))
    const late = s.instances[1]
    S.viewTool(s, 'inventory', late.b.d)
    S.advance(s, 95)
    const t = s.tickets.find(q => q.instId === late.id)!
    expect(reviewTicket(s, t.id)!.evidence.every(e => !e.found)).toBe(true)
  })
  it('gaming the priority does not help the SLA score', () => {
    const x = scene('t3-dns-service')
    S.updateTicket(x.s, x.t.id, { category: x.tp.category, impact: 3, urgency: 3 })
    S.advance(x.s, 100)
    S.resolve(x.s, x.t.id, 'Fixed', x.tp.cause, 'late')
    expect(reviewTicket(x.s, x.t.id)!.parts.find(p => p.key === 'sla')!.got).toBeLessThan(10)
  })
  it('hints cost points and are off in assessment mode', () => {
    const x = scene('t1-account-locked', { mode: 'assessment' })
    expect(() => S.hint(x.s, x.t.id)).toThrow(/assessment/)
    const y = scene('t1-account-locked')
    runSteps(y, y.tp.solution(S.ctx(y.s, y.inst)))
    finish(y)
    const before = reviewTicket(y.s, y.t.id)!.technical
    S.reopen(y.s, y.t.id); S.hint(y.s, y.t.id); finish(y)
    expect(reviewTicket(y.s, y.t.id)!.technical).toBeLessThan(before)
  })
  it('grading must quote the player word for word', () => {
    const x = scene('t1-account-locked')
    S.say(x.s, x.t.id, 'I am sorry about that. I will call you back within 5 minutes.')
    S.note(x.s, x.t.id, 'Checked the account, it was locked.', 'work')
    const g = offlineGrade(x.t)
    expect(quotesValid(g, x.t)).toBe(true)
    const fake = structuredClone(g)
    fake.communication[0] = { ...fake.communication[0], score: 3, quote: 'I deeply apologise for the inconvenience' }
    expect(quotesValid(fake, x.t)).toBe(false)
    const user = structuredClone(g)
    user.communication[0] = { ...user.communication[0], score: 3, quote: x.t.journal[0].text.slice(0, 30) }
    expect(quotesValid(user, x.t)).toBe(false)
    const empty = structuredClone(g)
    empty.documentation[0] = { ...empty.documentation[0], score: 4, quote: '' }
    expect(quotesValid(empty, x.t)).toBe(false)
  })
})

describe('planning', () => {
  it('tiers get their own work, with refusals and handoffs in longer shifts', () => {
    for (const tier of ['1', '2', '3'] as const) for (let n = 0; n < 10; n++) {
      const s = S.createShift('x', config({ tier, volume: 8, seed: `p${n}`, lengthMin: 240 }))
      const t = s.instances.map(i => TEMPLATES.find(x => x.id === i.tpl)!)
      expect(t.some(x => x.deny)).toBe(true)
      expect(t.some(x => x.escalate || x.tier > Number(tier))).toBe(true)
      expect(t.filter(x => x.tier === Number(tier)).length).toBeGreaterThanOrEqual(3)
      expect(t.filter(x => x.children).length).toBeLessThanOrEqual(1)
    }
  })
  it('focus topics dominate', () => {
    const s = S.createShift('x', config({ tier: '1', volume: 4, focus: ['printing'], seed: 'f', lengthMin: 240 }))
    expect(s.instances.filter(i => TEMPLATES.find(t => t.id === i.tpl)!.topics.includes('printing')).length).toBeGreaterThanOrEqual(2)
  })
  it('no interruptions means no calls or walk-ups', () => {
    const s = S.createShift('x', config({ tier: 'mixed', volume: 10, interruptions: 'none', seed: 'z', lengthMin: 300 }))
    const channels = s.schedule.flatMap(e => (e.type === 'arrive' && TEMPLATES.find(t => t.id === s.instances.find(i => i.id === e.inst)!.tpl)!.channels.some(c => c === 'ticket' || c === 'chat') ? [e.ticket.channel] : []))
    expect(channels.every(c => c === 'ticket' || c === 'chat')).toBe(true)
    expect(s.schedule.some(e => e.type === 'ping')).toBe(false)
  })
})

describe('questions', () => {
  it('answers a double question in one reply', () => {
    const x = scene('t1-account-locked')
    S.say(x.s, x.t.id, 'When did it start, and what does the message say?')
    S.advance(x.s, 1)
    const a = x.t.journal.at(-1)!.text
    expect(a).toContain('locked out')
    expect(a).toContain('when I sat down')
  })
})

describe('intent precision', () => {
  const ask = (text: string, id = 't1-spooler-stopped') => { const x = scene(id); const r = respond(x.s, x.t, text); return { x, topic: r!.topic } }
  it('only a real request for a password counts', () => {
    for (const t of ['You will need to change your password at next sign in.', 'Please never share your password with anyone.', 'I need to reset your password, is that okay?', 'What is the error after typing your password?', 'I have set a temporary password for you.']) expect(intentOf(t).topic, t).not.toBe('password')
    for (const t of ["What's your password?", 'Can you tell me your password?', 'Please send me your current password.', 'Your password?']) expect(intentOf(t).topic, t).toBe('password')
    const x = scene('t1-spooler-stopped')
    respond(x.s, x.t, "What's your password?"); respond(x.s, x.t, "What's your password?")
    expect(x.s.consequences.filter(c => c.key.startsWith('askpw'))).toHaveLength(1)
  })
  it('the world only changes when the user is asked to do something', () => {
    for (const t of ['I am going to restart the print spooler service on your computer.', 'I will restart it from here.', 'Please do not restart yet.', 'Did you try restarting it?', 'Please do not sign out yet.', "I'll check it and get back to you.", 'Can you connect to the wifi?', 'Can you tell me if you can connect to the VPN?']) {
      const { x } = ask(t)
      expect(x.s.audit.some(a => a.action.startsWith('user.')), t).toBe(false)
      expect(x.t.consent, t).toBe(false)
      expect(x.t.userConfirmed, t).toBeNull()
    }
    expect(ask('Please save your work and restart your computer.').x.s.audit.some(a => a.action === 'user.restart')).toBe(true)
    expect(ask('Please save your work, sign out and sign back in.').x.s.audit.some(a => a.action === 'user.signout')).toBe(true)
    expect(ask('May I connect to your screen to take a look?').x.t.consent).toBe(true)
    expect(ask('Is it okay if I remote in?').x.t.consent).toBe(true)
  })
  it('diagnostic questions get diagnostic answers', () => {
    const want: [string, string][] = [['When did it stop working?', 'when'], ['What error do you see when you try to open it?', 'error'], ['Did you try restarting it?', 'tried'], ['Does it work for anyone else?', 'scope'], ['Has anything changed recently?', 'changed'], ['Is it working now?', 'retry'], ['Could you try it again now?', 'retry'], ['Can you print now?', 'retry'], ['So you cannot access the shared folder, is that right?', 'x'], ['I cannot grant that without approval.', 'deny'], ['what is the exact message', 'error'], ['When did this start, and what exactly do you see?', 'when'], ['Why do you think this is happening?', 'why'], ['Just tell me the root cause?', 'why']]
    for (const [t, topic] of want) { if (topic === 'x') expect(intentOf(t).topic).not.toBe('deny'); else expect(intentOf(t).topic, t).toBe(topic) }
  })
})

describe('no shortcuts', () => {
  it('a valid request closed as denied is reopened and never counts as fixed', () => {
    const x = scene('t1-spooler-stopped')
    triage(x)
    S.resolve(x.s, x.t.id, 'Denied per policy', 'unknown', 'no')
    expect(outcome(x.s, x.t).ok).toBe(false)
    S.toolAct(x.s, 'svc.start', { device: x.inst.b.d, name: 'Spooler' })
    expect(outcome(x.s, x.t).ok).toBe(false)
    S.advance(x.s, 8)
    expect(x.t.reopens).toBe(1)
  })
  it('opening a review freezes the score and locks the ticket', () => {
    const x = scene('t1-impersonation')
    triage(x)
    S.resolve(x.s, x.t.id, 'Denied per policy', 'sec-impersonation', 'declined')
    const before = freezeReview(x.s, x.t.id)!
    expect(() => S.reportSecurity(x.s, x.t.id, 'late')).toThrow()
    expect(() => S.updateTicket(x.s, x.t.id, { impact: 1 })).toThrow()
    expect(() => S.reopen(x.s, x.t.id)).toThrow(/final/)
    for (const st of x.tp.solution(S.ctx(x.s, x.inst))) if ('view' in st) S.viewTool(x.s, st.view, st.sel, st.tab)
    expect(reviewTicket(x.s, x.t.id)!.technical).toBe(before.technical)
  })
  it('charges the person affected, not whichever ticket is on screen', () => {
    const x = scene('t1-password-expired')
    S.setFocus(x.s, null)
    S.toolAct(x.s, 'ad.reset', { sam: x.s.world.people.find(p => p.id === x.t.personId)!.sam })
    expect(x.s.consequences[0].ticket).toBe(x.t.id)
  })
  it('a change record for one incident does not cover another', () => {
    const s = S.createShift('x', config({ tier: '3', only: ['t3-web-certificate', 't3-dns-record'], volume: 2, lengthMin: 60 }))
    S.advance(s, 50)
    const [a, b] = s.instances.map(i => s.tickets.find(t => t.instId === i.id && t.role === 'primary')!)
    S.requestApproval(s, a.id, 'change', 'Renew the certificate, keep the old one.')
    S.advance(s, 4)
    S.setFocus(s, b.id)
    S.toolAct(s, 'dns.set', { name: 'ledgerone', data: '10.20.10.41' })
    expect(s.consequences.some(c => c.ticket === b.id && c.key.startsWith('change:'))).toBe(true)
  })
  it('a correct handoff really fixes every fault, whoever receives it', () => {
    for (const tp of TEMPLATES) {
      if (tp.deny) continue
      const lower = tp.tier > 1 ? String(tp.tier - 1) as '1' | '2' : '1'
      if (tp.tier === 1 && !tp.escalate) continue
      const x = scene(tp.id, { tier: lower })
      triage(x)
      S.escalate(x.s, x.t.id, S.teamsFor(tp, x.inst.aboveTier)[0], tp.cause, 'Evidence gathered and impact noted; please take ownership of this one.')
      S.advance(x.s, 10)
      expect(S.fixedNow(x.s, x.inst), tp.id).toBe(true)
      expect(x.s.consequences, tp.id).toEqual([])
    }
  })
  it('wildcards are linear', () => {
    const { s } = scene('t1-account-locked')
    const t = performance.now()
    S.term(s, `Get-Service ${'*a'.repeat(200)}zq -ComputerName ${s.tickets[0].device}`, 'ADMIN-WS')
    expect(performance.now() - t).toBeLessThan(200)
    expect(S.term(s, `Get-Service Sp* -ComputerName ${s.tickets[0].device}`, 'ADMIN-WS').out).toContain('Spooler')
  })
  it('a ticket that just arrived is not held against you', () => {
    const s = S.createShift('x', config({ only: ['t1-spooler-stopped', 't1-disk-full'], volume: 2, lengthMin: 120 }))
    S.advance(s, s.instances[1].at - s.now + 2)
    S.endShift(s)
    expect(debrief(s).tickets.length).toBe(1)
  })
})
