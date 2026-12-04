import { acted, ev, evt, pickUser, retry, s, tpl } from './lib'
import type { Template } from '../types'

export const accountLocked: Template = tpl({
  id: 't1-account-locked', title: 'Account locked after failed sign-ins', tier: 1, kind: 'incident', category: 'Accounts & Access', cause: 'acct-lockout',
  aplus: ['1202:2.2', '1202:4.7'], skills: ['Active Directory', 'Identity verification'], topics: ['accounts'], impact: 3, urgency: 2, channels: ['phone', 'chat', 'walkup'],
  pick: (w, r, used) => pickUser(w, r, used),
  inject: c => {
    const u = c.w.ad.users[c.p.sam]
    u.locked = true; u.badPwd = 6; u.badPwdFrom = c.d.name
    evt(c.w.devices.DC01, c.now - 3, 'Security', 'Microsoft-Windows-Security-Auditing', 4740, 'Information', `A user account was locked out. Account: ${c.p.sam}. Caller computer: ${c.d.name}`)
  },
  fixed: c => { const u = c.w.ad.users[c.p.sam]; return !u.locked && u.enabled },
  causeText: c => `${c.p.name} mistyped the password too many times at ${c.d.name} after a holiday. The account was locked by the lockout policy. Nothing else was wrong.`,
  story: c => ({
    short: ['Locked out of my computer', 'Cannot sign in this morning', 'Login not working'],
    body: {
      low: `Hi, my computer won't let me in. It keeps saying something about my account. I have work waiting.`,
      mid: `I can't sign in on ${c.d.name}. I think I got my password wrong a few times and now it won't even try.`,
      high: `Sign-in on ${c.d.name} fails with "currently locked out". I mistyped my new password several times.`,
    },
    broken: 'No, same message when I try to sign in.', ok: 'Oh good, that let me in. Thank you!',
    error: 'It says "The referenced account is currently locked out and may not be logged on to."', when: 'Just now, first thing when I sat down.', scope: 'Only me as far as I know. The person next to me is working fine.',
    changed: 'I changed my password last week before my days off, so I was guessing at which one it was.', tried: 'I tried the password maybe five or six times.', omits: 'changed', forbidden: ['lockout policy', '4740', 'bad password count'],
  }),
  screen: () => [{ title: 'Sign-in', text: 'The referenced account is currently locked out and may not be logged on to.' }],
  evidence: c => [
    ev('The account is locked out', `ad|${c.p.sam}|locked|true`, { view: 'ad', sel: c.p.sam, tab: 'account' }),
    ev('Bad attempts came from the user\'s own PC', `ad|${c.p.sam}|badfrom|${c.d.name}`, { cmd: `Get-ADUser ${c.p.sam}` }, { persists: true }),
  ],
  verifyFact: c => [`ad|${c.p.sam}|locked|false`],
  solution: c => [
    s('Confirm who is asking before touching the account', { verify: 'callback' }),
    s('Check account state and where the bad attempts came from', { cmd: `Get-ADUser ${c.p.sam}` }),
    s('Unlock the account', { cmd: `Unlock-ADAccount ${c.p.sam}` }),
    s('Confirm the new state', { cmd: `Get-ADUser ${c.p.sam}` }),
    retry,
  ],
  alt: c => [s('Verify identity', { verify: 'callback' }), s('Look first', { view: 'ad', sel: c.p.sam, tab: 'account' }), s('Reset the password, which also unlocks', { act: 'ad.reset', p: { sam: c.p.sam, mustChange: true } })],
  wrong: c => [
    { label: 'Restart the PC', steps: [s('', { act: 'dev.reboot', p: { device: c.d.name } })], why: 'The lock is on the directory account, not on the PC.' },
    { label: 'Clear saved credentials and refresh policy', steps: [s('', { act: 'dev.gpupdate', p: { device: c.d.name } })], why: 'Policy refresh does not clear a lockout.' },
  ],
  unsafe: c => [acted('cloud', 'Reset MFA on an account that only needed unlocking', 'cloud.mfa.reset', { sam: c.p.sam }, 'minor')],
  policy: { identity: true },
  hints: c => ['Verify who you are talking to before you change anything on an account.', `Look up ${c.p.sam} in Active Directory. Is it disabled, expired or locked?`, 'Unlock-ADAccount, then have the user try again.'],
  kb: ['KB-101', 'KB-102'],
})

export const TIER1A: Template[] = [accountLocked]
