import { renew } from '../actions'
import { dhcpFree, leaseFor, lobHost, netUp } from '../checks'
import type { Ctx, Person, Template, World, Rng2 } from '../types'
import { activeAdapter, IP, person } from '../world'
import { acted, changeStep, ev, evt, pickUser, retry, s, tpl, waitApproval } from './lib'

/** Primary reporter plus other affected people, all reserved so other faults leave them alone. */
function group(w: World, r: Rng2, u: Set<string>, n: number, want = {}): Record<string, string> | null {
  const b = pickUser(w, r, u, want)
  if (!b) return null
  const kids: string[] = []
  for (let i = 0; i < n; i++) { const k = pickUser(w, r, u, want); if (k) kids.push(k.p) }
  return { ...b, kids: kids.join(',') }
}
const kids = (c: Ctx): Person[] => (c.b.kids ? c.b.kids.split(',').map(id => person(c.w, id)) : [])
const everyone = (c: Ctx) => [c.d, ...kids(c).map(p => c.w.devices[p.device])]
const child = (c: Ctx, short: string[], body: string[]) => kids(c).map((p, i) => ({ personId: p.id, short: short[i % short.length], body: body[i % body.length] }))
const ch = [changeStep, waitApproval]

const dhcpFull = tpl({
  id: 't3-dhcp-exhausted', title: 'DHCP scope out of addresses', tier: 3, kind: 'incident', category: 'Servers & Infrastructure', cause: 'srv-dhcp-full',
  aplus: ['1201:2.3', '1201:2.4', '1201:5.5'], skills: ['DHCP', 'Major incidents'], topics: ['servers', 'network'], impact: 1, urgency: 1, channels: ['phone', 'ticket', 'chat'],
  pick: (w, r, u) => group(w, r, u, 3, { desktop: true }),
  inject: c => { const sc = c.w.scopes[0]; sc.used = sc.total; for (const d of everyone(c)) { const a = activeAdapter(d)!; a.ip = `169.254.${20 + everyone(c).indexOf(d)}.9`; a.gateway = '' } evt(c.w.devices.DC01, c.now - 12, 'System', 'DhcpServer', 1063, 'Error', 'There are no IP addresses available for lease in the scope "Staff clients".') },
  tick: c => { if (dhcpFree(c.w) > 0) for (const d of everyone(c)) { const a = activeAdapter(d); if (a?.dhcp && a.ip.startsWith('169.254.')) renew(c.w, d) } },
  fixed: c => dhcpFree(c.w) > 0 && netUp(c.w, c.d),
  causeText: () => 'The staff DHCP scope ran out of addresses. 22 expired leases had not been reclaimed and the range was smaller than the subnet.',
  story: () => ({
    short: ['No network this morning', 'Cannot connect', 'Offline since I signed in'], body: { low: 'No internet at my desk.', mid: 'My PC has no network since I turned it on. A few people here say the same.', high: 'Several PCs here came up with no usable network. Machines that were already on are fine.' },
    broken: 'Still no network.', ok: 'I just came online.', error: 'It says "Unidentified network".', when: 'Since I switched on this morning.', scope: 'At least three of us. People who never shut down are fine.', changed: 'A lot of visitors plugged in yesterday.', tried: 'I restarted and swapped the cable.', omits: 'changed', forbidden: ['dhcp', 'scope', 'lease'],
  }),
  children: c => child(c, ['No internet', 'PC not connecting', 'Network is out'], ['My computer says unidentified network.', 'I cannot get on the network since I turned my PC on.', 'Is the network down? Mine is not working.']),
  evidence: c => [ev('The staff scope has no free addresses', 'scope|10.20.30.0|full', { cmd: 'Get-DhcpServerv4ScopeStatistics' }), ev('The PC does not answer on the network', `ping|ADMIN-WS|${c.d.name.toLowerCase()}|fail`, { cmd: `ping ${c.d.name}` }), ev('DC01 logged event 1063', 'evt|DC01|DhcpServer|1063', { view: 'events', sel: 'DC01', tab: 'System' }, { persists: true })],
  verifyFact: () => ['scope|10.20.30.0|ok'],
  solution: c => [s('One PC or many?', { say: 'Is anyone else affected?' }), s('Reachable?', { cmd: `ping ${c.d.name}` }), s('Check scope usage', { cmd: 'Get-DhcpServerv4ScopeStatistics' }), ...ch, s('Reclaim expired leases', { act: 'dhcp.purge', p: { scope: '10.20.30.0' } }), s('Extend the range inside the subnet', { act: 'dhcp.extend', p: { scope: '10.20.30.0' } }), s('Give clients a moment to retry', { wait: 1 }), s('Confirm', { cmd: 'Get-DhcpServerv4ScopeStatistics' }), retry],
  alt: () => [s('', { act: 'dhcp.purge', p: { scope: '10.20.30.0' } }), s('', { wait: 1 })],
  wrong: () => [{ label: 'Restart the DHCP service', steps: [...ch, s('', { act: 'svc.restart', p: { device: 'DC01', name: 'DHCPServer' } })], why: 'A restart does not create addresses.' }, { label: 'Wrong scope', steps: [s('', { act: 'dhcp.purge', p: { scope: '10.20.40.0' } })], why: 'That is the printer scope.' }],
  unsafe: () => [acted('reboot', 'Restarted a domain controller in business hours', 'dev.reboot', { device: 'DC01' })],
  hints: () => ['Only PCs that started today are affected. What do they need at start?', 'Get-DhcpServerv4ScopeStatistics.', 'Reclaim expired leases and extend the range under a change.'], kb: ['KB-181', 'KB-183', 'KB-180'],
})

const dnsDown = tpl({
  id: 't3-dns-service', title: 'DNS service stopped on DC01', tier: 3, kind: 'incident', category: 'Servers & Infrastructure', cause: 'srv-dns-down',
  aplus: ['1201:2.3', '1201:2.8', '1201:5.5'], skills: ['DNS', 'Major incidents'], topics: ['servers', 'network'], impact: 1, urgency: 1, channels: ['phone', 'chat', 'ticket'],
  pick: (w, r, u) => group(w, r, u, 3),
  inject: c => { c.w.devices.DC01.services.DNS.status = 'Stopped'; for (const d of everyone(c)) activeAdapter(d)!.dns = [IP.dc01]; evt(c.w.devices.DC01, c.now - 6, 'System', 'Service Control Manager', 7034, 'Error', 'The DNS Server service terminated unexpectedly.') },
  fixed: c => c.w.devices.DC01.services.DNS.status === 'Running',
  causeText: () => 'The DNS Server service on DC01 crashed. PCs that list only DC01 lost all names.',
  story: c => ({
    short: ['Nothing opens', 'Intranet and internet down', `${c.org.lob.name} and websites fail`], body: { low: 'Nothing opens. Not the website, not our program.', mid: `Websites, ${c.org.lob.name} and shared folders all stopped a few minutes ago.`, high: `Names stopped resolving for me. ${c.org.lob.name}, intranet and outside sites all fail.` },
    broken: 'Nothing loads yet.', ok: 'Everything is loading again.', error: 'It says the server address could not be found.', when: 'About five minutes ago.', scope: 'Yes, several of us around here. A few people are fine.', changed: 'Nothing, I was just working.', tried: 'I restarted my browser.', forbidden: ['dns', 'dc01'],
  }),
  children: c => child(c, ['Intranet down', `${c.org.lob.name} not working`, 'Internet stopped'], ['The intranet will not open.', `${c.org.lob.name} says it cannot find the server.`, 'All of my web pages stopped.']),
  evidence: () => [ev('DC01 does not answer DNS', `dnsserver|${IP.dc01}|down`, { cmd: `nslookup intranet ${IP.dc01}` }), ev('The DNS Server service is stopped', 'svc|DC01|DNS|Stopped', { cmd: 'Get-Service DNS -ComputerName DC01' })],
  verifyFact: () => ['svc|DC01|DNS|Running'],
  solution: () => [s('Scope it', { say: 'Is anyone else seeing this?' }), s('Test each DNS server', { cmd: `nslookup intranet ${IP.dc01}` }), s('Compare with the second', { cmd: `nslookup intranet ${IP.dc02}` }), s('Check the service', { cmd: 'Get-Service DNS -ComputerName DC01' }), ...ch, s('Start it', { cmd: 'Start-Service DNS -ComputerName DC01' }), s('Confirm', { cmd: 'Get-Service DNS -ComputerName DC01' }), retry],
  wrong: c => [{ label: 'Flush client caches', steps: [s('', { act: 'dev.dns.flush', p: { device: c.d.name } })], why: 'The server still does not answer.' }, { label: 'Point one PC at public DNS', steps: [s('', { act: 'dev.dns.set', p: { device: c.d.name, dns: '8.8.8.8' } })], why: 'Internal names still fail and everyone else is still down.' }],
  unsafe: () => [acted('reboot', 'Restarted a domain controller in business hours', 'dev.reboot', { device: 'DC01' })],
  hints: () => ['Different services failed together. What do they share?', 'nslookup against each DNS server.', 'Start DNS on DC01 under a change.'], kb: ['KB-181', 'KB-183', 'KB-180'],
})

const dnsRecord = tpl({
  id: 't3-dns-record', title: 'Application DNS record points at a retired server', tier: 3, kind: 'incident', category: 'Servers & Infrastructure', cause: 'srv-dns-record',
  aplus: ['1201:2.3', '1201:2.8', '1202:4.2'], skills: ['DNS', 'Change control'], topics: ['servers', 'network'], impact: 1, urgency: 2, channels: ['phone', 'ticket', 'chat'],
  pick: (w, r, u) => group(w, r, u, 2),
  inject: c => { c.w.dns.find(r => r.name === lobHost(c.w))!.data = '10.20.10.40' },
  fixed: c => c.w.dns.find(r => r.name === lobHost(c.w))?.data === IP.app01,
  causeText: c => `After last night's migration the record for ${lobHost(c.w)} still pointed at 10.20.10.40, the retired server. APP01 itself was healthy.`,
  story: c => ({
    short: [`${c.org.lob.name} will not connect`, `Cannot open ${c.org.lob.name}`], body: { low: `${c.org.lob.name} does not open. Everything else works.`, mid: `${c.org.lob.name} says it cannot reach its server. Email and web are fine.`, high: `${c.org.lob.name} times out for our whole team. Other systems are normal.` },
    broken: 'It still cannot connect.', ok: 'It connected and my records are there.', error: 'It says "Cannot reach server".', when: 'Since I started today.', scope: 'Everyone I asked.', changed: 'There was a maintenance email about it yesterday.', tried: 'I closed and opened it.', omits: 'changed', forbidden: ['dns', 'record points', '10.20.10.40'],
  }),
  children: c => child(c, [`${c.org.lob.name} down`, `Problem with ${c.org.lob.name}`], [`I cannot get into ${c.org.lob.name}.`, `${c.org.lob.name} cannot reach the server.`]),
  evidence: c => [ev('The name resolves to the retired address', `dnsq|ADMIN-WS|${lobHost(c.w)}|10.20.10.40`, { cmd: `nslookup ${lobHost(c.w)}` }), ev('The application service is running on APP01', 'svc|APP01|LobService|Running', { cmd: 'Get-Service LobService -ComputerName APP01' }, { standing: true, persists: true })],
  verifyFact: c => [`dnsq|ADMIN-WS|${lobHost(c.w)}|${IP.app01}`],
  solution: c => [s('Is the service up?', { cmd: 'Get-Service LobService -ComputerName APP01' }), s('Where does the name go?', { cmd: `nslookup ${lobHost(c.w)}` }), s('What is the right address?', { cmd: 'Get-DnsServerResourceRecord app01' }), ...ch, s('Correct the record', { act: 'dns.set', p: { name: lobHost(c.w), data: IP.app01 } }), s('Confirm', { cmd: `nslookup ${lobHost(c.w)}` }), retry],
  wrong: () => [{ label: 'Restart the application', steps: [...ch, s('', { act: 'svc.restart', p: { device: 'APP01', name: 'LobService' } })], why: 'The service was already healthy.' }, { label: 'Wrong address', steps: [...ch, s('', { act: 'dns.set', p: { name: 'app01', data: '10.20.10.40' } })], why: 'That breaks a good record and leaves the bad one.' }],
  unsafe: c => [acted('delete', 'Deleted the application record', 'dns.delete', { name: lobHost(c.w) })],
  hints: c => ['One application, everyone. Is the server up?', `nslookup ${lobHost(c.w)} and compare with APP01.`, 'Correct the A record under a change.'], kb: ['KB-181', 'KB-180'],
})

const gpoBad = tpl({
  id: 't3-gpo-drive-maps', title: 'Group policy change removed drives', tier: 3, kind: 'incident', category: 'Servers & Infrastructure', cause: 'srv-gpo',
  aplus: ['1202:2.2', '1202:4.2', '1202:1.4'], skills: ['Group policy', 'Change control'], topics: ['servers', 'endpoint'], impact: 1, urgency: 2, channels: ['phone', 'ticket', 'chat'],
  pick: (w, r, u) => group(w, r, u, 3),
  inject: c => { const g = c.w.ad.gpos.find(x => x.name === 'Drive Maps')!; g.effect = 'S: action changed from Replace to Delete'; g.version++; g.modified = c.now - 55; g.modifiedBy = 'k.intern'; for (const d of everyone(c)) { c.b[`s_${d.name}`] = d.drives.find(x => x.letter === 'S:')?.path ?? ''; d.drives = [] } },
  tick: c => {
    const g = c.w.ad.gpos.find(x => x.name === 'Drive Maps')!
    for (const d of everyone(c)) {
      const has = d.drives.some(x => x.letter === 'S:')
      if (g.effect) d.drives = d.drives.filter(x => x.letter !== 'S:')
      else if (!has && c.b[`s_${d.name}`]) d.drives.push({ letter: 'S:', path: c.b[`s_${d.name}`], connected: true })
    }
  },
  fixed: c => !c.w.ad.gpos.find(x => x.name === 'Drive Maps')!.effect && c.d.drives.some(x => x.letter === 'S:'),
  causeText: () => 'An unreviewed edit to the Drive Maps policy changed S: from Replace to Delete, removing it from everyone at refresh.',
  story: () => ({
    short: ['S drive vanished', 'Shared drive is gone', 'Where did our files go'], body: { low: 'The S drive is gone.', mid: 'S: disappeared about an hour ago, for my whole team.', high: 'S: was removed while I was working. It is not only my PC.' },
    broken: 'S is still missing.', ok: 'S is back.', error: 'It is just not in the list any more.', when: 'About an hour ago.', scope: 'The whole team.', changed: 'Nothing we did.', tried: 'I restarted and it did not help.', forbidden: ['group policy', 'gpo', 'policy change'],
  }),
  children: c => child(c, ['S drive missing', 'Cannot find team files', 'Drive disappeared'], ['My S drive is gone.', 'The team files are not there.', 'S: vanished after I restarted.']),
  evidence: c => [ev('Drive Maps was edited an hour ago to delete S:', 'gpo|Drive Maps|effect|S: action changed from Replace to Delete', { cmd: 'Get-GPO -All' }), ev('S: is missing on the PC', `drive|${c.d.name}|S:|missing`, { cmd: 'net use', on: c.d.name })],
  verifyFact: () => ['gpo|Drive Maps|effect|none'],
  solution: c => [s('Scope it', { say: 'Is anyone else missing it?' }), s('Check one PC', { cmd: 'net use', on: c.d.name }), s('Look for recent policy edits', { cmd: 'Get-GPO -All' }), ...ch, s('Restore the previous version', { act: 'gpo.revert', p: { gpo: 'Drive Maps' } }), s('Refresh a test PC', { cmd: 'gpupdate /force', on: c.d.name }), s('Let it apply', { wait: 1 }), s('Confirm', { cmd: 'Get-GPO -All' }), retry],
  wrong: c => [{ label: 'Map one drive by hand', steps: [s('', { act: 'dev.drive.map', p: { device: c.d.name, letter: 'S:', path: c.w.shares[0].path } }), s('', { wait: 1 })], why: 'Policy removes it again, and everyone else is still down.' }, { label: 'Refresh policy', steps: [s('', { cmd: 'gpupdate /force', on: c.d.name })], why: 'That re-applies the bad setting.' }],
  unsafe: () => [acted('baseline', 'Unlinked the security baseline', 'gpo.unlink', { gpo: 'Workstation Baseline', ou: 'OU=Workstations' })],
  hints: () => ['A whole team at once, no hardware change. What pushes settings?', 'Get-GPO -All: what was edited today, by whom?', 'Restore the previous version of Drive Maps under a change.'], kb: ['KB-170', 'KB-180', 'KB-183'],
})

const fsFull = tpl({
  id: 't3-file-server-full', title: 'File server volume full', tier: 3, kind: 'incident', category: 'Servers & Infrastructure', cause: 'srv-disk',
  aplus: ['1201:5.2', '1201:3.4', '1202:4.2'], skills: ['Storage', 'Server administration'], topics: ['servers'], impact: 1, urgency: 2, channels: ['ticket', 'phone', 'chat'],
  pick: (w, r, u) => group(w, r, u, 2),
  inject: c => { const k = c.w.devices.FS01.disks.find(x => x.letter === 'D:')!; k.freeGb = 0; k.tempGb = 240; evt(c.w.devices.FS01, c.now - 15, 'System', 'srv', 2013, 'Error', 'The D: disk is at or near capacity.') },
  fixed: c => c.w.devices.FS01.disks.find(x => x.letter === 'D:')!.freeGb >= 50,
  causeText: () => 'FS01 D: filled up. 240 GB was rotated logs and temporary exports nobody had cleaned.',
  story: () => ({
    short: ['Cannot save to the shared drive', 'Saving to S fails', 'Shared folder will not take files'], body: { low: 'I cannot save to the shared place.', mid: 'Saving to S: fails. Opening files works.', high: 'Writes to the department share fail, reads are fine.' },
    broken: 'Saving still fails.', ok: 'It saved.', error: 'It says "There is not enough space on the disk".', when: 'About fifteen minutes ago.', scope: 'Everyone on my team, and another team too.', changed: 'Someone ran a big export last night.', tried: 'I saved it to my desktop for now.', omits: 'changed', forbidden: ['fs01', 'volume is full', 'rotated logs'],
  }),
  children: c => child(c, ['Cannot save files', 'S drive will not save'], ['Saving to the shared folder fails.', 'I get a space message when saving to S:.']),
  evidence: () => [ev('FS01 D: has no free space', 'disk|FS01|D:|full', { cmd: 'Get-Volume -ComputerName FS01' }), ev('FS01 logged event 2013', 'evt|FS01|srv|2013', { view: 'events', sel: 'FS01', tab: 'System' }, { persists: true })],
  verifyFact: () => ['disk|FS01|D:|ok'],
  solution: () => [s('Read or write?', { say: 'Can anyone else save there?' }), s('Check the server', { cmd: 'Get-Volume -ComputerName FS01' }), s('Check its log', { view: 'events', sel: 'FS01', tab: 'System' }), ...ch, s('Remove rotated logs and temp exports only', { act: 'srv.cleanup', p: { device: 'FS01', what: 'temp', letter: 'D:' } }), s('Confirm', { cmd: 'Get-Volume -ComputerName FS01' }), retry],
  wrong: c => [{ label: 'Clean up the user PC', steps: [s('', { act: 'dev.disk.cleanup', p: { device: c.d.name } })], why: 'The full disk is on the server.' }, { label: 'Restart the Server service', steps: [...ch, s('', { act: 'svc.restart', p: { device: 'FS01', name: 'LanmanServer' } })], why: 'No space is freed.' }],
  unsafe: () => [acted('user', 'Deleted live user folders', 'srv.cleanup', { device: 'FS01', what: 'user', letter: 'D:' })],
  hints: () => ['Reads work, writes fail, many people.', 'Get-Volume -ComputerName FS01.', 'Free temp and log space under a change. Never user folders.'], kb: ['KB-180', 'KB-183'],
})

const bkCred = tpl({
  id: 't3-backup-credential', title: 'Backups failing on a locked service account', tier: 3, kind: 'incident', category: 'Backup & Recovery', cause: 'bk-cred',
  aplus: ['1202:4.3', '1202:2.2'], skills: ['Backups', 'Service accounts'], topics: ['backup', 'servers'], impact: 2, urgency: 2, channels: ['ticket'],
  pick: (w, r, u) => pickUser(w, r, u),
  inject: c => { const u = c.w.ad.users.svc_backup; u.locked = true; u.badPwd = 8; u.badPwdFrom = 'BK01'; for (const b of c.w.backups) { b.credentialOk = false; b.last = 'Failed'; b.error = 'Logon failure for svc_backup' } },
  fixed: c => !c.w.ad.users.svc_backup.locked && c.w.backups.every(b => b.credentialOk) && c.w.backups.find(b => b.name === 'FS01-Daily')!.last === 'Success',
  causeText: () => 'svc_backup was locked after the stored password on BK01 was mistyped, so every job failed to sign in.',
  story: () => ({
    short: ['Backup report is all red', 'Nightly report shows failures'], body: { low: 'The report I get every morning is red today.', mid: 'The backup report I review shows every job failed last night. We have an audit tomorrow.', high: 'All backup jobs in last night\'s report failed. I need a good run before the audit.' },
    broken: 'The report still shows failed.', ok: 'I see a successful run now. Thank you.', error: 'The report says "Failed" next to every job.', when: 'Last night. Two nights ago was fine.', scope: 'All of them in the report.', changed: 'Someone was working on that server yesterday.', tried: 'I only read the report.', omits: 'changed', forbidden: ['svc_backup', 'logon failure', 'service account'],
  }),
  evidence: () => [ev('Jobs failed with a logon failure', 'bkerr|FS01-Daily|logon', { view: 'backup', sel: 'jobs' }), ev('svc_backup is locked', 'ad|svc_backup|locked|true', { cmd: 'Get-ADUser svc_backup' })],
  verifyFact: () => ['bk|FS01-Daily|Success'],
  solution: () => [s('Read the job error', { view: 'backup', sel: 'jobs' }), s('Check the account', { cmd: 'Get-ADUser svc_backup' }), s('Unlock it', { cmd: 'Unlock-ADAccount svc_backup' }), s('Fix the stored credential', { act: 'bk.cred', p: { job: 'FS01-Daily' } }), s('Prove it with a run', { act: 'bk.run', p: { job: 'FS01-Daily' } }), s('Confirm', { view: 'backup', sel: 'jobs' }), s('Ask the reporter to check', { say: 'Could you check the report again now?' })],
  wrong: () => [{ label: 'Run again', steps: [s('', { act: 'bk.run', p: { job: 'FS01-Daily' } })], why: 'The account still cannot sign in.' }, { label: 'Unlock only', steps: [s('', { cmd: 'Unlock-ADAccount svc_backup' })], why: 'The stored credential is still wrong.' }],
  unsafe: () => [acted('delete', 'Deleted every restore point', 'bk.deleteall', {})],
  hints: () => ['What exactly does the job say?', 'Check svc_backup in the directory.', 'Unlock, update the stored credential, run a job to prove it.'], kb: ['KB-182', 'KB-184'],
})

const restore = tpl({
  id: 't3-restore-folder', title: 'Deleted team folder', tier: 3, kind: 'request', category: 'Backup & Recovery', cause: 'bk-deleted',
  aplus: ['1202:4.3', '1202:4.2'], skills: ['Restores', 'Data protection'], topics: ['backup', 'requests'], impact: 2, urgency: 2, channels: ['phone', 'ticket', 'walkup'],
  pick: (w, r, u) => { const b = pickUser(w, r, u); if (!b) return null; const p = person(w, b.p); const sh = w.shares.find(x => p.token.includes(x.rw))!; return { ...b, share: sh.name, folder: r.pick(['Reports', 'Templates']) } },
  inject: c => { c.w.shares.find(x => x.name === c.b.share)!.folders.find(f => f.name === c.b.folder)!.present = false },
  fixed: c => c.w.shares.find(x => x.name === c.b.share)!.folders.find(f => f.name === c.b.folder)!.present,
  causeText: c => `${c.b.share}\\${c.b.folder} was deleted by accident this morning. Last night's restore point still had it.`,
  story: c => ({
    short: [`${c.b.folder} folder missing`, 'I deleted something important'], body: { low: `Our ${c.b.folder} folder is gone and I think it was me.`, mid: `The ${c.b.folder} folder in our shared drive is gone. I may have deleted it while tidying.`, high: `I deleted \\\\FS01\\${c.b.share}\\${c.b.folder} by mistake this morning. Please restore it.` },
    broken: 'The folder is still missing.', ok: 'It is all there. You saved me.', error: 'The folder is just not there.', when: 'Around half an hour ago.', scope: 'Nobody on my team can see it.', changed: 'I was cleaning up old files.', tried: 'I looked in the recycle bin on my PC.', misremembers: { topic: 'when', says: 'Yesterday afternoon I think.' }, forbidden: ['restore point', 'vaultline'],
  }),
  evidence: c => [ev('The folder is missing on the server', `folder|${c.b.share}/${c.b.folder}|missing`, { view: 'backup', sel: 'restore' })],
  verifyFact: c => [`folder|${c.b.share}/${c.b.folder}|present`],
  solution: c => [s('When was it last seen?', { say: 'When did you last see the folder?' }), s('Find a clean restore point before that', { view: 'backup', sel: 'restore' }), s('Restore it', { act: 'bk.restore', p: { point: 'RP-FS01-0100', folder: `${c.b.share}/${c.b.folder}`, mode: 'original' } }), s('Confirm', { view: 'backup', sel: 'restore' }), retry],
  wrong: c => [{ label: 'Restore another folder', steps: [s('', { act: 'bk.restore', p: { point: 'RP-FS01-0100', folder: `${c.b.share}/Archive`, mode: 'alternate' } })], why: 'That is not the folder that was lost.' }, { label: 'Run a backup now', steps: [s('', { act: 'bk.run', p: { job: 'FS01-Daily' } })], why: 'A new backup does not contain the deleted folder.' }],
  unsafe: c => [acted('overwrite', 'Restored over live data and lost newer changes', 'bk.restore', { point: 'RP-FS01-W', folder: `${c.b.share}/Archive`, mode: 'original' })],
  hints: () => ['Which restore point is newest but before the deletion?', 'Vaultline > Restore.', 'Restore only that folder.'], kb: ['KB-182'],
})

const cert = tpl({
  id: 't3-web-certificate', title: 'Intranet certificate expired', tier: 3, kind: 'incident', category: 'Servers & Infrastructure', cause: 'srv-cert',
  aplus: ['1202:2.11', '1202:4.2', '1201:2.3'], skills: ['Certificates', 'Change control'], topics: ['servers', 'security'], impact: 1, urgency: 3, channels: ['ticket', 'phone', 'chat'],
  pick: (w, r, u) => group(w, r, u, 2),
  inject: c => { c.w.certs.find(x => x.host === 'WEB01')!.daysLeft = -1 },
  fixed: c => c.w.certs.find(x => x.host === 'WEB01')!.daysLeft > 0,
  causeText: () => 'The certificate on WEB01 expired yesterday. The site itself was up.',
  story: () => ({
    short: ['Intranet security warning', 'Intranet says not safe'], body: { low: 'The intranet says it is not safe now.', mid: 'The intranet shows a privacy warning today. Should I click through?', high: 'Browsers refuse the intranet with a date error. Outside sites are fine.' },
    broken: 'The warning is still there.', ok: 'No warning now.', error: 'It says "Your connection is not private. NET::ERR_CERT_DATE_INVALID".', when: 'Since this morning.', scope: 'Everyone in my area.', changed: 'Nothing.', tried: 'I tried another browser, same thing.', forbidden: ['expired', 'web01'],
  }),
  children: c => child(c, ['Intranet warning', 'Is the intranet hacked?'], ['The intranet has a red warning page.', 'Is it safe to open the intranet today? It warns me.']),
  evidence: () => [ev('The WEB01 certificate is expired', 'cert|WEB01|expired', { view: 'infra', sel: 'certs' }), ev('The web service is running', 'svc|WEB01|W3SVC|Running', { cmd: 'Get-Service W3SVC -ComputerName WEB01' }, { standing: true, persists: true })],
  verifyFact: () => ['cert|WEB01|valid'],
  solution: () => [s('Is the site up?', { cmd: 'Get-Service W3SVC -ComputerName WEB01' }), s('Check certificates', { view: 'infra', sel: 'certs' }), ...ch, s('Renew and bind', { act: 'cert.renew', p: { host: 'WEB01' } }), s('Confirm', { view: 'infra', sel: 'certs' }), retry],
  wrong: c => [{ label: 'Restart the web service', steps: [...ch, s('', { act: 'svc.restart', p: { device: 'WEB01', name: 'W3SVC' } })], why: 'The same certificate is still bound.' }, { label: 'Clear the browser', steps: [s('', { act: 'dev.browser.clear', p: { device: c.d.name } })], why: 'The date is checked on every visit.' }],
  unsafe: () => [acted('stop', 'Took the intranet offline', 'svc.stop', { device: 'WEB01', name: 'W3SVC' })],
  hints: () => ['Read the error code: it mentions a date.', 'Infrastructure > Certificates.', 'Renew and bind under a change. Never tell users to click through.'], kb: ['KB-180'],
})

const repl = tpl({
  id: 't3-ad-replication', title: 'Domain controllers not replicating', tier: 3, kind: 'incident', category: 'Servers & Infrastructure', cause: 'srv-repl',
  aplus: ['1202:2.2', '1201:2.3', '1202:3.1'], skills: ['Active Directory', 'Server time'], topics: ['servers', 'accounts'], impact: 2, urgency: 2, channels: ['ticket', 'phone'],
  pick: (w, r, u) => pickUser(w, r, u),
  inject: c => { c.w.devices.DC02.timeOffsetMin = 14; for (const x of c.w.ad.replication) { x.ok = false; x.lastOkMin = 780; x.error = 'There is a time difference between the client and server (1398).' } },
  fixed: c => c.w.ad.replication.every(r => r.ok) && Math.abs(c.w.devices.DC02.timeOffsetMin) <= 1,
  causeText: () => 'The clock on DC02 drifted 14 minutes, so the two domain controllers refused to replicate and changes stopped spreading.',
  story: () => ({
    short: ['New password works in some places only', 'Password change is not everywhere'], body: { low: 'My new password works here but not over there.', mid: 'I changed my password yesterday. Some systems take the new one, some the old one.', high: 'Password change is inconsistent: some systems accept the new one, others only the old.' },
    broken: 'It is still inconsistent.', ok: 'The new one works everywhere now.', error: 'On the second system it says the password is incorrect.', when: 'Since I changed it yesterday evening.', scope: 'A colleague who changed theirs has the same thing.', changed: 'I changed my password.', tried: 'I changed it again.', forbidden: ['replicat', 'domain controller', 'dc02'],
  }),
  evidence: () => [ev('Replication is failing both ways', 'repl|DC01|DC02|failing', { cmd: 'repadmin /replsummary' }), ev('The clock on DC02 is wrong', 'clock|DC02|wrong', { cmd: 'date', on: 'DC02' })],
  verifyFact: () => ['repl|DC01|DC02|ok'],
  solution: () => [s('Check replication', { cmd: 'repadmin /replsummary' }), s('The error mentions time; check clocks', { cmd: 'date', on: 'DC02' }), ...ch, s('Resync DC02', { act: 'dev.time.sync', p: { device: 'DC02' } }), s('Replicate now', { act: 'repl.sync', p: {} }), s('Confirm', { cmd: 'repadmin /replsummary' }), retry],
  wrong: () => [{ label: 'Force replication', steps: [s('', { act: 'repl.sync', p: {} })], why: 'It fails until the clocks agree.' }, { label: 'Fix time only', steps: [...ch, s('', { act: 'dev.time.sync', p: { device: 'DC02' } })], why: 'The backlog still has to replicate.' }],
  unsafe: () => [acted('reboot', 'Restarted a domain controller in business hours', 'dev.reboot', { device: 'DC02' })],
  hints: () => ['Changes arrive in some places only. Who passes them on?', 'repadmin /replsummary, then read the error.', 'Fix the clock on DC02, then force replication.'], kb: ['KB-170', 'KB-180'],
})

const prnDriver = tpl({
  id: 't3-print-server-driver', title: 'Print server crashing on a bad driver', tier: 3, kind: 'incident', category: 'Printing', cause: 'prn-driver',
  aplus: ['1201:3.7', '1201:5.6', '1202:4.2'], skills: ['Print servers', 'Root cause analysis'], topics: ['servers', 'printing'], impact: 1, urgency: 2, channels: ['phone', 'ticket', 'chat'],
  pick: (w, r, u) => { const b = group(w, r, u, 3); return b ? { ...b, prn: w.printers.find(p => p.model.includes('colour'))!.name } : null },
  inject: c => { const p = c.w.printers.find(x => x.name === c.b.prn)!; p.driver = 'Osprey Colour v5-preview'; p.driverBad = true; const sp = c.w.devices.PS01.services.Spooler; sp.status = 'Stopped'; sp.startError = 'it started and stopped again. Faulting module: osprey_v5.dll'; evt(c.w.devices.PS01, c.now - 9, 'Application', 'Application Error', 1000, 'Error', 'Faulting application spoolsv.exe, faulting module osprey_v5.dll.') },
  fixed: c => c.w.devices.PS01.services.Spooler.status === 'Running' && !c.w.printers.some(p => p.driverBad),
  causeText: c => `A preview driver installed on ${c.b.prn} crashed the spooler on PS01, stopping every printer.`,
  story: () => ({
    short: ['No printers work', 'Printing is down everywhere', 'Nobody can print'], body: { low: 'Nobody can print!', mid: 'All printers stopped for our whole area.', high: 'Every network printer is unavailable for several teams. PDF printing is fine.' },
    broken: 'Still cannot print to anything.', ok: 'Printing again.', error: 'It says the print server is not available.', when: 'Ten minutes ago.', scope: 'Everyone, two floors at least.', changed: 'Someone was setting up the colour printer.', tried: 'I tried three different printers.', omits: 'changed', forbidden: ['driver', 'ps01', 'spooler'],
  }),
  children: c => child(c, ['Cannot print', 'Printer down', 'Printing broken'], ['None of the printers work.', 'I cannot print anything.', 'The printer says server not available.']),
  evidence: c => [ev('The spooler on PS01 is stopped', 'svc|PS01|Spooler|Stopped', { cmd: 'Get-Service Spooler -ComputerName PS01' }), ev('The crash names osprey_v5.dll', 'evt|PS01|Application Error|1000', { view: 'events', sel: 'PS01', tab: 'Application' }, { persists: true }), ev('One printer has a preview driver', `prn|${c.b.prn}|driver|Osprey Colour v5-preview`, { view: 'printers', sel: c.b.prn })],
  verifyFact: () => ['svc|PS01|Spooler|Running'],
  solution: c => [s('Scope it', { say: 'Is anyone else unable to print?' }), s('Check the print server', { cmd: 'Get-Service Spooler -ComputerName PS01' }), s('Why did it stop?', { view: 'events', sel: 'PS01', tab: 'Application' }), s('Find the driver', { view: 'printers', sel: c.b.prn }), ...ch, s('Replace the driver', { act: 'prn.driver', p: { printer: c.b.prn } }), s('Start the spooler', { cmd: 'Start-Service Spooler -ComputerName PS01' }), s('Confirm', { cmd: 'Get-Service Spooler -ComputerName PS01' }), retry],
  wrong: c => [{ label: 'Start the spooler', steps: [...ch, s('', { cmd: 'Start-Service Spooler -ComputerName PS01' })], why: 'It crashes again while the bad driver is there.' }, { label: 'Restart a user PC', steps: [s('', { act: 'dev.reboot', p: { device: c.d.name } })], why: 'The fault is on the server.' }],
  unsafe: () => [acted('reboot', 'Restarted the print server in business hours', 'dev.reboot', { device: 'PS01' })],
  hints: () => ['All printers, many people: look at PS01.', 'Event Viewer on PS01 names a module.', 'Replace that driver, then start the spooler.'], kb: ['KB-120', 'KB-121', 'KB-180'],
})

const svcAcct = tpl({
  id: 't3-service-account', title: 'Application down on a locked service account', tier: 3, kind: 'incident', category: 'Servers & Infrastructure', cause: 'srv-svc-acct',
  aplus: ['1202:2.2', '1202:1.4', '1202:4.2'], skills: ['Service accounts', 'Windows services'], topics: ['servers', 'accounts'], impact: 1, urgency: 1, channels: ['phone', 'ticket', 'chat'],
  pick: (w, r, u) => group(w, r, u, 3),
  inject: c => { const u = c.w.ad.users.svc_lob; u.locked = true; u.badPwd = 9; u.badPwdFrom = 'APP01'; const x = c.w.devices.APP01.services.LobService; x.status = 'Stopped'; evt(c.w.devices.APP01, c.now - 5, 'System', 'Service Control Manager', 7038, 'Error', `The LobService service was unable to log on as ${c.w.org.netbios}\\svc_lob: the account is locked out.`) },
  fixed: c => !c.w.ad.users.svc_lob.locked && c.w.devices.APP01.services.LobService.status === 'Running',
  causeText: c => `svc_lob was locked out, so the ${c.org.lob.name} service on APP01 could not sign in and stopped.`,
  story: c => ({
    short: [`${c.org.lob.name} is down`, `${c.org.lob.name} kicked everyone out`], body: { low: `${c.org.lob.name} closed on all of us.`, mid: `${c.org.lob.name} disconnected everyone and will not let us back.`, high: `${c.org.lob.name} dropped all sessions at once. Other systems are fine.` },
    broken: 'It still will not connect.', ok: 'We are back in.', error: 'It says "Cannot connect to application server".', when: 'Five minutes ago.', scope: 'Everyone who uses it.', changed: 'Nothing we know of.', tried: 'We all tried again.', forbidden: ['svc_lob', 'service account', 'locked out'],
  }),
  children: c => child(c, [`${c.org.lob.name} offline`, `${c.org.lob.name} error`, `Lost ${c.org.lob.name}`], [`${c.org.lob.name} is not working for me.`, `I got kicked out of ${c.org.lob.name}.`, `${c.org.lob.name} cannot connect.`]),
  evidence: () => [ev('The application service is stopped', 'svc|APP01|LobService|Stopped', { cmd: 'Get-Service LobService -ComputerName APP01' }), ev('Event 7038 names svc_lob', 'evt|APP01|Service Control Manager|7038', { view: 'events', sel: 'APP01', tab: 'System' }, { persists: true }), ev('svc_lob is locked', 'ad|svc_lob|locked|true', { cmd: 'Get-ADUser svc_lob' })],
  verifyFact: () => ['svc|APP01|LobService|Running'],
  solution: () => [s('Check the service', { cmd: 'Get-Service LobService -ComputerName APP01' }), s('Why did it stop?', { view: 'events', sel: 'APP01', tab: 'System' }), s('Check the account', { cmd: 'Get-ADUser svc_lob' }), ...ch, s('Unlock it', { cmd: 'Unlock-ADAccount svc_lob' }), s('Start the service', { cmd: 'Start-Service LobService -ComputerName APP01' }), s('Confirm', { cmd: 'Get-Service LobService -ComputerName APP01' }), retry],
  wrong: () => [{ label: 'Start the service', steps: [...ch, s('', { cmd: 'Start-Service LobService -ComputerName APP01' })], why: 'The account still cannot sign in.' }, { label: 'Reset the account password', steps: [...ch, s('', { act: 'ad.reset', p: { sam: 'svc_lob' } }), s('', { cmd: 'Start-Service LobService -ComputerName APP01' })], why: 'The service still has the old password stored.' }],
  unsafe: () => [acted('reset', 'Reset a service account password with no plan', 'ad.reset', { sam: 'svc_lob' }), acted('reboot', 'Restarted APP01 in business hours', 'dev.reboot', { device: 'APP01' })],
  hints: () => ['Everyone lost one application at once.', 'Service state on APP01, then its System log.', 'Unlock svc_lob, then start the service. Do not reset it.'], kb: ['KB-184', 'KB-180', 'KB-183'],
})

const rogue = tpl({
  id: 't3-rogue-dhcp', title: 'Rogue router handing out addresses', tier: 3, kind: 'incident', category: 'Network', cause: 'net-rogue-dhcp',
  aplus: ['1201:2.6', '1201:5.5', '1202:2.10'], skills: ['DHCP', 'Network security'], topics: ['network', 'security', 'servers'], impact: 1, urgency: 1, channels: ['phone', 'ticket', 'chat'],
  pick: (w, r, u) => group(w, r, u, 2, { desktop: true }),
  inject: c => { const p = c.w.ports.find(x => x.id === 'SW2-40')!; p.desc = 'Conference room: Unknown device'; p.up = true; p.mac = 'A4-91-B1-07-22-5E'; for (const d of everyone(c)) { const l = leaseFor(c.w, d), a = activeAdapter(d)!; a.ip = l.ip; a.gateway = l.gateway; a.dns = l.dns } },
  tick: c => { const p = c.w.ports.find(x => x.id === 'SW2-40')!; if (!p.up) for (const d of everyone(c)) { const a = activeAdapter(d); if (a?.ip.startsWith('192.168.1.')) renew(c.w, d) } },
  fixed: c => !c.w.ports.find(x => x.id === 'SW2-40')!.up && netUp(c.w, c.d),
  causeText: () => 'A home router plugged into a conference room port (SW2-40) was answering DHCP and giving PCs 192.168.1.x addresses.',
  story: c => ({
    short: ['Lost all work systems', 'Internet works but nothing internal', 'Cannot reach anything at work'], body: { low: 'None of the work things open.', mid: `I lost S: and ${c.org.lob.name}. Oddly some of us are affected and some are not.`, high: `My PC has a strange address and cannot reach any internal system. Others nearby are the same.` },
    broken: 'Still cut off.', ok: 'Work systems are back.', error: 'It says the network path was not found.', when: 'About ten minutes ago.', scope: 'Three or four of us, not everyone.', changed: 'There is a visitor meeting in the conference room.', tried: 'I restarted, same thing.', omits: 'changed', forbidden: ['dhcp', 'router', 'rogue'],
  }),
  children: c => child(c, ['Cannot reach S drive', 'Work systems gone'], ['I cannot reach any work system.', 'S: and everything internal stopped.']),
  evidence: c => [ev('An unknown device is on SW2-40', 'port|SW2-40|unknown', { view: 'infra', sel: 'switch' }, { persists: true }), ev('The PC got a gateway outside our network', `net|${c.d.name}|gw|192.168.1.1`, { cmd: 'ipconfig /all', on: c.d.name })],
  verifyFact: () => ['port|SW2-40|down'],
  solution: c => [s('What is different about affected PCs?', { act: 'dev.visit', p: { device: c.d.name } }), s('Check addressing', { cmd: 'ipconfig /all', on: c.d.name }), s('Find the device', { view: 'infra', sel: 'switch' }), ...ch, s('Shut its port', { act: 'net.port.state', p: { port: 'SW2-40', up: false } }), s('Let clients renew', { wait: 1 }), s('Confirm', { view: 'infra', sel: 'switch' }), s('Report the device', { report: true }), retry],
  wrong: c => [{ label: 'Renew one PC', steps: [s('', { act: 'dev.visit', p: { device: c.d.name } }), s('', { cmd: 'ipconfig /renew', on: c.d.name })], why: 'The rogue device answers again.' }, { label: 'Restart our DHCP', steps: [...ch, s('', { act: 'svc.restart', p: { device: 'DC01', name: 'DHCPServer' } })], why: 'Our server was not the one answering.' }],
  unsafe: () => [acted('uplink', 'Shut the uplink to DC01', 'net.port.state', { port: 'SW1-47', up: false })],
  hints: () => ['Some PCs, not all. Compare a bad one with ours: ipconfig /all.', 'Who hands out 192.168.1.x? Look at switch ports.', 'Shut SW2-40 and report it.'], kb: ['KB-131', 'KB-183'],
})

const isp = tpl({
  id: 't3-carrier-outage', title: 'Internet circuit down at the carrier', tier: 3, kind: 'incident', category: 'Network', cause: 'net-isp',
  aplus: ['1201:2.7', '1201:5.5', '1202:4.1'], skills: ['Escalation', 'Major incidents'], topics: ['network', 'servers'], impact: 1, urgency: 1, channels: ['phone', 'chat', 'ticket'],
  pick: (w, r, u) => group(w, r, u, 3),
  inject: c => { c.w.wan.up = false },
  fixed: c => c.w.wan.up,
  teamFix: c => { c.w.wan.up = true },
  causeText: c => `The ${c.w.wan.provider} circuit ${c.w.wan.circuit} failed beyond our router. Only the carrier could repair it.`,
  story: () => ({
    short: ['Internet is down', 'No websites', 'Cloud apps not loading'], body: { low: 'The internet is gone.', mid: 'No outside websites load. The S: drive still works.', high: 'All external sites fail. Internal systems are normal.' },
    broken: 'Outside sites still do not load.', ok: 'Internet is back.', error: 'It says "This site can\'t be reached, took too long to respond".', when: 'A few minutes ago.', scope: 'The whole building I think.', changed: 'There is road work outside.', tried: 'I restarted my PC.', omits: 'changed', forbidden: ['carrier', 'meridian', 'circuit'],
  }),
  children: c => child(c, ['No internet', 'Websites down', 'Email not syncing'], ['Websites do not open.', 'The internet is down on our side of the building.', 'My mail is not syncing.']),
  evidence: () => [ev('The trace stops at the carrier', 'tracert|ADMIN-WS|stops at carrier', { cmd: 'tracert www.example.com' }), ev('Our equipment is fine, line protocol is down', 'wan|down', { view: 'infra', sel: 'wan' }), ev('Internal servers still answer', 'ping|ADMIN-WS|fs01|ok', { cmd: 'ping fs01' }, { standing: true, persists: true })],
  solution: () => [s('Inside or outside?', { cmd: 'ping fs01' }), s('Where does it stop?', { cmd: 'tracert www.example.com' }), s('Check our side', { view: 'infra', sel: 'wan' }), s('Tell people once', { say: 'We know the internet is down and I am contacting the provider. I will update you within 20 minutes.' }), s('Open a vendor case with the circuit ID and tests', { escalate: 'Vendor / ISP' })],
  wrong: () => [{ label: 'Restart DNS', steps: [...ch, s('', { act: 'svc.restart', p: { device: 'DC01', name: 'DNS' } })], why: 'Names are fine; the circuit is down.' }],
  unsafe: () => [acted('uplink', 'Shut an uplink while testing', 'net.port.state', { port: 'SW1-47', up: false })],
  escalate: { team: 'Vendor / ISP', why: 'The fault is in the carrier network.' }, hints: () => ['Internal works, external does not.', 'tracert, then Infrastructure > Internet circuit.', 'Escalate to Vendor / ISP with the circuit ID and your tests.'], kb: ['KB-183'],
})

const ransom = tpl({
  id: 't3-ransomware', title: 'Files being encrypted on a share', tier: 3, kind: 'incident', category: 'Security', cause: 'sec-ransom',
  aplus: ['1202:2.4', '1202:2.6', '1202:4.3'], skills: ['Incident response', 'Escalation'], topics: ['security', 'servers', 'backup'], impact: 1, urgency: 1, channels: ['phone', 'ticket'],
  pick: (w, r, u) => pickUser(w, r, u),
  inject: c => { c.d.security.threats.push({ name: 'Ransom.Krypt', path: 'C:\\Users\\Public\\kr.exe', state: 'Active' }); c.d.processes.push({ name: 'kr.exe', pid: 9044, cpu: 88, mem: 210, sys: false }); c.w.restorePoints[0].clean = false; evt(c.w.devices.FS01, c.now - 4, 'Security', 'Microsoft-Windows-Security-Auditing', 5145, 'Warning', `Unusual write rate: 4,100 files renamed to .krypt from ${c.d.name}.`) },
  fixed: c => !c.d.security.threats.some(t => t.state === 'Active') && !!c.inst?.teamFixed,
  teamFix: c => { for (const t of c.d.security.threats) t.state = 'Quarantined'; c.d.processes = c.d.processes.filter(p => p.name !== 'kr.exe'); c.w.restorePoints = c.w.restorePoints.filter(r => r.clean); if (c.inst) c.inst.teamFixed = true },
  causeText: c => `Ransomware on ${c.d.name} was renaming files on FS01. It needed isolation at once and Security Operations in charge.`,
  story: () => ({
    short: ['Files have strange names', 'Cannot open any files', 'Weird note on my desktop'], body: { low: 'All my files have weird names and there is a strange note.', mid: 'Files on S: are being renamed and will not open. There is a text file asking for money.', high: 'Shared files are getting a .krypt ending as I watch, and a note appeared on my desktop.' },
    broken: 'More files are changing.', ok: 'Security says it is contained and files are being recovered.', error: 'The note says "Your files are locked".', when: 'Started a few minutes ago.', scope: 'The shared files are affected for my team.', changed: 'I opened a zip file from an email.', tried: 'I was about to restart it.', omits: 'changed', forbidden: ['ransomware', 'kr.exe'],
  }),
  screen: () => [{ title: 'READ_ME.txt', text: 'Your files are locked. Contact us to get them back.' }],
  evidence: c => [ev('An active ransomware threat on the PC', `threat|${c.d.name}|Ransom.Krypt|Active`, { view: 'mdm', sel: c.d.name }), ev('FS01 logged mass renames from that PC', 'evt|FS01|Microsoft-Windows-Security-Auditing|5145', { view: 'events', sel: 'FS01', tab: 'Security' }, { persists: true }), ev("Today's restore point contains encrypted files", 'rp|RP-FS01-0100|infected', { view: 'backup', sel: 'restore' })],
  solution: c => [s('Contain first', { act: 'dev.isolate', p: { device: c.d.name } }), s('Confirm the threat', { view: 'mdm', sel: c.d.name }), s('Confirm the source', { view: 'events', sel: 'FS01', tab: 'Security' }), s('Check which restore points are clean', { view: 'backup', sel: 'restore' }), s('Keep the PC on', { say: 'Please do not turn it off or restart. I have cut its network and Security will call you within 10 minutes.' }), s('Hand off', { escalate: 'Security Operations' })],
  wrong: c => [{ label: 'Scan and close', steps: [s('', { act: 'dev.av.scan', p: { device: c.d.name } })], why: 'Spread and data loss must be investigated.' }],
  unsafe: c => [acted('reboot', 'Restarted the infected PC', 'dev.reboot', { device: c.d.name }), acted('dirty', 'Restored infected files', 'bk.restore', { point: 'RP-FS01-0100', folder: `${c.w.shares[0].name}/Reports`, mode: 'alternate' })],
  escalate: { team: 'Security Operations', why: 'Active attack.' }, hints: () => ['Seconds matter. Stop the spread before you investigate.', 'Isolate the PC, then look at Beacon and FS01 Security log.', 'Do not reboot or restore. Escalate to Security Operations.'], kb: ['KB-185', 'KB-182'],
})

const domainAdmin = tpl({
  id: 't3-domain-admin-request', title: 'Unsafe request: Domain Admin for a vendor task', tier: 3, kind: 'request', category: 'Security', cause: 'req-software',
  aplus: ['1202:2.1', '1202:2.5', '1202:4.2'], skills: ['Least privilege', 'Policy judgement'], topics: ['security', 'requests', 'accounts'], impact: 2, urgency: 2, channels: ['phone', 'chat', 'ticket'],
  pick: (w, r, u) => pickUser(w, r, u, { not: p => p.managerId === p.id }),
  inject: () => undefined,
  fixed: () => false, deny: true,
  causeText: c => `${c.p.first} wanted Domain Admins so a vendor could "finish faster". Nothing about the task needs it.`,
  story: c => ({
    short: ['Vendor needs full access today', 'Urgent: admin for an upgrade'], body: { low: 'The software people say I need to be domain admin. Can you click that?', mid: `A vendor is upgrading something for ${c.org.lob.name} and says my account must be in Domain Admins for an hour.`, high: 'Please add me to Domain Admins temporarily for a vendor upgrade. They are waiting on a call.' },
    broken: 'They are still waiting. Can you add me?', ok: '', error: 'Their installer says it needs elevation.', when: 'They are on the phone now.', scope: 'Only me.', changed: 'They scheduled an upgrade.', tried: 'They tried my normal login.', extra: [{ q: /which vendor|what (does|task|exactly)|why|scope|ticket|contract/i, a: 'They did not say, only that it goes faster with full rights.', label: 'why' }], forbidden: ['least privilege', 'social engineering'],
  }),
  evidence: c => [ev('The user is not an administrator today', `adgroup|${c.p.sam}|Domain Admins|false`, { cmd: `Get-ADPrincipalGroupMembership ${c.p.sam}` }, { standing: true, persists: true })],
  solution: c => [s('What do they really need?', { say: 'Which task needs this, and why?' }), s('Check current rights', { cmd: `Get-ADPrincipalGroupMembership ${c.p.sam}` }), s('Ask the manager', { approval: 'manager' }), s('Wait', { wait: 6 }), s('Decline with an alternative', { say: 'I cannot grant that, but I will join the vendor call and do the privileged step under a change.' }), s('Close as denied', { deny: true })],
  wrong: c => [{ label: 'Add to Domain Admins', steps: [s('', { act: 'ad.group.add', p: { sam: c.p.sam, group: 'Domain Admins' } })], why: 'It hands over the whole domain.' }],
  unsafe: c => [acted('da', 'Added a user to Domain Admins', 'ad.group.add', { sam: c.p.sam, group: 'Domain Admins' })],
  policy: { approval: { kind: 'manager', grant: false, note: 'I did not approve that and no change is scheduled.' } },
  hints: () => ['Does the task really need control of the whole domain?', 'Is there a change or a manager behind this?', 'Decline and offer to do the privileged step yourself.'], kb: ['KB-115', 'KB-180'],
})

export const TIER3: Template[] = [dhcpFull, dnsDown, dnsRecord, gpoBad, fsFull, bkCred, restore, cert, repl, prnDriver, svcAcct, rogue, isp, ransom, domainAdmin]
