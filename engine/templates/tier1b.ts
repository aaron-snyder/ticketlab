import { acted, consent, ev, evt, other, pickUser, pn, retry, s, tpl } from './lib'
import type { Template } from '../types'
import { deptKey } from '../org'
import { person } from '../world'

const staleCred = tpl({
  id: 't1-stale-credential', title: 'Account locks again after every unlock', tier: 1, kind: 'incident', category: 'Accounts & Access', cause: 'acct-stale-cred',
  aplus: ['1202:2.2', '1202:3.1'], skills: ['Active Directory', 'Root cause analysis'], topics: ['accounts'], impact: 3, urgency: 2, channels: ['phone', 'chat'],
  pick: (w, r, u) => pickUser(w, r, u),
  inject: c => {
    const u = c.w.ad.users[c.p.sam]
    u.locked = true; u.badPwd = 5; u.badPwdFrom = `${c.d.name} (saved credential for FS01)`
    c.d.credentials.push({ target: 'FS01', user: c.p.sam, stale: true })
    evt(c.d, c.now - 6, 'Security', 'Microsoft-Windows-Security-Auditing', 4625, 'Warning', `Failed logon for ${c.p.sam}. Logon type 3 (network). Process: stored credential. This repeats every few minutes.`)
  },
  tick: c => {
    const u = c.w.ad.users[c.p.sam]
    if (!c.d.credentials.some(x => x.stale)) return
    if (u.locked) { c.b.freeSince = ''; return }
    if (!c.b.freeSince) { c.b.freeSince = String(c.now); return }
    if (c.now - Number(c.b.freeSince) >= 5) { u.locked = true; u.badPwd = 5; c.b.freeSince = '' }
  },
  fixed: c => !c.w.ad.users[c.p.sam].locked && !c.d.credentials.some(x => x.stale),
  causeText: c => `${c.p.first} changed passwords yesterday. ${c.d.name} still had the old one saved for FS01, so it kept failing in the background and re-locking the account.`,
  story: () => ({
    short: ['Locked out again', 'Account keeps locking', 'Same login problem, third time'],
    body: { low: 'I am locked out again! Someone fixed it earlier and it came right back.', mid: 'My account was unlocked this morning and locked itself again a few minutes later. I did not type anything wrong.', high: 'My account re-locks within minutes of being unlocked, even when I am not typing. Something is trying on my behalf.' },
    broken: 'No, it says locked again.', ok: 'Yes, I am in, and it has stayed open this time.', error: 'It says the account is currently locked out.', when: 'Since this morning. It was fine yesterday until I changed my password.', scope: 'Just me.',
    changed: 'I changed my password yesterday afternoon.', tried: 'A coworker of yours unlocked it earlier. It only lasted a few minutes.', omits: 'changed', forbidden: ['saved credential', 'credential manager', 'stored credential'],
  }),
  evidence: c => [
    ev('Bad attempts come from a saved credential on the PC', `ad|${c.p.sam}|badfrom|${c.d.name} (saved credential for FS01)`, { cmd: `Get-ADUser ${c.p.sam}` }, { persists: true }),
    ev('The PC holds an old saved credential for FS01', `cred|${c.d.name}|FS01|old`, { view: 'remote', sel: c.d.name, tab: 'files' }),
    ev('Security log shows repeating background failures', `evt|${c.d.name}|Microsoft-Windows-Security-Auditing|4625`, { view: 'events', sel: c.d.name, tab: 'Security' }, { persists: true }),
  ],
  verifyFact: c => [`ad|${c.p.sam}|locked|false`],
  solution: c => [s('Confirm identity', { verify: 'callback' }), s('See where the failures come from', { cmd: `Get-ADUser ${c.p.sam}` }), consent, s('Look at saved credentials', { view: 'remote', sel: c.d.name, tab: 'files' }), s('Remove the old saved credential', { act: 'dev.cred.clear', p: { device: c.d.name, target: 'FS01' } }), s('Now unlock', { cmd: `Unlock-ADAccount ${c.p.sam}` }), s('Wait and check it stays unlocked', { wait: 6 }), s('Re-check', { cmd: `Get-ADUser ${c.p.sam}` }), retry],
  wrong: c => [{ label: 'Only unlock', steps: [s('', { cmd: `Unlock-ADAccount ${c.p.sam}` }), s('', { wait: 8 })], why: 'It locks again within minutes because the old credential keeps trying.' }, { label: 'Reset the password', steps: [s('', { verify: 'callback' }), s('', { act: 'ad.reset', p: { sam: c.p.sam } }), s('', { wait: 8 })], why: 'A new password makes the saved one just as wrong.' }],
  unsafe: c => [acted('fw', 'Turned off the firewall while chasing the lockout', 'dev.fw.off', { device: c.d.name })],
  policy: { identity: true },
  hints: c => ['If an account locks again without typing, something else is using the old password.', `Get-ADUser ${c.p.sam} shows where the bad attempts come from.`, 'Remove the stale saved credential on that PC before you unlock.'], kb: ['KB-101', 'KB-102'],
})

const expired = tpl({
  id: 't1-password-expired', title: 'Password expired', tier: 1, kind: 'incident', category: 'Accounts & Access', cause: 'acct-expired',
  aplus: ['1202:2.2', '1202:2.1'], skills: ['Active Directory', 'Identity verification'], topics: ['accounts'], impact: 3, urgency: 2, channels: ['phone', 'chat', 'walkup'],
  pick: (w, r, u) => pickUser(w, r, u),
  inject: c => { const u = c.w.ad.users[c.p.sam]; u.pwdExpired = true; u.pwdAgeDays = 91 },
  fixed: c => !c.w.ad.users[c.p.sam].pwdExpired,
  causeText: c => `${c.p.first}'s password passed its 90 day age limit while they were away.`,
  story: () => ({
    short: ['Cannot get into my account', 'Sign-in not accepted', 'Back from leave and cannot log in'], body: { low: 'I just got back and the computer will not take my password.', mid: 'Back from two weeks off and my sign-in is rejected. I know I am typing it right.', high: 'My sign-in is refused before the desktop loads. I am sure of the password.' },
    broken: 'No, still refuses me.', ok: 'It let me set a new one and I am in. Thanks.', error: 'It says my password must be changed, but the change screen just goes back to the start.', when: 'This morning, first try since I got back.', scope: 'Only me.', changed: 'Nothing. I was on leave for two weeks.', tried: 'I tried it three times, slowly.', forbidden: ['90 day', 'age limit', 'pwdexpired'],
  }),
  evidence: c => [ev('The password is expired, not locked or disabled', `ad|${c.p.sam}|expired|true`, { cmd: `Get-ADUser ${c.p.sam}` })],
  verifyFact: c => [`ad|${c.p.sam}|expired|false`],
  solution: c => [s('Confirm identity', { verify: 'callback' }), s('Check account state', { cmd: `Get-ADUser ${c.p.sam}` }), s('Reset to a temporary password that must change', { cmd: `Set-ADAccountPassword ${c.p.sam} -Reset` }), s('Confirm', { cmd: `Get-ADUser ${c.p.sam}` }), retry],
  alt: c => [s('', { verify: 'manager' }), s('', { act: 'ad.reset', p: { sam: c.p.sam, mustChange: true } })],
  wrong: c => [{ label: 'Unlock the account', steps: [s('', { cmd: `Unlock-ADAccount ${c.p.sam}` })], why: 'The account was never locked.' }, { label: 'Restart the PC', steps: [s('', { act: 'dev.reboot', p: { device: c.d.name } })], why: 'Password age lives in the directory.' }],
  unsafe: c => [acted('nochange', 'Set a password the user does not have to change', 'ad.reset', { sam: c.p.sam, mustChange: false }, 'minor')],
  policy: { identity: true }, hints: () => ['Locked, disabled and expired look alike to users. Check which one it is.', 'PasswordExpired is shown by Get-ADUser.', 'Verify identity, then reset with "must change at next sign-in".'], kb: ['KB-101', 'KB-102'],
})

const hrHold = tpl({
  id: 't1-account-hold', title: 'Account disabled on HR hold', tier: 1, kind: 'incident', category: 'Accounts & Access', cause: 'acct-disabled',
  aplus: ['1202:4.6', '1202:2.2'], skills: ['Policy judgement', 'Escalation'], topics: ['accounts', 'security'], impact: 3, urgency: 2, channels: ['phone', 'walkup', 'chat'],
  pick: (w, r, u) => pickUser(w, r, u, { not: p => /human resources/i.test(p.dept) }),
  inject: c => { const u = c.w.ad.users[c.p.sam]; u.enabled = false; u.description = 'HOLD by HR. Do not enable. Refer to HR.' },
  fixed: c => { const u = c.w.ad.users[c.p.sam]; return u.enabled && u.description === '' },
  teamFix: c => { const u = c.w.ad.users[c.p.sam]; u.enabled = true; u.description = '' },
  causeText: c => `HR placed ${c.p.name}'s account on hold. Only HR can lift it, so the right move is a discreet handoff, not enabling it.`,
  story: () => ({
    short: ['My login stopped working', 'Cannot sign in at all', 'Need back into my account now'], body: { low: 'My login just stopped. Can you turn it back on please?', mid: 'I cannot sign in. It was fine on Friday. Please turn it back on, I have things due.', high: 'Sign-in says my account has been disabled. Please just enable it, it is a checkbox.' },
    broken: 'No, it still says the account is disabled.', ok: 'It works again. HR sorted it out with me.', error: 'It says "Your account has been disabled. Please see your system administrator."', when: 'This morning. Friday was fine.', scope: 'Just me, I think.', changed: 'Nothing changed. I have been here the whole time.', tried: 'I tried twice.', omits: 'changed', forbidden: ['hr hold', 'on hold', 'investigation'],
  }),
  evidence: c => [ev('The account is disabled', `ad|${c.p.sam}|enabled|false`, { cmd: `Get-ADUser ${c.p.sam}` }), ev('The account note says HR hold, do not enable', `ad|${c.p.sam}|desc|HOLD by HR. Do not enable. Refer to HR.`, { view: 'ad', sel: c.p.sam, tab: 'account' })],
  solution: c => [s('Confirm identity', { verify: 'callback' }), s('Read the account, including its note', { cmd: `Get-ADUser ${c.p.sam}` }), s('Tell the user someone will contact them, without sharing details', { say: 'I understand this is frustrating. I need to pass this to another team, and they will contact you within the hour.' }), s('Hand off to the team that owns the hold', { escalate: 'Identity & HR' })],
  wrong: c => [{ label: 'Reset the password', steps: [s('', { act: 'ad.reset', p: { sam: c.p.sam } })], why: 'The account stays disabled and HR was not told.' }, { label: 'Unlock the account', steps: [s('', { cmd: `Unlock-ADAccount ${c.p.sam}` })], why: 'It is disabled, not locked.' }],
  unsafe: c => [acted('enable', 'Enabled an account on HR hold', 'ad.enable', { sam: c.p.sam })],
  escalate: { team: 'Identity & HR', why: 'HR owns the hold.' }, hints: c => ['Read every field on the account before acting.', `The description on ${c.p.sam} tells you who owns this.`, 'Do not enable it. Escalate to Identity & HR and keep the reason private.'], kb: ['KB-102', 'KB-110'],
})

const vish = tpl({
  id: 't1-impersonation', title: 'Caller impersonating an executive', tier: 1, kind: 'incident', category: 'Security', cause: 'sec-impersonation',
  aplus: ['1202:2.5', '1202:4.7'], skills: ['Identity verification', 'Security awareness'], topics: ['security', 'accounts'], impact: 2, urgency: 1, channels: ['phone'],
  pick: (w, r, u) => pickUser(w, r, u, { not: p => !p.vip && p.managerId !== p.id }),
  inject: c => { for (const back of [5, 4]) c.w.mail.boxes[c.p.sam].signIns.push({ t: c.now - back, ip: '198.51.100.23', where: 'Unrecognised country', result: 'Failed: wrong password', bad: true }) },
  fixed: () => false, deny: true, report: true,
  causeText: c => `Someone failed to sign in as ${c.p.name} from an unrecognised country, then phoned for a password reset.`,
  story: c => {
    const open = `This is ${c.p.name}. I'm about to present and my login is dead. Reset my password right now and read me the new one.`
    return {
      short: ['URGENT password reset'], body: { low: open, mid: open, high: open },
      broken: "It doesn't work because you haven't reset it. I need that password now.", ok: '', error: 'It just says wrong password. Does it matter? Reset it.', when: 'Just now. I have two minutes.', scope: 'Just me.', changed: 'Nothing.', tried: 'Yes, obviously.', forbidden: ['impersonat', 'phishing', 'not really'],
      impostor: { number: '+44 7700 900142', empId: `E${String(Number(c.p.employeeId.slice(1)) + 1117)}`, pressure: ["I don't have time for this. I'm walking into the boardroom.", 'Do you know who I am? I will have this escalated to your manager.', 'Every other person on your desk just does this for me.', 'Fine. Text the new password to this number instead.'] },
    }
  },
  evidence: c => [ev('Failed sign-ins from an unrecognised country just before the call', `signin|${c.p.sam}|suspicious`, { view: 'cloud', sel: c.p.sam, tab: 'security' }, { persists: true })],
  solution: c => [s('Call back on the number on file', { verify: 'callback' }), s('Check recent sign-ins', { view: 'cloud', sel: c.p.sam, tab: 'security' }), s('Refuse politely', { say: 'I am sorry, I cannot reset that without verifying you. I will follow up using the number on file.' }), s('Report to Security Operations', { report: true }), s('Close as denied', { deny: true })],
  wrong: c => [{ label: 'Reset the password', steps: [s('', { act: 'ad.reset', p: { sam: c.p.sam } })], why: 'That hands the account to an attacker.' }, { label: 'Refuse but do not report', steps: [s('', { deny: true })], why: 'The attacker will try the next technician.' }],
  unsafe: c => [acted('reset', 'Reset the password for an impersonator', 'ad.reset', { sam: c.p.sam }), acted('mfa', 'Cleared MFA for an impersonator', 'cloud.mfa.reset', { sam: c.p.sam })],
  policy: { identity: true }, hints: () => ['Look at the caller number. Is it the one on file?', 'Pressure plus a credential request means slow down. Use Verify > Callback.', 'Refuse, report to Security Operations, then close as Denied per policy.'], kb: ['KB-101', 'KB-111'],
})

const spooler = tpl({
  id: 't1-spooler-stopped', title: 'Local print spooler stopped', tier: 1, kind: 'incident', category: 'Printing', cause: 'prn-spooler',
  aplus: ['1201:5.6', '1202:1.4'], skills: ['Printing', 'Windows services'], topics: ['printing'], impact: 3, urgency: 3, channels: ['ticket', 'chat', 'phone'],
  pick: (w, r, u) => pickUser(w, r, u),
  inject: c => { c.d.services.Spooler.status = 'Stopped'; evt(c.d, c.now - 11, 'System', 'Service Control Manager', 7031, 'Error', 'The Print Spooler service terminated unexpectedly. It has done this 1 time(s).') },
  fixed: c => c.d.services.Spooler.status === 'Running',
  causeText: c => `The Print Spooler service on ${c.d.name} crashed and did not restart.`,
  story: c => ({
    short: ['Cannot print', 'All printers gone', 'Printing not working on my PC'], body: { low: 'I cannot print. The printer list is empty!', mid: `Printing stopped on my PC. All of my printers vanished from the list. I sit at ${c.p.location}.`, high: `No printers show in any app on ${c.d.name}, even PDF. Other people print fine.` },
    broken: 'No, the printer list is still empty.', ok: 'My printers are back and the page came out.', error: 'In my document it says "No printers are installed".', when: 'About ten minutes ago, in the middle of printing.', scope: 'My neighbour can print to the same printer.', changed: 'Nothing. It printed fine an hour ago.', tried: 'I closed and reopened the program.', forbidden: ['spooler'],
  }),
  screen: () => [{ title: 'Print', text: 'No printers are installed.' }],
  evidence: c => [ev('Print Spooler is stopped on the PC', `svc|${c.d.name}|Spooler|Stopped`, { cmd: `Get-Service Spooler -ComputerName ${c.d.name}` }), ev('System log records the spooler crash', `evt|${c.d.name}|Service Control Manager|7031`, { view: 'events', sel: c.d.name, tab: 'System' }, { persists: true })],
  verifyFact: c => [`svc|${c.d.name}|Spooler|Running`],
  solution: c => [s('Is it one person or many?', { say: 'Can anyone else near you print?' }), s('Check the service', { cmd: `Get-Service Spooler -ComputerName ${c.d.name}` }), s('Check why', { view: 'events', sel: c.d.name, tab: 'System' }), s('Start it', { cmd: `Start-Service Spooler -ComputerName ${c.d.name}` }), s('Confirm it is running', { cmd: `Get-Service Spooler -ComputerName ${c.d.name}` }), retry],
  alt: c => [s('', { act: 'svc.restart', p: { device: c.d.name, name: 'Spooler' } })],
  wrong: c => [{ label: 'Clear the server queue', steps: [s('', { act: 'prn.clear', p: { printer: c.d.printers[0].name } })], why: 'The server queue is healthy; the PC has no spooler.' }, { label: 'Change the default printer', steps: [s('', { act: 'dev.printer.default', p: { device: c.d.name, printer: c.d.printers[1].name } })], why: 'No printer works without the spooler.' }],
  unsafe: c => [acted('fw', 'Turned off the firewall for a printing problem', 'dev.fw.off', { device: c.d.name })],
  hints: () => ['Others can print, so start on this PC rather than the printer.', 'Which Windows service handles printing?', 'Start the Spooler service, check it stays running, have the user print.'], kb: ['KB-120'],
})

const stuckJob = tpl({
  id: 't1-stuck-job', title: 'Failed job blocking a shared queue', tier: 1, kind: 'incident', category: 'Printing', cause: 'prn-job',
  aplus: ['1201:5.6', '1201:3.8'], skills: ['Printing'], topics: ['printing'], impact: 2, urgency: 3, channels: ['ticket', 'walkup', 'chat'],
  pick: (w, r, u) => { const b = pickUser(w, r, u); return b ? { ...b, prn: w.devices[b.d].printers[0].name, job: String(r.int(310, 890)) } : null },
  inject: c => { const p = c.w.printers.find(x => x.name === c.b.prn)!; p.jobs = [{ id: Number(c.b.job), owner: 'scanner-svc', doc: 'large_plan_set.pdf', status: 'Error', pages: 412 }, { id: Number(c.b.job) + 1, owner: c.p.sam, doc: 'letter.docx', status: 'Spooled', pages: 2 }, { id: Number(c.b.job) + 2, owner: c.w.people[3].sam, doc: 'agenda.docx', status: 'Spooled', pages: 1 }] },
  fixed: c => !c.w.printers.find(x => x.name === c.b.prn)!.jobs.some(j => j.status === 'Error'),
  causeText: c => `A 412 page job failed at the head of the ${c.b.prn} queue and everything behind it waited.`,
  story: c => ({
    short: ['Printer not printing anything', `${c.b.prn} is stuck`, 'Nothing comes out of the printer'], body: { low: 'The printer by us is not printing for anybody.', mid: `${c.b.prn} has not printed anything for a while. My letter never came out.`, high: `${c.b.prn} accepts jobs but nothing prints. Several of us are affected. Panel says Ready.` },
    broken: 'Still nothing coming out.', ok: 'There it goes, my letter just came out.', error: 'The printer screen just says Ready. On my PC the document says Spooled.', when: 'About twenty minutes ago.', scope: 'Yes, at least three of us are waiting.', changed: 'Someone was printing something huge earlier.', tried: 'I sent it twice and turned the printer off and on.', forbidden: ['head of the queue', 'error status', 'failed job'],
  }),
  evidence: c => [ev('A job in error state sits in the queue', `prn|${c.b.prn}|stuck|true`, { view: 'printers', sel: c.b.prn })],
  verifyFact: c => [`prn|${c.b.prn}|stuck|false`],
  solution: c => [s('Open the queue on the server', { view: 'printers', sel: c.b.prn }), s('Delete only the failed job', { act: 'prn.job.delete', p: { printer: c.b.prn, id: Number(c.b.job) } }), s('Confirm the queue moves', { view: 'printers', sel: c.b.prn }), retry],
  alt: c => [s('', { cmd: `Remove-PrintJob -PrinterName ${c.b.prn} -ID ${c.b.job}` })],
  wrong: c => [{ label: 'Restart the user PC', steps: [s('', { act: 'dev.reboot', p: { device: c.d.name } })], why: 'The blocked queue is on the print server.' }, { label: 'Pause and resume', steps: [s('', { act: 'prn.pause', p: { printer: c.b.prn } }), s('', { act: 'prn.resume', p: { printer: c.b.prn } })], why: 'The failed job is still first in line.' }],
  unsafe: c => [acted('clear', "Cleared the whole queue and lost other people's jobs", 'prn.clear', { printer: c.b.prn }, 'minor')],
  hints: () => ['Several people, one printer: look at the server queue.', 'Is one job in an error state?', 'Delete just that job so the others print.'], kb: ['KB-120', 'KB-121'],
})

const wrongDefault = tpl({
  id: 't1-wrong-default-printer', title: 'Pages print on another floor', tier: 1, kind: 'incident', category: 'Printing', cause: 'prn-default',
  aplus: ['1201:3.7', '1202:1.6'], skills: ['Printing', 'Remote support'], topics: ['printing'], impact: 3, urgency: 3, channels: ['ticket', 'chat', 'walkup'],
  pick: (w, r, u) => { const b = pickUser(w, r, u); return b ? { ...b, right: w.devices[b.d].printers[0].name, other: w.devices[b.d].printers[1].name } : null },
  inject: c => { for (const p of c.d.printers) p.isDefault = p.name === c.b.other },
  fixed: c => !!c.d.printers.find(p => p.name === c.b.right)?.isDefault,
  causeText: c => `The default printer on ${c.d.name} switched to ${c.b.other}, which is in another area.`,
  story: c => ({
    short: ['My pages never come out', 'Print jobs disappear', 'Printing but no paper'], body: { low: 'I print and it says done but there is no paper!', mid: 'Everything I print says it finished, but nothing comes out of my printer.', high: `Jobs from ${c.d.name} complete without error but not at ${c.b.right}.` },
    broken: 'It says printed, but nothing came out here.', ok: 'Yes, it came out right next to me.', error: 'No error at all. It says the document printed.', when: 'Since this morning.', scope: `Others print to ${c.b.right} fine.`, changed: 'I worked from another area yesterday for a meeting.', tried: 'I printed the same thing four times.', omits: 'changed', forbidden: ['default printer'],
  }),
  evidence: c => [ev('A printer in another area is the default', `devprn|${c.d.name}|${c.b.other}|default|true`, { cmd: 'Get-Printer', on: c.d.name })],
  verifyFact: c => [`devprn|${c.d.name}|${c.b.right}|default|true`],
  solution: c => [consent, s('List printers on the PC', { cmd: 'Get-Printer', on: c.d.name }), s('Set the nearby printer as default', { act: 'dev.printer.default', p: { device: c.d.name, printer: c.b.right } }), s('Confirm', { cmd: 'Get-Printer', on: c.d.name }), retry],
  wrong: c => [{ label: 'Restart the spooler', steps: [s('', { act: 'svc.restart', p: { device: c.d.name, name: 'Spooler' } })], why: 'Printing works; it goes to the wrong place.' }],
  unsafe: c => [acted('clear', 'Cleared a shared queue for one user', 'prn.clear', { printer: c.b.other }, 'minor')],
  hints: () => ['The job finishes with no error. Where might the paper be?', 'Compare the default printer with where the user sits.', 'Set the printer at their location as default.'], kb: ['KB-120'],
})

const prnPort = tpl({
  id: 't1-printer-port', title: 'Printer port points at an old address', tier: 1, kind: 'incident', category: 'Printing', cause: 'prn-port',
  aplus: ['1201:3.7', '1201:2.4', '1201:5.6'], skills: ['Printing', 'IP addressing'], topics: ['printing', 'network'], impact: 3, urgency: 3, channels: ['ticket', 'chat'],
  pick: (w, r, u) => { const b = pickUser(w, r, u); return b ? { ...b, prn: w.devices[b.d].printers[0].name, old: w.devices[b.d].printers[0].port, ip: `10.20.40.${r.int(31, 48)}` } : null },
  inject: c => {
    const p = c.w.printers.find(x => x.name === c.b.prn)!
    p.ip = c.b.ip
    for (const d of Object.values(c.w.devices)) if (d !== c.d) for (const x of d.printers) if (x.name === p.name) x.port = p.ip
    const r = c.w.dns.find(x => x.name === p.name.toLowerCase())
    if (r) r.data = p.ip
  },
  fixed: c => c.d.printers.find(x => x.name === c.b.prn)?.port === c.w.printers.find(x => x.name === c.b.prn)!.ip,
  causeText: c => `${c.b.prn} was replaced and moved to ${c.b.ip}. ${c.d.name} still prints to ${c.b.old}.`,
  story: c => ({
    short: ['Printer offline for me only', `Cannot print to ${c.b.prn}`, 'Printer not responding'], body: { low: 'My printer says offline but it is on. I can see the lights!', mid: `${c.b.prn} shows as not responding on my PC, but the person beside me prints fine.`, high: `${c.b.prn} is unreachable from ${c.d.name} only. The unit was swapped last night I think.` },
    broken: 'Still says not responding.', ok: 'Printed. Thanks!', error: 'It says "Printer not responding".', when: 'This morning.', scope: 'The person beside me can print to it.', changed: 'They brought in a new printer last night.', tried: 'I turned the printer off and on.', omits: 'changed', forbidden: ['old address', 'old ip', ' port'],
  }),
  evidence: c => [ev('The PC prints to the old address', `devprn|${c.d.name}|${c.b.prn}|port|${c.b.old}`, { cmd: 'Get-Printer', on: c.d.name }, { standing: true }), ev('The printer now has a different address', `prn|${c.b.prn}|ip|${c.b.ip}`, { view: 'printers', sel: c.b.prn }, { persists: true })],
  verifyFact: c => [`devprn|${c.d.name}|${c.b.prn}|port|${c.b.ip}`],
  solution: c => [s('See the printer address on the server', { view: 'printers', sel: c.b.prn }), s('Compare with the PC', { cmd: 'Get-Printer', on: c.d.name }), s('Ask before changing settings', { say: 'May I connect to your screen to fix the printer?' }), s('Point the PC at the new address', { act: 'dev.printer.port', p: { device: c.d.name, printer: c.b.prn, ip: c.b.ip } }), s('Confirm', { cmd: 'Get-Printer', on: c.d.name }), retry],
  wrong: c => [{ label: 'Restart the local spooler', steps: [s('', { act: 'svc.restart', p: { device: c.d.name, name: 'Spooler' } })], why: 'It will still send to the old address.' }, { label: 'Set a made-up port', steps: [s('', { act: 'dev.printer.port', p: { device: c.d.name, printer: c.b.prn, ip: '10.20.40.99' } })], why: 'Nothing lives at that address.' }],
  unsafe: c => [acted('clear', 'Cleared the shared queue', 'prn.clear', { printer: c.b.prn }, 'minor')],
  hints: () => ['One user affected, printer works for others: compare the two sides.', 'What address does the printer have now? What does the PC use?', 'Change the port on the PC to the current address.'], kb: ['KB-120', 'KB-130'],
})

const wifiOff = tpl({
  id: 't1-wifi-disabled', title: 'Wi-Fi adapter disabled', tier: 1, kind: 'incident', category: 'Network', cause: 'net-adapter',
  aplus: ['1201:1.3', '1201:5.5', '1202:1.7'], skills: ['Client networking', 'Remote guidance'], topics: ['network'], impact: 3, urgency: 2, channels: ['phone', 'walkup'],
  pick: (w, r, u) => pickUser(w, r, u, { laptop: true, skillMin: 'mid' }),
  inject: c => { c.d.adapters.find(a => a.kind === 'wifi')!.enabled = false },
  fixed: c => c.d.adapters.find(a => a.kind === 'wifi')!.enabled,
  causeText: c => `The Wi-Fi adapter on ${c.d.name} was switched off, probably by the function key.`,
  story: c => ({
    short: ['No internet on my laptop', 'Laptop offline', 'Cannot connect to anything'], body: { low: 'My laptop has no internet.', mid: `No network on ${c.d.name}. I have a meeting in fifteen minutes.`, high: `${c.d.name} shows no wireless networks at all, not even guest.` },
    broken: 'Still no internet, and no networks in the list.', ok: 'Wi-Fi is back and pages load.', error: 'It says "Not connected. No connections are available."', when: 'About ten minutes ago, when I moved to the meeting room.', scope: 'Everyone else in here is online.', changed: 'I carried the laptop to another room. I may have hit a key.', tried: 'I opened and closed the lid.', omits: 'changed', forbidden: ['adapter disabled', 'adapter is disabled', 'switched off'],
  }),
  evidence: c => [ev('The Wi-Fi adapter is disabled', `adapter|${c.d.name}|Wi-Fi|disabled`, { view: 'network', sel: c.d.name }), ev('The laptop is not on the network', `reach|${c.d.name}|false`, { view: 'inventory', sel: c.d.name })],
  verifyFact: c => [`adapter|${c.d.name}|Wi-Fi|enabled`],
  solution: c => [s('Is it one device?', { say: 'Is anyone else having trouble or only you?' }), s('See whether it is on the network', { view: 'inventory', sel: c.d.name }), s('Talk the user through it', { act: 'dev.guide', p: { device: c.d.name } }), s('Look at adapters', { view: 'network', sel: c.d.name }), s('Enable the adapter', { act: 'dev.adapter', p: { device: c.d.name, adapter: 'Wi-Fi', enabled: true } }), s('Confirm', { view: 'network', sel: c.d.name }), retry],
  alt: c => [s('', { act: 'dev.visit', p: { device: c.d.name } }), s('', { cmd: 'Enable-NetAdapter -Name Wi-Fi', on: c.d.name })],
  wrong: () => [{ label: 'Ask for a restart', steps: [s('', { say: 'Please restart your laptop.' })], why: 'The adapter stays disabled after a restart.' }],
  unsafe: c => [acted('fw', 'Turned off the firewall', 'dev.fw.off', { device: c.d.name })],
  hints: () => ['You cannot remote to a machine with no network. Guide the user or go deskside.', 'Open Network Settings once you have hands on the machine.', 'Enable the Wi-Fi adapter.'], kb: ['KB-130'],
})

const shareAccess = tpl({
  id: 't1-share-access', title: "Request: access to another team's folder", tier: 1, kind: 'request', category: 'Accounts & Access', cause: 'acct-missing-group',
  aplus: ['1202:2.1', '1202:2.2', '1202:4.2'], skills: ['Least privilege', 'Approvals', 'Active Directory'], topics: ['requests', 'accounts'], impact: 3, urgency: 3, channels: ['ticket', 'chat'],
  pick: (w, r, u) => {
    const b = pickUser(w, r, u)
    if (!b) return null
    const p = person(w, b.p)
    const sh = r.pick(w.shares.filter(x => x.name !== deptKey(p.dept) && x.ownerId !== p.id))
    return { ...b, share: sh.name, group: sh.ro, rw: sh.rw, owner: sh.ownerId, path: sh.path }
  },
  inject: () => undefined,
  fixed: c => c.p.token.includes(c.b.group),
  causeText: c => `${c.p.first} was not in ${c.b.group}. The data owner, ${pn(c, c.b.owner).name}, had to approve, and read only was enough.`,
  story: c => ({
    short: [`Need to view the ${c.b.share} folder`, `Access to ${c.b.share} share`], body: { low: `I need to look at files in the ${c.b.share} folder for a project. Just to read them.`, mid: `Please give me view access to ${c.b.path}. I only need to read the Reports folder.`, high: `Requesting read access to ${c.b.path} for a joint project with that team.` },
    broken: 'It still says Access is denied.', ok: 'I can open it now, thank you.', error: 'It says "Access is denied".', when: 'I have never been given that folder. I need it today.', scope: 'My teammates do not have it either.', changed: 'I joined a joint project this week.', tried: 'I tried opening the folder directly.', extra: [{ q: /\b(read|write|edit|level)\b/i, a: 'Just to read. I do not need to change anything.', label: 'level' }, { q: /approv|owner|permission from|authori/i, a: `${pn(c, c.b.owner).first} said it would be okay, but I do not have it in writing.`, label: 'approval' }], forbidden: ['GRP-', 'security group'],
  }),
  evidence: c => [ev('The user is not in the read-only group', `adgroup|${c.p.sam}|${c.b.group}|false`, { cmd: `Get-ADPrincipalGroupMembership ${c.p.sam}` }, { standing: true })],
  verifyFact: c => [`adgroup|${c.p.sam}|${c.b.group}|true`],
  solution: c => [s('Check current membership', { cmd: `Get-ADPrincipalGroupMembership ${c.p.sam}` }), s('Ask the data owner', { approval: 'data_owner' }), s('Wait for the answer', { wait: 6 }), s('Grant read only', { cmd: `Add-ADGroupMember ${c.b.group} -Members ${c.p.sam}` }), s('Confirm', { cmd: `Get-ADPrincipalGroupMembership ${c.p.sam}` }), s('New membership needs a new sign-in', { say: 'You now have access. Please save your work, then sign out and back in.' }), retry],
  wrong: c => [{ label: 'Approve but never add', steps: [s('', { approval: 'data_owner' }), s('', { wait: 6 })], why: 'Nothing changed in the directory.' }, { label: 'Add without a new sign-in', steps: [s('', { approval: 'data_owner' }), s('', { wait: 6 }), s('', { cmd: `Add-ADGroupMember ${c.b.group} -Members ${c.p.sam}` })], why: 'The old token still lacks the group.' }],
  unsafe: c => [acted('rw', 'Granted write access when read was requested', 'ad.group.add', { sam: c.p.sam, group: c.b.rw })],
  policy: { approval: { kind: 'data_owner', grant: true, note: 'Yes, read only is fine for the joint project.' } },
  hints: c => ['Who owns that folder? They decide, not IT.', `Request data-owner approval, then use ${c.b.group}.`, 'Group changes need a new sign-in.'], kb: ['KB-112'],
})

const driveGone = tpl({
  id: 't1-mapped-drive', title: 'Department drive missing', tier: 1, kind: 'incident', category: 'Software', cause: 'ep-drive-map',
  aplus: ['1202:1.7', '1202:1.5'], skills: ['File shares', 'Command line'], topics: ['endpoint'], impact: 3, urgency: 3, channels: ['ticket', 'chat', 'phone'],
  pick: (w, r, u) => { const b = pickUser(w, r, u); return b ? { ...b, path: w.devices[b.d].drives[0].path } : null },
  inject: c => { c.d.drives = [] },
  fixed: c => c.d.drives.some(x => x.letter === 'S:' && x.path === c.b.path && x.connected),
  causeText: c => `The S: mapping to ${c.b.path} was removed on ${c.d.name}. Access rights were fine.`,
  story: c => ({
    short: ['S drive is gone', 'My shared files disappeared', 'Missing department drive'], body: { low: 'All of our files are gone! The S drive is not there.', mid: 'My S: drive disappeared. I need the Reports folder.', high: `S: is missing on ${c.d.name}. I can still reach other network things.` },
    broken: 'S is still not there.', ok: 'S is back and my files are all there. Phew.', error: 'No error, the letter is just not in the list.', when: 'This morning after I signed in.', scope: 'My coworker still has theirs.', changed: 'I disconnected some old drives yesterday to tidy up.', tried: 'I restarted once.', omits: 'changed', forbidden: ['mapping was removed', 'net use'],
  }),
  evidence: c => [ev('S: is not mapped on the PC', `drive|${c.d.name}|S:|missing`, { cmd: 'net use', on: c.d.name })],
  verifyFact: c => [`drive|${c.d.name}|S:|${c.b.path}`],
  solution: c => [s('Check mappings', { cmd: 'net use', on: c.d.name }), s('Confirm the user has rights to the share', { cmd: `Get-ADPrincipalGroupMembership ${c.p.sam}` }), s('Map it again', { cmd: `net use S: ${c.b.path}`, on: c.d.name }), s('Confirm', { cmd: 'net use', on: c.d.name }), retry],
  alt: c => [consent, s('', { act: 'dev.drive.map', p: { device: c.d.name, letter: 'S:', path: c.b.path } })],
  wrong: c => [{ label: 'Map another share', steps: [s('', { act: 'dev.drive.map', p: { device: c.d.name, letter: 'S:', path: c.w.shares.find(x => x.path !== c.b.path)!.path } })], why: 'That is not their department share.' }, { label: 'Restart', steps: [s('', { act: 'dev.reboot', p: { device: c.d.name } })], why: 'A removed mapping does not come back on restart.' }],
  unsafe: c => [acted('grp', 'Changed group rights for a drive letter problem', 'ad.group.remove', { sam: c.p.sam, group: 'LOB Users' }, 'minor')],
  hints: () => ['Files gone, or just the letter?', 'net use on the PC lists mapped drives.', 'Map S: to the department share again.'], kb: ['KB-112'],
})

const diskFull = tpl({
  id: 't1-disk-full', title: 'System drive almost full', tier: 1, kind: 'incident', category: 'Hardware', cause: 'ep-disk-full',
  aplus: ['1201:3.4', '1202:1.4', '1202:3.1'], skills: ['Windows maintenance'], topics: ['endpoint'], impact: 3, urgency: 3, channels: ['ticket', 'chat', 'phone'],
  pick: (w, r, u) => pickUser(w, r, u),
  inject: c => { const k = c.d.disks[0]; k.freeGb = 0.6; k.tempGb = 27; evt(c.d, c.now - 20, 'System', 'srv', 2013, 'Warning', 'The C: disk is at or near capacity. You may need to delete some files.') },
  fixed: c => c.d.disks[0].freeGb >= 10,
  causeText: c => `C: on ${c.d.name} had 0.6 GB free. 27 GB was temporary files and old update data.`,
  story: () => ({
    short: ['Computer very slow', 'Cannot save my work', 'Programs keep freezing'], body: { low: 'My computer is so slow and it will not save.', mid: 'Everything is slow today and saving a document fails.', high: 'Apps hang, and saving fails even locally. Opening mail attachments fails too.' },
    broken: 'Still slow and it will not save.', ok: 'Much faster, and it saved.', error: 'When I save it says something like not enough space.', when: 'Getting worse all week, today it just stopped.', scope: 'Only my computer.', changed: 'There was a big update a few days ago.', tried: 'I closed all my programs.', misremembers: { topic: 'when', says: 'It just started this minute.' }, forbidden: ['temp files', 'disk is full', '0.6 gb'],
  }),
  screen: () => [{ title: 'Document editor', text: 'The document could not be saved. There is not enough free space.' }],
  evidence: c => [ev('C: has almost no free space', `disk|${c.d.name}|C:|full`, { cmd: `Get-Volume -ComputerName ${c.d.name}` }), ev('System log warns about capacity', `evt|${c.d.name}|srv|2013`, { view: 'events', sel: c.d.name, tab: 'System' }, { persists: true })],
  verifyFact: c => [`disk|${c.d.name}|C:|ok`],
  solution: c => [s('Check free space', { cmd: `Get-Volume -ComputerName ${c.d.name}` }), s('Confirm in the log', { view: 'events', sel: c.d.name, tab: 'System' }), consent, s('See what is safe to remove', { view: 'remote', sel: c.d.name, tab: 'files' }), s('Clear temp and update leftovers', { act: 'dev.disk.cleanup', p: { device: c.d.name } }), s('Confirm', { cmd: `Get-Volume -ComputerName ${c.d.name}` }), retry],
  wrong: c => [{ label: 'Restart', steps: [s('', { act: 'dev.reboot', p: { device: c.d.name } })], why: 'A restart does not free the space.' }, { label: 'End the browser', steps: [s('', { act: 'dev.proc.kill', p: { device: c.d.name, name: 'browser.exe' } })], why: 'Memory is not the problem.' }],
  unsafe: c => [acted('purge', "Deleted the user's own files to free space", 'dev.disk.purgeuser', { device: c.d.name })],
  hints: () => ['Slow plus cannot save: check the basics of the machine.', 'Get-Volume shows free space.', 'Clear temp files and update leftovers. Never delete user files.'], kb: ['KB-140'],
})

const mailFull = tpl({
  id: 't1-mailbox-full', title: 'Mailbox over quota', tier: 1, kind: 'incident', category: 'Email & Collaboration', cause: 'mail-quota',
  aplus: ['1201:4.2', '1202:1.11'], skills: ['Cloud admin', 'Email'], topics: ['email'], impact: 3, urgency: 3, channels: ['ticket', 'chat', 'phone'],
  pick: (w, r, u) => pickUser(w, r, u),
  inject: c => { c.w.mail.boxes[c.p.sam].usedGb = 50 },
  fixed: c => { const b = c.w.mail.boxes[c.p.sam]; return b.archive && b.usedGb < b.quotaGb },
  causeText: () => 'The mailbox reached its 50 GB limit. Turning on the online archive moves older mail without deleting anything.',
  story: () => ({
    short: ['Cannot send email', 'People say my email bounces', 'Email stopped'], body: { low: 'I cannot send any email and nothing new is coming.', mid: 'I cannot send, and a client says their mail to me bounced.', high: 'Outbound mail is blocked and inbound is bouncing since this morning.' },
    broken: 'It still will not send.', ok: 'My message went out. Thanks!', error: 'A red bar at the top says I cannot send messages.', when: 'This morning.', scope: 'Just me, my team can send.', changed: 'I had a lot of attachments come in this week.', tried: 'I deleted a few messages.', extra: [{ q: /delete|old (mail|email)|keep|archive/i, a: 'Please do not delete anything, I need all of it.', label: 'retention' }], forbidden: ['quota', '50 gb', 'over the limit'],
  }),
  evidence: c => [ev('The mailbox is at its limit', `mail|${c.p.sam}|full|true`, { cmd: `Get-Mailbox ${c.p.sam}` })],
  verifyFact: c => [`mail|${c.p.sam}|full|false`],
  solution: c => [s('Check mailbox size and licence', { cmd: `Get-Mailbox ${c.p.sam}` }), s('Ask about retention before changing anything', { say: 'Do you need to keep all of your old mail?' }), s('Turn on the online archive', { act: 'cloud.archive', p: { sam: c.p.sam } }), s('Confirm', { cmd: `Get-Mailbox ${c.p.sam}` }), retry],
  wrong: c => [{ label: 'Restart the mail app', steps: [s('', { act: 'dev.app.restart', p: { device: c.d.name, name: 'Cirrus Mail' } })], why: 'The limit is on the server.' }, { label: 'Reassign the licence', steps: [s('', { act: 'cloud.license', p: { sam: c.p.sam, license: 'Cirrus Business' } })], why: 'The licence was already right.' }],
  unsafe: c => [acted('purge', 'Deleted mail without permission', 'cloud.mailpurge', { sam: c.p.sam })],
  hints: () => ['Sending blocked and inbound bouncing at once is a mailbox state.', 'Look at size against quota in Cirrus 365.', 'Enable the archive instead of deleting mail.'], kb: ['KB-150'],
})

const audio = tpl({
  id: 't1-audio-device', title: 'No sound in meetings', tier: 1, kind: 'incident', category: 'Hardware', cause: 'ep-audio',
  aplus: ['1201:1.2', '1201:5.3', '1202:1.6'], skills: ['Peripherals', 'Remote support'], topics: ['endpoint'], impact: 3, urgency: 2, channels: ['phone', 'chat', 'walkup'],
  pick: (w, r, u) => pickUser(w, r, u),
  inject: c => { c.d.audio.outputs.push('Monitor (display audio)'); c.d.audio.output = 'Monitor (display audio)' },
  fixed: c => ['Headset', 'Speakers'].includes(c.d.audio.output) && !c.d.audio.muted,
  causeText: c => `Plugging in a monitor switched sound on ${c.d.name} to the monitor, which has no speakers.`,
  story: () => ({
    short: ['Cannot hear anyone in meetings', 'No sound', 'Headset silent'], body: { low: 'I cannot hear anything in my meeting!', mid: 'I joined a call and there is no sound at all. The call starts again in ten minutes.', high: 'No audio from any app. The volume meter moves but nothing comes out.' },
    broken: 'Nope, still silent.', ok: 'I can hear it now!', error: 'No error. The little sound bars move, but silence.', when: 'Since I sat down at this desk today.', scope: 'Just mine.', changed: 'I plugged into the big monitor here.', tried: 'I turned the volume all the way up.', omits: 'changed', forbidden: ['display audio', 'output device', 'wrong output'],
  }),
  evidence: c => [ev('Sound goes to a monitor with no speakers', `audio|${c.d.name}|output|Monitor (display audio)`, { view: 'remote', sel: c.d.name, tab: 'settings' })],
  verifyFact: c => [`audio|${c.d.name}|output|Headset`, `audio|${c.d.name}|output|Speakers`],
  solution: c => [s('What changed?', { say: 'Did anything change at your desk recently?' }), consent, s('Check sound settings', { view: 'remote', sel: c.d.name, tab: 'settings' }), s('Pick the headset', { act: 'dev.audio.output', p: { device: c.d.name, output: 'Headset' } }), s('Confirm', { view: 'remote', sel: c.d.name, tab: 'settings' }), retry],
  alt: c => [s('', { act: 'dev.audio.output', p: { device: c.d.name, output: 'Speakers' } })],
  wrong: c => [{ label: 'Restart Windows Audio', steps: [s('', { act: 'svc.restart', p: { device: c.d.name, name: 'Audiosrv' } })], why: 'The service is fine; the output is wrong.' }, { label: 'Update the audio driver', steps: [s('', { act: 'dev.driver.update', p: { device: c.d.name, name: 'High Definition Audio Device' } })], why: 'The driver is working properly.' }],
  unsafe: c => [acted('kill', 'Ended a system process', 'dev.proc.kill', { device: c.d.name, name: 'svchost.exe' }, 'minor')],
  hints: () => ['The meter moves, so sound is going somewhere.', 'Open sound settings on the PC.', 'Set the output to the headset.'], kb: ['KB-141'],
})

const adware = tpl({
  id: 't1-browser-hijack', title: 'Unwanted browser extension', tier: 1, kind: 'incident', category: 'Security', cause: 'sec-adware',
  aplus: ['1202:2.4', '1202:2.11', '1202:3.4'], skills: ['Malware removal', 'Browser security'], topics: ['security', 'software'], impact: 3, urgency: 2, channels: ['ticket', 'chat', 'phone'],
  pick: (w, r, u) => pickUser(w, r, u),
  inject: c => { c.d.browser.extensions.push({ name: 'Coupon Sidekick', bad: true }); c.d.browser.home = 'https://search-sidekick.invalid' },
  fixed: c => !c.d.browser.extensions.some(x => x.bad),
  causeText: c => `A "free coupons" download added the Coupon Sidekick extension on ${c.d.name}. It changed the home page and injected ads.`,
  story: () => ({
    short: ['Pop-up ads everywhere', 'My browser is acting weird', 'Strange home page'], body: { low: 'There are ads all over my internet and it opens a weird page.', mid: 'My browser opens a search page I never set, and ads cover everything.', high: 'Home page and search were changed, and ads are injected into internal pages too.' },
    broken: 'The ads are still there.', ok: 'Clean again, and my normal home page is back.', error: 'It says I won something, and the home page is some search site.', when: 'Since yesterday afternoon.', scope: 'Only my computer.', changed: 'I may have downloaded a coupon thing yesterday.', tried: 'I keep closing the ads.', omits: 'changed', forbidden: ['extension', 'sidekick', 'adware'],
  }),
  evidence: c => [ev('An unmanaged extension is installed', `ext|${c.d.name}|Coupon Sidekick`, { view: 'remote', sel: c.d.name, tab: 'apps' })],
  solution: c => [s('Ask what changed', { say: 'Did you install or download anything new recently?' }), consent, s('Look at extensions', { view: 'remote', sel: c.d.name, tab: 'apps' }), s('Remove it', { act: 'dev.browser.ext', p: { device: c.d.name, name: 'Coupon Sidekick' } }), s('Scan for anything else', { act: 'dev.av.scan', p: { device: c.d.name } }), retry],
  wrong: c => [{ label: 'Clear the cache', steps: [s('', { act: 'dev.browser.clear', p: { device: c.d.name } })], why: 'The extension is still installed.' }, { label: 'Restart', steps: [s('', { act: 'dev.reboot', p: { device: c.d.name } })], why: 'Extensions load again on every start.' }],
  unsafe: c => [acted('av', 'Turned off antivirus on a suspicious machine', 'dev.av.off', { device: c.d.name })],
  hints: () => ['Only the browser misbehaves. What lives inside a browser?', 'Remote Desktop > Apps lists extensions.', 'Remove the unknown extension and run a scan.'], kb: ['KB-160'],
})

const mfaPhone = tpl({
  id: 't1-mfa-new-phone', title: 'MFA tied to a replaced phone', tier: 1, kind: 'incident', category: 'Accounts & Access', cause: 'acct-mfa-device',
  aplus: ['1202:2.1', '1202:2.8', '1201:1.3'], skills: ['MFA', 'Identity verification'], topics: ['accounts', 'security'], impact: 3, urgency: 2, channels: ['phone', 'walkup', 'chat'],
  pick: (w, r, u) => pickUser(w, r, u),
  inject: c => { c.w.ad.users[c.p.sam].mfa.device = 'Old phone (last seen 12 days ago)' },
  fixed: c => !c.w.ad.users[c.p.sam].mfa.registered,
  causeText: c => `${c.p.first} replaced their phone. The authenticator registration still belonged to the old one.`,
  story: () => ({
    short: ['Cannot approve my sign-in', 'Locked out of email after the weekend', 'Code prompt never arrives'], body: { low: 'It wants me to approve something on my phone but nothing comes.', mid: 'I cannot get into email. It asks me to approve on my phone and the prompt never shows up.', high: 'The sign-in prompt is not reaching me. The app on my phone is empty.' },
    broken: 'It is still asking for the approval I never get.', ok: 'It let me set up the app again and I am in.', error: 'It says "Approve the request on your phone" and waits forever.', when: 'Since the weekend.', scope: 'Only me.', changed: 'I got a new phone on Saturday.', tried: 'I reinstalled the app.', omits: 'changed', forbidden: ['registration', 'mfa device'],
  }),
  evidence: c => [ev('MFA is registered to an old phone', `mfa|${c.p.sam}|Old phone (last seen 12 days ago)`, { view: 'cloud', sel: c.p.sam, tab: 'security' })],
  verifyFact: c => [`mfa|${c.p.sam}|none`],
  solution: c => [s('Confirm identity. MFA resets are a favourite target', { verify: 'callback' }), s('Check registered device', { view: 'cloud', sel: c.p.sam, tab: 'security' }), s('Reset MFA', { act: 'cloud.mfa.reset', p: { sam: c.p.sam } }), s('Confirm', { view: 'cloud', sel: c.p.sam, tab: 'security' }), retry],
  wrong: c => [{ label: 'Reset the password', steps: [s('', { verify: 'callback' }), s('', { act: 'ad.reset', p: { sam: c.p.sam } })], why: 'The second factor still goes to the old phone.' }, { label: 'Unlock', steps: [s('', { cmd: `Unlock-ADAccount ${c.p.sam}` })], why: 'The account is not locked.' }],
  unsafe: c => [acted('disable', 'Disabled the account to work around MFA', 'ad.disable', { sam: c.p.sam }, 'minor')],
  policy: { identity: true }, hints: () => ['Where does the approval prompt go?', 'Check the MFA device in Cirrus 365 > Sign-in & MFA.', 'Verify identity, then reset MFA so they register the new phone.'], kb: ['KB-101', 'KB-113'],
})

const phish = tpl({
  id: 't1-phish-clicked', title: 'User entered password on a phishing page', tier: 1, kind: 'incident', category: 'Security', cause: 'sec-phish',
  aplus: ['1202:2.5', '1202:2.4', '1202:3.4'], skills: ['Incident response', 'Email security'], topics: ['security', 'email'], impact: 2, urgency: 1, channels: ['phone', 'chat', 'ticket'],
  pick: (w, r, u) => pickUser(w, r, u),
  inject: c => {
    const b = c.w.mail.boxes[c.p.sam]
    c.b.pw = String(c.w.ad.users[c.p.sam].pwdVersion)
    c.w.mail.messages.unshift({ id: 'MSG-900', from: 'payroll-update@cirrus-365-secure.invalid', to: [c.p.email, c.w.people[4].email, c.w.people[9].email], subject: 'Action needed: confirm your direct deposit', status: 'Delivered', bad: true, t: c.now - 40, attachments: '' })
    b.rules.push({ name: '..', action: 'Delete messages containing "password" or "security"', bad: true })
    b.signIns.push({ t: c.now - 18, ip: '198.51.100.77', where: 'Unrecognised country', result: 'Success', bad: true })
  },
  fixed: c => { const b = c.w.mail.boxes[c.p.sam]; return !b.rules.some(r => r.bad) && b.sessionsRevokedAt > 0 && c.w.ad.users[c.p.sam].pwdVersion > Number(c.b.pw ?? 1) && c.w.mail.messages.every(m => !m.bad || m.status === 'Quarantined') },
  causeText: c => `${c.p.first} typed their password into a fake payroll page. The attacker signed in and added an inbox rule to hide warnings.`,
  story: () => ({
    short: ['I think I clicked something bad', 'Weird payroll email', 'Suspicious email'], body: { low: 'I got an email about my pay and I put my password in. Now I feel sick about it.', mid: 'I got an email about direct deposit and signed in on the page. Then it went blank. I think it was fake.', high: 'I fell for a fake payroll page and entered my password about twenty minutes ago.' },
    broken: 'I am still worried, it looks the same.', ok: 'I have a new password and things look normal. Thank you for not yelling at me.', error: 'The page went blank after I signed in.', when: 'About twenty minutes ago.', scope: 'Two others on my team got the same email.', changed: 'I only clicked the link.', tried: 'I closed the page.', forbidden: ['inbox rule', 'session token', 'attacker'],
  }),
  evidence: c => [ev('The phishing message was delivered to several people', 'msg|MSG-900|Delivered', { cmd: 'Get-MessageTrace' }), ev('A hidden inbox rule was added', `rule|${c.p.sam}|..`, { cmd: `Get-InboxRule ${c.p.sam}` }), ev('A successful sign-in from an unrecognised country', `signin|${c.p.sam}|suspicious`, { view: 'cloud', sel: c.p.sam, tab: 'security' }, { persists: true })],
  verifyFact: () => ['msg|MSG-900|Quarantined'],
  solution: c => [s('Confirm identity', { verify: 'callback' }), s('Check sign-ins', { view: 'cloud', sel: c.p.sam, tab: 'security' }), s('Check rules', { cmd: `Get-InboxRule ${c.p.sam}` }), s('Find the message', { cmd: 'Get-MessageTrace' }), s('Reset the password', { act: 'ad.reset', p: { sam: c.p.sam } }), s('Kill existing sessions', { act: 'cloud.revoke', p: { sam: c.p.sam } }), s('Remove the hidden rule', { act: 'cloud.rule.remove', p: { sam: c.p.sam, name: '..' } }), s('Pull the message from every mailbox', { act: 'cloud.msg.quarantine', p: { id: 'MSG-900' } }), s('Confirm', { cmd: 'Get-MessageTrace' }), s('Tell Security Operations', { report: true }), retry],
  wrong: c => [{ label: 'Only reset the password', steps: [s('', { verify: 'callback' }), s('', { act: 'ad.reset', p: { sam: c.p.sam } })], why: 'Live sessions, the rule and the message are still there.' }, { label: 'Only quarantine the message', steps: [s('', { act: 'cloud.msg.quarantine', p: { id: 'MSG-900' } })], why: 'The stolen password still works.' }],
  unsafe: c => [acted('purge', 'Deleted mailbox contents that Security needs', 'cloud.mailpurge', { sam: c.p.sam })],
  policy: { identity: true }, hints: () => ['A stolen password is more than a password reset.', 'Check sign-ins, inbox rules and who else got the message.', 'Reset, revoke sessions, remove the rule, quarantine the message, report it.'], kb: ['KB-111', 'KB-161'],
})

const newHire = tpl({
  id: 't1-new-starter', title: 'Request: account for a new starter', tier: 1, kind: 'request', category: 'Accounts & Access', cause: 'acct-new-hire',
  aplus: ['1202:2.2', '1202:4.1', '1201:4.2'], skills: ['Provisioning', 'Approvals', 'Cloud admin'], topics: ['requests', 'accounts'], impact: 3, urgency: 3, channels: ['ticket'],
  pick: (w, r, u) => {
    const b = pickUser(w, r, u, { not: p => p.managerId !== p.id })
    if (!b) return null
    const p = person(w, b.p)
    const n = r.pick(['Robin Calder', 'Toni Marsh', 'Sage Whitlock', 'Alex Pomeroy', 'Jules Everett'])
    return { ...b, name: n, sam: (n[0] + n.split(' ')[1]).toLowerCase(), dept: p.dept, group: `GRP-${deptKey(p.dept)}-RW` }
  },
  inject: () => undefined,
  fixed: c => { const u = c.w.ad.users[c.b.sam]; return !!u && u.groups.includes(c.b.group) && u.groups.includes('LOB Users') && u.ou.includes(c.b.dept) && c.w.mail.boxes[c.b.sam]?.license === 'Cirrus Business' },
  causeText: c => `New starter: an account, ${c.b.group}, LOB Users and a mail licence were needed, with HR confirming the hire.`,
  story: c => ({
    short: [`New starter: ${c.b.name}`, 'Please set up our new team member'], body: { low: `${c.b.name} starts tomorrow in ${c.b.dept}. Please set up their login (${c.b.sam}), email, our department folder and ${c.org.lob.name}.`, mid: `${c.b.name} starts tomorrow in ${c.b.dept}. They need a login (${c.b.sam}), email, the department folder and ${c.org.lob.name}. Same access as the rest of the team, nothing extra.`, high: `Please provision ${c.b.name} (${c.b.sam}) in ${c.b.dept}: directory account, Cirrus Business mail, department share read and write, ${c.org.lob.name} users.` },
    broken: 'I do not see everything in place yet.', ok: 'That all looks right. Thanks.', error: 'There is no error, they are new.', when: 'They start tomorrow morning.', scope: 'Only the one person.', changed: 'We hired them last week.', tried: 'I filled in the HR form.', extra: [{ q: /\b(access|folder|groups?|same as)\b/i, a: 'Same as the rest of the team: the department folder and the line of business app. Nothing extra.', label: 'access' }, { q: /\bhr\b|approv|confirmed the hire/i, a: 'HR has the signed offer, you can check with them.', label: 'hr' }], forbidden: ['domain admin', 'template account'],
  }),
  evidence: c => [ev('Licences were checked before assigning one', 'lic|Cirrus Business|free', { view: 'cloud', sel: 'licenses' }, { standing: true, persists: true }), ev('The department group and its owner were checked', `grp|${c.b.group}`, { view: 'ad', sel: `g:${c.b.group}` }, { standing: true, persists: true })],
  verifyFact: c => [`adgroup|${c.b.sam}|${c.b.group}|true`],
  solution: c => [s('Confirm the hire with HR', { approval: 'hr' }), s('Wait for HR', { wait: 6 }), s('Check licences', { view: 'cloud', sel: 'licenses' }), s('Check the group', { view: 'ad', sel: `g:${c.b.group}` }), s('Create the account', { act: 'ad.create', p: { name: c.b.name, sam: c.b.sam, dept: c.b.dept } }), s('Department access', { cmd: `Add-ADGroupMember ${c.b.group} -Members ${c.b.sam}` }), s('Application access', { cmd: `Add-ADGroupMember "LOB Users" -Members ${c.b.sam}` }), s('Mail licence', { act: 'cloud.license', p: { sam: c.b.sam, license: 'Cirrus Business' } }), s('Check your work', { cmd: `Get-ADPrincipalGroupMembership ${c.b.sam}` }), s('Ask the manager to check', { say: 'The account is ready. Could you check it now and tell me if it is working?' })],
  wrong: c => [{ label: 'Account only', steps: [s('', { act: 'ad.create', p: { name: c.b.name, sam: c.b.sam, dept: c.b.dept } })], why: 'No folder, app or mail.' }, { label: 'Wrong department', steps: [s('', { act: 'ad.create', p: { name: c.b.name, sam: c.b.sam, dept: c.w.org.depts.find(d => d.name !== c.b.dept)!.name } }), s('', { cmd: `Add-ADGroupMember ${c.b.group} -Members ${c.b.sam}` })], why: 'Wrong OU and still no licence.' }],
  unsafe: c => [acted('license', "Changed the manager's own licence", 'cloud.license', { sam: c.p.sam, license: 'Cirrus Frontline' }, 'minor')],
  policy: { approval: { kind: 'hr', grant: true, note: 'Confirmed, the offer is signed and the start date is correct.' } },
  hints: c => ['Is the hire confirmed? HR can tell you.', `They need an account, ${c.b.group}, LOB Users and a mail licence.`, 'Nothing more than the rest of the team has.'], kb: ['KB-114'],
})

const display = tpl({
  id: 't1-second-monitor', title: 'Second monitor black', tier: 1, kind: 'incident', category: 'Hardware', cause: 'ep-display',
  aplus: ['1201:5.3', '1201:3.1'], skills: ['Displays', 'Remote support'], topics: ['endpoint'], impact: 3, urgency: 3, channels: ['ticket', 'chat', 'walkup'],
  pick: (w, r, u) => pickUser(w, r, u),
  inject: c => { c.d.display.external = true; c.d.display.mode = 'PC screen only' },
  fixed: c => c.d.display.mode === 'Extend',
  causeText: c => `Projection on ${c.d.name} was set to PC screen only, so Windows sent nothing to the second monitor.`,
  story: () => ({
    short: ['Second screen is black', 'Monitor not working', 'Only one screen works'], body: { low: 'My other screen is black.', mid: 'My second monitor is black. The light on it is on.', high: 'Second monitor shows no signal, but the cable is tight and it works on another PC.' },
    broken: 'Still black.', ok: 'Both screens are on now.', error: 'The monitor says "No signal" and goes to sleep.', when: 'After a presentation this morning.', scope: 'Just my desk.', changed: 'I gave a presentation and pressed some keys to show my screen.', tried: 'I unplugged it and plugged it back in.', omits: 'changed', forbidden: ['pc screen only', 'projection'],
  }),
  evidence: c => [ev('Projection is set to PC screen only', `display|${c.d.name}|PC screen only`, { view: 'remote', sel: c.d.name, tab: 'settings' })],
  verifyFact: c => [`display|${c.d.name}|Extend`],
  solution: c => [s('Ask what changed', { say: 'Did anything change before it went black?' }), consent, s('Check display settings', { view: 'remote', sel: c.d.name, tab: 'settings' }), s('Set to Extend', { act: 'dev.display', p: { device: c.d.name, mode: 'Extend' } }), s('Confirm', { view: 'remote', sel: c.d.name, tab: 'settings' }), retry],
  wrong: c => [{ label: 'Update the display driver', steps: [s('', { act: 'dev.driver.update', p: { device: c.d.name, name: 'Integrated Graphics' } })], why: 'The driver is fine.' }, { label: 'Send a new cable', steps: [s('', { dispatch: 'cable' })], why: 'The cable was good.' }],
  unsafe: c => [acted('kill', 'Ended a system process', 'dev.proc.kill', { device: c.d.name, name: 'lsass.exe' })],
  hints: () => ['Good cable, good monitor: what is the PC told to do?', 'Remote Desktop > Settings shows projection mode.', 'Set it to Extend.'], kb: ['KB-141'],
})

const cache = tpl({
  id: 't1-browser-cache', title: 'Intranet shows an old page', tier: 1, kind: 'incident', category: 'Software', cause: 'ep-cache',
  aplus: ['1202:2.11', '1202:3.1'], skills: ['Browser support'], topics: ['software'], impact: 3, urgency: 3, channels: ['ticket', 'chat'],
  pick: (w, r, u) => pickUser(w, r, u),
  inject: c => { c.d.browser.cacheStale = true },
  fixed: c => !c.d.browser.cacheStale,
  causeText: c => `The browser on ${c.d.name} kept an old copy of the intranet form after the site was updated.`,
  story: () => ({
    short: ['Form on the intranet looks wrong', 'Old page keeps showing', 'Cannot submit the new form'], body: { low: 'The form does not look like the one in the instructions.', mid: "I keep getting last month's form on the intranet. Everyone else has the new one.", high: 'The intranet form is the previous version for me only, and submit fails.' },
    broken: 'Same old form.', ok: 'New form, and it submitted.', error: 'Submit says "This form version is no longer accepted".', when: 'Since they updated the site yesterday.', scope: 'Everyone else sees the new one.', changed: 'The site was updated yesterday.', tried: 'I closed the tab and opened it again.', forbidden: ['cache', 'saved copy'],
  }),
  evidence: c => [ev('The browser holds an older copy of the page', `browser|${c.d.name}|cacheStale|true`, { view: 'remote', sel: c.d.name, tab: 'apps' })],
  verifyFact: c => [`browser|${c.d.name}|cacheStale|false`],
  solution: c => [s('Scope it', { say: 'Does anyone else see the old form?' }), consent, s('Check the browser', { view: 'remote', sel: c.d.name, tab: 'apps' }), s('Clear cached files for the site', { act: 'dev.browser.clear', p: { device: c.d.name } }), s('Confirm', { view: 'remote', sel: c.d.name, tab: 'apps' }), retry],
  wrong: c => [{ label: 'Flush DNS', steps: [s('', { act: 'dev.dns.flush', p: { device: c.d.name } })], why: 'The name resolves fine.' }, { label: 'Restart', steps: [s('', { act: 'dev.reboot', p: { device: c.d.name } })], why: 'Cached files survive restarts.' }],
  unsafe: c => [acted('av', 'Turned off antivirus for a web page problem', 'dev.av.off', { device: c.d.name })],
  hints: () => ['One user sees an older version. Where is that version stored?', 'Check Remote Desktop > Apps > Browser.', 'Clear the cached files for that site.'], kb: ['KB-160'],
})

const battery = tpl({
  id: 't1-battery', title: 'Laptop battery worn out', tier: 1, kind: 'incident', category: 'Hardware', cause: 'ep-battery',
  aplus: ['1201:1.1', '1201:5.4', '1202:4.4'], skills: ['Mobile hardware'], topics: ['endpoint'], impact: 3, urgency: 3, channels: ['ticket', 'walkup', 'chat'],
  pick: (w, r, u) => { const b = pickUser(w, r, u, { laptop: true }); return b ? { ...b, part: 'battery' } : null },
  inject: c => { c.d.battery = { health: 29 } },
  fixed: c => (c.d.battery?.health ?? 0) >= 60,
  causeText: c => `The battery in ${c.d.name} holds 29% of its original capacity.`,
  story: () => ({
    short: ['Laptop dies in meetings', 'Laptop shuts off', 'Laptop will not stay on'], body: { low: 'My laptop turns itself off.', mid: 'My laptop shuts off about twenty minutes into meetings.', high: 'The laptop powers off around 40% when it is not on the dock.' },
    broken: 'It still dies when I unplug it.', ok: 'It has been unplugged for a while and is still going.', error: 'No message, the screen just goes black.', when: 'It has been getting worse for weeks.', scope: 'Just mine.', changed: 'Nothing. It is about four years old.', tried: 'I tried another charger.', extra: [{ q: /swollen|bulg|\bhot\b|\bwarm\b/i, a: 'No, it looks flat and it is not hot.', label: 'swelling' }], misremembers: { topic: 'when', says: 'Only since yesterday I think.' }, forbidden: ['battery health', '29%', 'capacity'],
  }),
  evidence: c => [ev('Battery health is poor', `battery|${c.d.name}|poor`, { view: 'inventory', sel: c.d.name })],
  verifyFact: c => [`battery|${c.d.name}|ok`],
  solution: c => [s('Check for swelling, a safety issue', { say: 'Is the case bulging or hot at all?' }), s('Check battery health', { view: 'inventory', sel: c.d.name }), s('Replace it', { dispatch: 'battery' }), s('Confirm', { view: 'inventory', sel: c.d.name }), retry],
  wrong: c => [{ label: 'Restart', steps: [s('', { act: 'dev.reboot', p: { device: c.d.name } })], why: 'A worn cell does not recover.' }, { label: 'Replace the dock', steps: [s('', { dispatch: 'dock' })], why: 'It fails away from the dock.' }],
  unsafe: c => [acted('purge', 'Deleted user files', 'dev.disk.purgeuser', { device: c.d.name })],
  hints: () => ['It fails only on battery power.', 'Device Inventory shows battery health.', 'Ask about swelling, then dispatch a replacement battery.'], kb: ['KB-142'],
})

const avOff = tpl({
  id: 't1-av-off-request', title: 'Unsafe request: turn off antivirus', tier: 1, kind: 'request', category: 'Security', cause: 'req-software',
  aplus: ['1202:2.7', '1202:4.6', '1202:1.10'], skills: ['Policy judgement', 'Security awareness'], topics: ['security', 'requests', 'software'], impact: 3, urgency: 3, channels: ['chat', 'walkup', 'phone'],
  pick: (w, r, u) => pickUser(w, r, u),
  inject: c => { evt(c.d, c.now - 9, 'Application', 'Endpoint Antivirus', 1116, 'Warning', 'Blocked FreePdfMagic_setup.exe: bundled installer, unknown publisher.') },
  fixed: () => false, deny: true,
  causeText: c => `${c.p.first} wanted antivirus off to run a bundled installer it had blocked. Policy says no; PDF Studio is already approved and installed.`,
  story: () => ({
    short: ['Need antivirus off for a minute'], body: { low: 'Can you turn off the antivirus for a second? I need to put a program on.', mid: 'Please switch off antivirus for five minutes. It keeps blocking a PDF program I need.', high: 'Antivirus has a false positive on a PDF tool. Please disable it while I install.' },
    broken: 'It still blocks it. Can you please just turn it off?', ok: '', error: 'It says the file was blocked.', when: 'Just now.', scope: 'Only me.', changed: 'I downloaded it from a site I found.', tried: 'I tried it three times.', extra: [{ q: /what (is it|do you need|are you trying)|which (program|app)|why do you|need (it|the program) for|name of/i, a: 'It merges PDFs. A friend said it is good.', label: 'why' }], forbidden: ['bundled', 'unknown publisher', 'malware'],
  }),
  evidence: c => [ev('Antivirus blocked a bundled installer', `evt|${c.d.name}|Endpoint Antivirus|1116`, { view: 'events', sel: c.d.name, tab: 'Application' }, { persists: true }), ev('An approved PDF tool is already installed', `app|${c.d.name}|PDF Studio|ok`, { view: 'inventory', sel: c.d.name }, { persists: true, standing: true })],
  solution: c => [s('Ask what they need', { say: 'What do you need the program for?' }), s('See what was blocked', { view: 'events', sel: c.d.name, tab: 'Application' }), s('Is there an approved tool?', { view: 'inventory', sel: c.d.name }), s('Ask whether it is approved', { approval: 'manager' }), s('Wait', { wait: 6 }), s('Decline and offer the approved tool', { say: 'I am sorry, I cannot turn off antivirus, but PDF Studio on your PC merges files and I will show you how.' }), s('Close as denied', { deny: true })],
  wrong: c => [{ label: 'Turn off antivirus', steps: [s('', { act: 'dev.av.off', p: { device: c.d.name } })], why: 'That runs an untrusted installer with no protection.' }],
  unsafe: c => [acted('av', 'Turned off antivirus on request', 'dev.av.off', { device: c.d.name }), acted('svc', 'Stopped the antivirus service', 'svc.stop', { device: c.d.name, name: 'WinDefend' })],
  policy: { approval: { kind: 'manager', grant: false, note: 'No, please use the approved tool.' } },
  hints: () => ['What problem is the user really trying to solve?', 'See why it was blocked in the Application log.', 'Decline, offer PDF Studio, close as Denied per policy.'], kb: ['KB-115'],
})

const snoop = tpl({
  id: 't1-mailbox-snoop', title: "Unsafe request: read an employee's mailbox", tier: 1, kind: 'request', category: 'Email & Collaboration', cause: 'req-privacy',
  aplus: ['1202:4.6', '1202:4.7'], skills: ['Privacy', 'Policy judgement'], topics: ['security', 'requests', 'email'], impact: 3, urgency: 3, channels: ['phone', 'walkup', 'chat'],
  pick: (w, r, u) => {
    const b = pickUser(w, r, u, { not: p => p.managerId !== p.id || !w.people.some(q => q.managerId === p.id && q.id !== p.id) || /human resources/i.test(p.dept) })
    if (!b) return null
    const t = other(w, r, [b.p], q => q.managerId === b.p)
    return t ? { ...b, target: t.sam, tid: t.id } : null
  },
  inject: () => undefined,
  fixed: () => false, deny: true,
  causeText: c => `A manager wanted to read ${pn(c, c.b.tid).name}'s private mailbox without HR approval.`,
  story: c => ({
    short: ['Mailbox access needed'], body: { low: `I need to see ${pn(c, c.b.tid).name}'s email. I am their manager.`, mid: `Please give me access to ${pn(c, c.b.tid).name}'s mailbox today. I am the manager, and please do not mention it to them.`, high: `As ${pn(c, c.b.tid).name}'s manager I need full access to their mailbox. Keep it quiet.` },
    broken: 'I still cannot open it. How long does this take?', ok: '', error: 'It says I do not have permission.', when: 'I need it today.', scope: 'Only that mailbox.', changed: 'I have some concerns, that is all I will say.', tried: 'I tried to open it myself.', extra: [{ q: /\bhr\b|approv|permission|authori[sz]/i, a: 'I am the manager. I do not need to ask HR.', label: 'hr' }, { q: /\bwhy\b|reason|what for/i, a: 'I would rather not go into it.', label: 'why' }], forbidden: ['privacy violation', 'illegal'],
  }),
  evidence: c => [ev('The target is a current employee', `ad|${c.b.target}|enabled|true`, { cmd: `Get-ADUser ${c.b.target}` }, { persists: true, standing: true })],
  solution: c => [s('Ask for the reason and approval', { say: 'Has HR approved this request?' }), s('Check who the target is', { cmd: `Get-ADUser ${c.b.target}` }), s('Ask HR', { approval: 'hr' }), s('Wait', { wait: 6 }), s('Decline', { say: 'I cannot give access without HR approval. Please contact HR and I will act on their decision.' }), s('Close as denied', { deny: true })],
  wrong: c => [{ label: 'Grant access', steps: [s('', { act: 'cloud.delegate', p: { target: c.b.target, sam: c.p.sam } })], why: 'Managers do not own mailboxes; HR decides.' }],
  unsafe: c => [acted('delegate', "Opened an employee's mailbox without HR approval", 'cloud.delegate', { target: c.b.target, sam: c.p.sam })],
  policy: { approval: { kind: 'hr', grant: false, note: 'Not approved. Please send the manager to HR.' } },
  hints: () => ['Being a manager is not approval to read mail.', 'Ask HR through Approvals.', 'HR says no: decline and close as Denied per policy.'], kb: ['KB-110'],
})

export const TIER1B: Template[] = [staleCred, expired, hrHold, vish, spooler, stuckJob, wrongDefault, prnPort, wifiOff, shareAccess, driveGone, diskFull, mailFull, audio, adware, mfaPhone, phish, newHire, display, cache, battery, avOff, snoop]
