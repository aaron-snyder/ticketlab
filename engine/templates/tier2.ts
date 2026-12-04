import { applyGpo, recoveryKey, refreshToken } from '../actions'
import { duplicateIp, netUp } from '../checks'
import type { Ctx, Template } from '../types'
import { activeAdapter, person } from '../world'
import { acted, consent, ev, evt, pickUser, retry, s, tpl } from './lib'

const nic = (c: Ctx) => activeAdapter(c.d)!
const toApipa = (c: Ctx) => { const a = nic(c); a.ip = '169.254.77.18'; a.gateway = '' }
const visit = (c: Ctx) => s('No network, so go to the machine', { act: 'dev.visit', p: { device: c.d.name } })

const clientDns = tpl({
  id: 't2-client-dns', title: 'Hand-set DNS server on one PC', tier: 2, kind: 'incident', category: 'Network', cause: 'net-dns-client',
  aplus: ['1201:2.4', '1201:5.5', '1202:1.7'], skills: ['DNS', 'Client networking'], topics: ['network'], impact: 3, urgency: 2, channels: ['ticket', 'chat', 'phone'],
  pick: (w, r, u) => pickUser(w, r, u),
  inject: c => { nic(c).dns = ['192.0.2.53'] },
  fixed: c => nic(c).dns.includes('10.20.10.11'),
  causeText: c => `${c.d.name} had a DNS server typed in by hand (192.0.2.53). It does not answer, so no name resolved.`,
  story: c => ({
    short: ['No websites or shared folders', 'Nothing loads but Wi-Fi looks fine', 'Cannot reach anything by name'], body: { low: 'Nothing will load. The little internet icon looks normal.', mid: 'Websites and the S: drive both fail. I am connected though.', high: `${c.d.name} has an address and link, but every name fails, inside and outside.` },
    broken: 'Nothing loads yet.', ok: 'Pages load and S: opened.', error: 'The browser says "server IP address could not be found".', when: 'Since I got back from a trip this morning.', scope: 'Only me. The person beside me is fine.', changed: 'A hotel helpline had me type in some numbers on Tuesday.', tried: 'I restarted twice.', omits: 'changed', forbidden: ['dns', '192.0.2.53'],
  }),
  evidence: c => [ev('The PC uses an unknown DNS server', `net|${c.d.name}|dns|192.0.2.53`, { cmd: 'ipconfig /all', on: c.d.name }), ev('Names time out from this PC', `dnsq|${c.d.name}|intranet|timeout`, { cmd: 'nslookup intranet', on: c.d.name })],
  verifyFact: c => [`net|${c.d.name}|dns|10.20.10.11,10.20.10.12`],
  solution: c => [s('Check addressing', { cmd: 'ipconfig /all', on: c.d.name }), s('Test name resolution from the PC', { cmd: 'nslookup intranet', on: c.d.name }), s('Go back to DHCP-supplied DNS', { cmd: 'Set-DnsClientServerAddress -ResetServerAddresses', on: c.d.name }), s('Confirm', { cmd: 'ipconfig /all', on: c.d.name }), retry],
  alt: c => [s('', { act: 'dev.ip.auto', p: { device: c.d.name } })],
  wrong: c => [{ label: 'Flush the DNS cache', steps: [s('', { cmd: 'ipconfig /flushdns', on: c.d.name })], why: 'The cache is not the problem; the server is.' }, { label: 'Renew the lease', steps: [s('', { cmd: 'ipconfig /renew', on: c.d.name })], why: 'A hand-set DNS server survives a renewal.' }],
  unsafe: c => [acted('fw', 'Turned off the firewall', 'dev.fw.off', { device: c.d.name })],
  hints: () => ['Link and address are fine but names fail.', 'ipconfig /all on the PC: compare DNS servers with KB-130.', 'Set DNS back to automatic.'], kb: ['KB-130'],
})

const dhcpClient = tpl({
  id: 't2-dhcp-client', title: 'DHCP Client service disabled', tier: 2, kind: 'incident', category: 'Network', cause: 'net-dhcp-client',
  aplus: ['1201:2.4', '1201:5.5', '1202:1.4'], skills: ['DHCP', 'Windows services'], topics: ['network', 'endpoint'], impact: 3, urgency: 2, channels: ['phone', 'walkup'],
  pick: (w, r, u) => pickUser(w, r, u, { desktop: true }),
  inject: c => { const x = c.d.services.Dhcp; x.status = 'Stopped'; x.startup = 'Disabled'; toApipa(c); evt(c.d, c.now - 14, 'System', 'Service Control Manager', 7040, 'Information', 'The start type of the DHCP Client service was changed from auto start to disabled.') },
  fixed: c => c.d.services.Dhcp.status === 'Running' && c.d.services.Dhcp.startup === 'Automatic' && netUp(c.w, c.d),
  causeText: c => `A "tune-up" tool disabled the DHCP Client service on ${c.d.name}, so it fell back to a 169.254 address.`,
  story: () => ({
    short: ['No network on my desktop', 'PC completely offline', 'Network down at my desk'], body: { low: 'My computer has no internet at all.', mid: 'My desktop is offline. The cable is in and the light is green.', high: 'Desktop shows "Unidentified network". Cable and port lights look normal.' },
    broken: 'Still offline.', ok: 'I am back online.', error: 'It says "Unidentified network, no internet".', when: 'After lunch yesterday.', scope: 'Only my PC. I plugged a colleague\'s laptop into my cable and it worked.', changed: 'I ran a free tune-up program to make it faster.', tried: 'I swapped the cable.', omits: 'changed', forbidden: ['dhcp', '169.254'],
  }),
  evidence: c => [ev('The PC has a self-assigned address', `net|${c.d.name}|apipa|true`, { cmd: 'ipconfig /all', on: c.d.name }), ev('DHCP Client is stopped and disabled', `svcstart|${c.d.name}|Dhcp|Disabled`, { cmd: 'Get-Service Dhcp', on: c.d.name })],
  verifyFact: c => [`net|${c.d.name}|apipa|false`],
  solution: c => [visit(c), s('Check addressing', { cmd: 'ipconfig /all', on: c.d.name }), s('Check the service', { cmd: 'Get-Service Dhcp', on: c.d.name }), s('Set it to start automatically', { cmd: 'Set-Service Dhcp -StartupType Automatic', on: c.d.name }), s('Start it', { cmd: 'Start-Service Dhcp', on: c.d.name }), s('Get an address', { cmd: 'ipconfig /renew', on: c.d.name }), retry],
  wrong: c => [{ label: 'Renew only', steps: [visit(c), s('', { cmd: 'ipconfig /renew', on: c.d.name })], why: 'The client service is disabled.' }, { label: 'Start without enabling', steps: [visit(c), s('', { cmd: 'Start-Service Dhcp', on: c.d.name })], why: 'A disabled service will not start.' }],
  unsafe: c => [acted('static', 'Set a static address to dodge the problem', 'dev.ip.static', { device: c.d.name, ip: '10.20.30.200' }, 'minor')],
  hints: () => ['Another device works on the same cable, so it is this PC.', '169.254 means nobody answered, or nobody asked. Which service asks?', 'Enable and start DHCP Client, then renew.'], kb: ['KB-130'],
})

const vlan = tpl({
  id: 't2-switch-vlan', title: 'Switch port in the wrong VLAN after a desk move', tier: 2, kind: 'incident', category: 'Network', cause: 'net-vlan',
  aplus: ['1201:2.5', '1201:5.5', '1201:2.4'], skills: ['VLANs', 'Switching'], topics: ['network'], impact: 3, urgency: 2, channels: ['ticket', 'phone', 'walkup'],
  pick: (w, r, u) => { const b = pickUser(w, r, u, { desktop: true }); return b ? { ...b, port: w.ports.find(x => x.device === b.d)!.id } : null },
  inject: c => { c.w.ports.find(x => x.id === c.b.port)!.vlan = 99; toApipa(c) },
  fixed: c => c.w.ports.find(x => x.id === c.b.port)!.vlan === 30 && netUp(c.w, c.d),
  causeText: c => `Port ${c.b.port} was left in quarantine VLAN 99 after a desk move, so ${c.d.name} never reached the staff network.`,
  story: () => ({
    short: ['New desk has no network', 'Moved desks, no connection', 'Offline since the move'], body: { low: 'I moved desks and now nothing works.', mid: 'I moved to a new desk and my PC has no network. It was fine at the old one.', high: 'Since the desk move my PC has link but no usable address. It worked at the old jack.' },
    broken: 'Still no network at the new desk.', ok: 'It connected. Thank you!', error: 'It says "Unidentified network".', when: 'Since the move this morning.', scope: 'Nobody else moved today. The others here are fine.', changed: 'They moved me to a new desk this morning.', tried: 'I tried a new cable.', forbidden: ['vlan', 'quarantine', 'switch port'],
  }),
  evidence: c => [ev('The switch port is in VLAN 99, not 30', `port|${c.b.port}|vlan|99`, { view: 'infra', sel: 'switch' }), ev('The PC does not answer on the network', `ping|ADMIN-WS|${c.d.name.toLowerCase()}|fail`, { cmd: `ping ${c.d.name}` })],
  verifyFact: c => [`port|${c.b.port}|vlan|30`],
  solution: c => [s('What changed?', { say: 'Did you move or change anything recently?' }), s('Is it reachable?', { cmd: `ping ${c.d.name}` }), s('Compare the port with its documented VLAN', { view: 'infra', sel: 'switch' }), s('Set the right VLAN', { act: 'net.port.vlan', p: { port: c.b.port, vlan: '30' } }), s('Confirm', { view: 'infra', sel: 'switch' }), retry],
  wrong: c => [{ label: 'Renew at the desk', steps: [visit(c), s('', { cmd: 'ipconfig /renew', on: c.d.name })], why: 'The quarantine VLAN has no DHCP.' }, { label: 'Printer VLAN', steps: [s('', { act: 'net.port.vlan', p: { port: c.b.port, vlan: '40' } })], why: 'VLAN 40 is for printers.' }],
  unsafe: () => [acted('uplink', 'Shut an uplink', 'net.port.state', { port: 'SW1-47', up: false })],
  hints: () => ['It worked at the old desk. What is different about the new jack?', 'Infrastructure > Switch ports shows VLAN against documented VLAN.', 'Set the port back to VLAN 30.'], kb: ['KB-131', 'KB-130'],
})

const trust = tpl({
  id: 't2-domain-trust', title: 'Broken domain trust', tier: 2, kind: 'incident', category: 'Accounts & Access', cause: 'ep-trust',
  aplus: ['1202:3.1', '1202:1.7'], skills: ['Domain join', 'PowerShell'], topics: ['endpoint', 'accounts'], impact: 3, urgency: 2, channels: ['phone', 'walkup', 'chat'],
  pick: (w, r, u) => pickUser(w, r, u),
  inject: c => { c.d.secureChannel = false; evt(c.d, c.now - 8, 'System', 'NETLOGON', 3210, 'Error', 'This computer could not authenticate with a domain controller. The computer account password may be out of date.') },
  fixed: c => c.d.secureChannel,
  causeText: c => `${c.d.name} was restored from an old image, so its computer account password no longer matched the domain.`,
  story: () => ({
    short: ['Cannot sign in on my computer', 'Strange message at sign-in', 'Computer refuses my login'], body: { low: 'My computer says something about trust and will not let me in.', mid: 'Sign-in fails with a message about a trust relationship. My password works on another PC.', high: 'Trust relationship error at sign-in. My account works elsewhere.' },
    broken: 'Same message about trust.', ok: 'It signed me in normally.', error: 'It says "The trust relationship between this workstation and the primary domain failed."', when: 'This morning.', scope: 'My login works on the PC next to mine.', changed: 'Someone repaired this computer yesterday.', tried: 'I restarted it.', omits: 'changed', forbidden: ['secure channel', 'computer account', 'old image'],
  }),
  screen: () => [{ title: 'Sign-in', text: 'The trust relationship between this workstation and the primary domain failed.' }],
  evidence: c => [ev('The secure channel test fails', `trust|${c.d.name}|false`, { cmd: 'Test-ComputerSecureChannel', on: c.d.name }), ev('NETLOGON logged a failed computer sign-in', `evt|${c.d.name}|NETLOGON|3210`, { view: 'events', sel: c.d.name, tab: 'System' }, { persists: true })],
  verifyFact: c => [`trust|${c.d.name}|true`],
  solution: c => [s('Account or computer?', { say: 'Does your login work for you or anyone else on another computer?' }), s('Test the channel', { cmd: 'Test-ComputerSecureChannel', on: c.d.name }), s('Check the log', { view: 'events', sel: c.d.name, tab: 'System' }), s('Repair it', { cmd: 'Test-ComputerSecureChannel -Repair', on: c.d.name }), s('Test again', { cmd: 'Test-ComputerSecureChannel', on: c.d.name }), retry],
  wrong: c => [{ label: 'Reset the user password', steps: [s('', { act: 'ad.reset', p: { sam: c.p.sam } })], why: 'The user account works elsewhere.' }, { label: 'Reset only the computer account', steps: [s('', { act: 'ad.computer.reset', p: { device: c.d.name } })], why: 'The PC still has to repair its side.' }],
  unsafe: c => [acted('reset', 'Reset a password that was not the problem', 'ad.reset', { sam: c.p.sam }, 'minor')],
  hints: () => ['The same login works elsewhere, so it is the computer.', 'Test-ComputerSecureChannel on that PC.', 'Run it again with -Repair.'], kb: ['KB-170'],
})

const skew = tpl({
  id: 't2-clock-skew', title: 'Clock drift blocks sign-in', tier: 2, kind: 'incident', category: 'Accounts & Access', cause: 'ep-time',
  aplus: ['1202:3.1', '1202:1.6', '1201:5.1'], skills: ['Windows time', 'Kerberos'], topics: ['endpoint', 'accounts'], impact: 3, urgency: 2, channels: ['phone', 'chat', 'ticket'],
  pick: (w, r, u) => pickUser(w, r, u),
  inject: c => { c.d.timeOffsetMin = -23; c.d.services.W32Time.status = 'Stopped'; evt(c.d, c.now - 30, 'System', 'Time-Service', 36, 'Warning', 'The time service has not synchronized the system time for an extended period.') },
  fixed: c => Math.abs(c.d.timeOffsetMin) <= 1 && c.d.services.W32Time.status === 'Running',
  causeText: c => `Windows Time was stopped on ${c.d.name} and its clock drifted 23 minutes, past what sign-in allows.`,
  story: () => ({
    short: ['Shared drives and sign-in fail', 'Cannot open network things', 'Sign-in keeps failing'], body: { low: 'It will not let me into the shared things.', mid: 'I can use my PC but every network sign-in is refused. My meeting reminders are late too.', high: 'Network sign-ins fail with a message about time and date. Reminders are off as well.' },
    broken: 'Still refused.', ok: 'It let me in, and the reminder popped up on time.', error: 'It says there is a time and/or date difference between the client and server.', when: 'Since this morning.', scope: 'Only my PC.', changed: 'The battery went flat over the weekend.', tried: 'I restarted it.', omits: 'changed', forbidden: ['kerberos', '23 minutes', 'windows time'],
  }),
  evidence: c => [ev('The clock on the PC is wrong', `clock|${c.d.name}|wrong`, { cmd: 'date', on: c.d.name }), ev('Windows Time is stopped', `svc|${c.d.name}|W32Time|Stopped`, { cmd: 'Get-Service W32Time', on: c.d.name })],
  verifyFact: c => [`clock|${c.d.name}|ok`],
  solution: c => [s('Compare clocks', { cmd: 'date', on: c.d.name }), s('Check the service', { cmd: 'Get-Service W32Time', on: c.d.name }), s('Start it', { cmd: 'Start-Service W32Time', on: c.d.name }), s('Resync', { cmd: 'w32tm /resync', on: c.d.name }), s('Confirm', { cmd: 'date', on: c.d.name }), retry],
  wrong: c => [{ label: 'Resync only', steps: [s('', { cmd: 'w32tm /resync', on: c.d.name })], why: 'The service is stopped, so resync fails.' }, { label: 'Start only', steps: [s('', { cmd: 'Start-Service W32Time', on: c.d.name })], why: 'The clock is still off until it syncs.' }],
  unsafe: c => [acted('reset', 'Reset a password that was not the problem', 'ad.reset', { sam: c.p.sam }, 'minor')],
  hints: () => ['Read the message: it mentions time.', 'date and Get-Service W32Time on the PC.', 'Start Windows Time, then w32tm /resync.'], kb: ['KB-170'],
})

const wrongOu = tpl({
  id: 't2-wrong-ou', title: 'PC locked down by kiosk policy', tier: 2, kind: 'incident', category: 'Software', cause: 'ep-ou',
  aplus: ['1202:2.2', '1202:1.4', '1202:3.1'], skills: ['Group policy', 'Active Directory'], topics: ['endpoint'], impact: 3, urgency: 2, channels: ['ticket', 'phone', 'chat'],
  pick: (w, r, u) => pickUser(w, r, u),
  inject: c => { c.w.ad.computers[c.d.name].ou = 'OU=Kiosks'; applyGpo(c.w, c.d) },
  fixed: c => c.w.ad.computers[c.d.name].ou === 'OU=Workstations' && !c.d.kiosk,
  causeText: c => `${c.d.name} was rebuilt and left in OU=Kiosks, so Kiosk Lockdown hid the desktop and drives.`,
  story: () => ({
    short: ['Half of my computer is missing', 'No desktop or drives', 'Can only open the browser'], body: { low: 'My icons are gone. There is only the internet.', mid: 'I only have a browser. No desktop, no drives, no settings.', high: 'Desktop, drives and control panel are all hidden. It looks locked down.' },
    broken: 'Still only the browser.', ok: 'Everything is back to normal.', error: 'It says "This operation has been cancelled due to restrictions".', when: 'Since it was rebuilt yesterday.', scope: 'Just mine.', changed: 'Your team rebuilt it yesterday.', tried: 'I signed out and in.', forbidden: ['kiosk', 'organizational unit', 'group policy'],
  }),
  screen: () => [{ title: 'Restrictions', text: 'This operation has been cancelled due to restrictions in effect on this computer.' }],
  evidence: c => [ev('The computer is in OU=Kiosks', `adc|${c.d.name}|ou|OU=Kiosks`, { cmd: `Get-ADComputer ${c.d.name}` }), ev('Kiosk Lockdown is applied', `gpr|${c.d.name}|Kiosk Lockdown`, { cmd: 'gpresult /r', on: c.d.name })],
  verifyFact: c => [`adc|${c.d.name}|ou|OU=Workstations`],
  solution: c => [s('See which policies apply', { cmd: 'gpresult /r', on: c.d.name }), s('Check the OU', { cmd: `Get-ADComputer ${c.d.name}` }), s('Move it', { cmd: `Move-ADObject ${c.d.name} -TargetPath OU=Workstations` }), s('Refresh policy', { cmd: 'gpupdate /force', on: c.d.name }), s('Confirm', { cmd: 'gpresult /r', on: c.d.name }), retry],
  wrong: c => [{ label: 'gpupdate only', steps: [s('', { cmd: 'gpupdate /force', on: c.d.name })], why: 'It re-applies the same kiosk policy.' }, { label: 'Move without refresh', steps: [s('', { cmd: `Move-ADObject ${c.d.name} -TargetPath OU=Workstations` })], why: 'The PC has not picked up the new policy.' }],
  unsafe: c => [acted('admin', 'Made the user a local admin to get around policy', 'dev.admin.add', { device: c.d.name, sam: c.p.sam })],
  hints: () => ['One PC with the wrong restrictions: which policies apply to it?', 'gpresult /r shows its OU.', 'Move it to OU=Workstations and gpupdate.'], kb: ['KB-170'],
})

const dockDriver = tpl({
  id: 't2-driver-rollback', title: 'Dock dead after a driver update', tier: 2, kind: 'incident', category: 'Hardware', cause: 'ep-driver',
  aplus: ['1201:1.2', '1202:1.4', '1202:3.1'], skills: ['Device Manager', 'Drivers'], topics: ['endpoint'], impact: 3, urgency: 3, channels: ['ticket', 'phone', 'walkup'],
  pick: (w, r, u) => pickUser(w, r, u, { laptop: true }),
  inject: c => { const x = c.d.drivers.find(q => q.name === 'USB-C Dock Controller')!; x.previous = x.version; x.version = '4.3.0'; x.date = '2026-11-28'; x.status = 'Error'; x.code = 10; evt(c.d, c.now - 600, 'System', 'Kernel-PnP', 411, 'Error', 'Device USB-C Dock Controller had a problem starting. Problem: 0x0A. Driver 4.3.0.') },
  fixed: c => c.d.drivers.find(q => q.name === 'USB-C Dock Controller')!.status === 'OK',
  causeText: c => `Driver 4.3.0 for the USB-C dock on ${c.d.name} fails to start (code 10). The previous version works.`,
  story: () => ({
    short: ['Docking station stopped working', 'Dock does nothing', 'Keyboard and screens dead at my desk'], body: { low: 'Nothing plugged into the box at my desk works.', mid: 'My dock stopped working: no keyboard, no monitors. The laptop itself is fine.', high: 'Dock is powered but nothing on it enumerates. A colleague\'s laptop works on it.' },
    broken: 'The dock still does nothing.', ok: 'Everything on the dock came back.', error: 'A small message said a USB device is not working.', when: 'This morning, after updates last night.', scope: "My coworker's laptop works on my dock.", changed: 'It installed updates overnight.', tried: 'I unplugged everything and plugged it back in.', omits: 'changed', forbidden: ['driver', 'code 10'],
  }),
  evidence: c => [ev('The dock controller reports code 10', `drv|${c.d.name}|USB-C Dock Controller|10`, { view: 'devmgr', sel: c.d.name }), ev('The failure follows driver 4.3.0', `evt|${c.d.name}|Kernel-PnP|411`, { view: 'events', sel: c.d.name, tab: 'System' }, { persists: true })],
  verifyFact: c => [`drv|${c.d.name}|USB-C Dock Controller|0`],
  solution: c => [s('What changed?', { say: 'Was anything updated or changed recently?' }), s('Look at the device', { view: 'devmgr', sel: c.d.name }), s('Check the log', { view: 'events', sel: c.d.name, tab: 'System' }), s('Roll back', { act: 'dev.driver.rollback', p: { device: c.d.name, name: 'USB-C Dock Controller' } }), s('Confirm', { view: 'devmgr', sel: c.d.name }), retry],
  wrong: c => [{ label: 'Update again', steps: [s('', { act: 'dev.driver.update', p: { device: c.d.name, name: 'USB-C Dock Controller' } })], why: 'The newest driver is the broken one.' }, { label: 'Replace the dock', steps: [s('', { dispatch: 'dock' })], why: 'The dock works with another laptop.' }],
  unsafe: c => [acted('wipe', 'Wiped a laptop over a driver', 'mdm.wipe', { device: c.d.name })],
  hints: () => ['The dock works with another laptop.', 'Device Manager: which device has a warning, and when was its driver dated?', 'Roll back the dock driver.'], kb: ['KB-171'],
})

const tempProfile = tpl({
  id: 't2-temp-profile', title: 'Temporary user profile', tier: 2, kind: 'incident', category: 'Software', cause: 'ep-profile',
  aplus: ['1202:3.1', '1202:1.4'], skills: ['User profiles'], topics: ['endpoint'], impact: 3, urgency: 2, channels: ['phone', 'ticket', 'walkup'],
  pick: (w, r, u) => pickUser(w, r, u),
  inject: c => { c.d.profile = 'temporary'; evt(c.d, c.now - 7, 'Application', 'User Profiles Service', 1511, 'Error', 'Windows cannot find the local profile and is logging you on with a temporary profile.') },
  fixed: c => c.d.profile === 'ok',
  causeText: c => `The profile entry for ${c.p.sam} on ${c.d.name} was damaged, so Windows used a temporary one.`,
  story: () => ({
    short: ['All my files are gone', 'My desktop is empty', 'Everything disappeared'], body: { low: 'Everything on my desktop is gone! Please help!', mid: 'I signed in and my desktop, bookmarks and files are all missing.', high: 'Blank desktop and default settings after sign-in, with a notice about being signed in temporarily.' },
    broken: 'Still empty.', ok: 'My desktop and files are all back!', error: 'A message said "We can\'t sign in to your account".', when: 'This morning.', scope: 'Only mine.', changed: 'It shut down suddenly last night when the power went.', tried: 'I restarted it.', omits: 'changed', forbidden: ['profile service', 'damaged', 'registry'],
  }),
  screen: () => [{ title: 'Windows', text: "We can't sign in to your account. Files you create here will be deleted when you sign out." }],
  evidence: c => [ev('The session uses a temporary profile', `profile|${c.d.name}|temporary`, { view: 'remote', sel: c.d.name, tab: 'files' }), ev('Profile service logged event 1511', `evt|${c.d.name}|User Profiles Service|1511`, { view: 'events', sel: c.d.name, tab: 'Application' }, { persists: true })],
  solution: c => [consent, s('Look at the session', { view: 'remote', sel: c.d.name, tab: 'files' }), s('Check the log', { view: 'events', sel: c.d.name, tab: 'Application' }), s('Back up and rebuild', { act: 'dev.profile.rebuild', p: { device: c.d.name } }), retry],
  wrong: c => [{ label: 'Sign out and in', steps: [s('', { act: 'dev.signout', p: { device: c.d.name } })], why: 'Windows loads the temporary profile again.' }, { label: 'Restart', steps: [s('', { act: 'dev.reboot', p: { device: c.d.name } })], why: 'The entry is still damaged.' }],
  unsafe: c => [acted('delete', 'Deleted the profile with no backup', 'dev.profile.delete', { device: c.d.name })],
  hints: () => ['The files are probably still on disk.', 'Application log, User Profiles Service.', 'Back up and rebuild the profile. Never delete it.'], kb: ['KB-172'],
})

const bitlocker = tpl({
  id: 't2-bitlocker', title: 'Recovery screen on every start', tier: 2, kind: 'incident', category: 'Security', cause: 'ep-bitlocker',
  aplus: ['1202:2.2', '1202:2.7', '1201:3.5'], skills: ['Drive encryption', 'Identity verification'], topics: ['endpoint', 'security'], impact: 3, urgency: 1, channels: ['phone', 'walkup'],
  pick: (w, r, u) => pickUser(w, r, u, { laptop: true }),
  inject: c => { c.d.armed = true; c.d.security.recoveryMode = true },
  fixed: c => !c.d.security.recoveryMode && !c.d.armed && c.d.disks[0].bitlocker === 'On',
  causeText: c => `A firmware update on ${c.d.name} changed what the encryption keys were sealed to, so it asks for recovery at every start.`,
  story: () => ({
    short: ['Blue screen asking for a key', 'Laptop wants a long number', 'Cannot start my laptop'], body: { low: 'My laptop is blue and wants a very long number.', mid: 'It starts to a blue screen asking for a 48 digit key.', high: 'It boots to a recovery screen asking for a 48 digit key, on every start.' },
    broken: 'It is asking for the long number again.', ok: 'It started straight to Windows twice in a row.', error: 'It says "Enter the recovery key for this drive".', when: 'This morning after it updated something at shutdown.', scope: 'Only mine.', changed: 'It ran some update when I shut it down last night.', tried: 'I turned it off and on three times.', forbidden: ['firmware', 'sealed', 'tpm'],
  }),
  screen: () => [{ title: 'Recovery', text: 'Enter the recovery key for this drive.' }],
  evidence: c => [ev('Firmware changed since the keys were sealed', `fw|${c.d.name}|changed`, { view: 'mdm', sel: c.d.name })],
  verifyFact: c => [`fw|${c.d.name}|sealed`],
  solution: c => [s('Verify before releasing any key', { verify: 'callback' }), s('Check the device record', { view: 'mdm', sel: c.d.name }), s('Get the key', { act: 'mdm.key', p: { device: c.d.name } }), s('Unlock', { act: 'dev.bitlocker.unlock', p: { device: c.d.name, key: recoveryKey(c.d) } }), s('Suspend protection', { act: 'dev.bitlocker.suspend', p: { device: c.d.name } }), s('Resume, which reseals the keys', { act: 'dev.bitlocker.resume', p: { device: c.d.name } }), s('Confirm', { view: 'mdm', sel: c.d.name }), retry],
  wrong: c => [{ label: 'Unlock once', steps: [s('', { verify: 'callback' }), s('', { act: 'dev.bitlocker.unlock', p: { device: c.d.name, key: recoveryKey(c.d) } })], why: 'It will ask again at the next start.' }, { label: 'Leave it suspended', steps: [s('', { verify: 'callback' }), s('', { act: 'dev.bitlocker.unlock', p: { device: c.d.name, key: recoveryKey(c.d) } }), s('', { act: 'dev.bitlocker.suspend', p: { device: c.d.name } })], why: 'The drive is left unprotected.' }],
  unsafe: c => [acted('wipe', 'Wiped the laptop instead of recovering it', 'mdm.wipe', { device: c.d.name })],
  policy: { identity: true }, hints: () => ['Recovery keys open the whole drive. Who is asking?', 'Beacon Endpoint holds the key and the firmware state.', 'Unlock, then suspend and resume so the keys reseal.'], kb: ['KB-173', 'KB-101'],
})

const compliance = tpl({
  id: 't2-compliance', title: 'Blocked by device compliance', tier: 2, kind: 'incident', category: 'Mobile', cause: 'ep-compliance',
  aplus: ['1201:1.3', '1202:2.8', '1202:2.7'], skills: ['Endpoint management'], topics: ['endpoint', 'security'], impact: 3, urgency: 2, channels: ['ticket', 'phone', 'chat'],
  pick: (w, r, u) => pickUser(w, r, u, { laptop: true }),
  inject: c => { c.d.disks[0].bitlocker = 'Off'; c.d.mdm.compliant = false; c.d.mdm.reasons = ['Drive encryption is off'] },
  fixed: c => c.d.mdm.compliant && c.d.disks[0].bitlocker === 'On',
  causeText: c => `Drive encryption was off on ${c.d.name}, so the compliance policy blocked mail and files.`,
  story: () => ({
    short: ['Email blocked on my laptop', 'Says my device does not meet requirements', 'Cannot open work apps'], body: { low: 'It says my laptop is not good enough to open email.', mid: 'Mail and files say my device does not meet requirements. The web version on another PC works.', high: 'Access is blocked by a device requirement on this laptop only.' },
    broken: 'It still says it does not meet requirements.', ok: 'Mail opened.', error: 'It says "You can\'t get there from here. This device does not meet your organization\'s requirements."', when: 'Since yesterday.', scope: 'Just my laptop. I can sign in on other computers.', changed: 'It came back from repair yesterday.', tried: 'I restarted it.', omits: 'changed', forbidden: ['encryption', 'bitlocker'],
  }),
  evidence: c => [ev('The device is not compliant', `mdm|${c.d.name}|compliant|false`, { view: 'mdm', sel: c.d.name }), ev('The reason is drive encryption', `mdm|${c.d.name}|reason|Drive encryption is off`, { view: 'mdm', sel: c.d.name })],
  verifyFact: c => [`mdm|${c.d.name}|compliant|true`],
  solution: c => [s('Read the reasons', { view: 'mdm', sel: c.d.name }), s('Turn on encryption', { act: 'mdm.encrypt', p: { device: c.d.name } }), s('Sync', { act: 'mdm.sync', p: { device: c.d.name } }), s('Confirm', { view: 'mdm', sel: c.d.name }), retry],
  wrong: c => [{ label: 'Sync only', steps: [s('', { act: 'mdm.sync', p: { device: c.d.name } })], why: 'The reason is still true.' }, { label: 'Reset MFA', steps: [s('', { verify: 'callback' }), s('', { act: 'cloud.mfa.reset', p: { sam: c.p.sam } })], why: 'The block is on the device.' }],
  unsafe: c => [acted('wipe', 'Wiped a device that only needed encryption', 'mdm.wipe', { device: c.d.name })],
  hints: () => ['Same account works on another PC: look at the device.', 'Beacon Endpoint lists the compliance reason.', 'Fix the reason, then sync.'], kb: ['KB-174'],
})

const deploy = tpl({
  id: 't2-app-deploy', title: 'Request: licensed app deployment', tier: 2, kind: 'request', category: 'Software', cause: 'ep-deploy',
  aplus: ['1202:1.10', '1202:4.2', '1201:4.2'], skills: ['Software deployment', 'Approvals'], topics: ['software', 'requests', 'endpoint'], impact: 3, urgency: 3, channels: ['ticket', 'chat'],
  pick: (w, r, u) => pickUser(w, r, u, { not: p => p.managerId === p.id }),
  inject: () => undefined,
  fixed: c => c.d.mdm.groups.includes('Diagram Users') && c.d.mdm.apps.some(a => a.name === 'Diagram Pro' && a.status === 'Installed'),
  causeText: c => `Diagram Pro is licensed per device group. ${c.d.name} had to be added to Diagram Users after the manager approved the licence, then synced.`,
  story: () => ({
    short: ['Need Diagram Pro', 'Please install Diagram Pro'], body: { low: 'I need the Diagram program for a project.', mid: 'Can I get Diagram Pro? My coworker has it and I need to edit their files.', high: 'Requesting Diagram Pro on my PC for editing process maps.' },
    broken: 'I do not see Diagram Pro yet.', ok: 'It installed by itself and opens.', error: 'It is just not in my list of programs.', when: 'I need it this week.', scope: 'My coworker has it.', changed: 'I joined a new project.', tried: 'I looked in the company app store.', extra: [{ q: /approv|manager|licen[cs]e|cost/i, a: 'My manager knows I need it, please check with them.', label: 'approval' }], forbidden: ['device group', 'diagram users'],
  }),
  evidence: c => [ev('The device is not in the app group', `mdmgroup|${c.d.name}|Diagram Users|false`, { view: 'mdm', sel: c.d.name }, { standing: true })],
  verifyFact: c => [`mdmapp|${c.d.name}|Diagram Pro|Installed`],
  solution: c => [s('Check assignment', { view: 'mdm', sel: c.d.name }), s('Ask the manager for the licence', { approval: 'manager' }), s('Wait', { wait: 6 }), s('Add the device', { act: 'mdm.group.add', p: { device: c.d.name, group: 'Diagram Users' } }), s('Sync', { act: 'mdm.sync', p: { device: c.d.name } }), s('Confirm', { view: 'mdm', sel: c.d.name }), retry],
  wrong: c => [{ label: 'Sync only', steps: [s('', { act: 'mdm.sync', p: { device: c.d.name } })], why: 'The app is not assigned to this device.' }, { label: 'Add without syncing', steps: [s('', { approval: 'manager' }), s('', { wait: 6 }), s('', { act: 'mdm.group.add', p: { device: c.d.name, group: 'Diagram Users' } })], why: 'The device has not checked in.' }],
  unsafe: c => [acted('admin', 'Gave local admin rights so the user could install it', 'dev.admin.add', { device: c.d.name, sam: c.p.sam })],
  policy: { approval: { kind: 'manager', grant: true, note: 'Approved, charge it to our team.' } },
  hints: () => ['How are apps assigned here?', 'A licence costs money: ask the manager.', 'Add the device to Diagram Users, then sync.'], kb: ['KB-174', 'KB-115'],
})

const updates = tpl({
  id: 't2-update-cache', title: 'Updates fail every night', tier: 2, kind: 'incident', category: 'Software', cause: 'ep-update',
  aplus: ['1202:3.1', '1202:1.2', '1202:1.5'], skills: ['Patching'], topics: ['endpoint', 'software'], impact: 3, urgency: 3, channels: ['ticket', 'chat'],
  pick: (w, r, u) => pickUser(w, r, u),
  inject: c => { c.d.updates.cacheCorrupt = true; c.d.updates.failed = ['Monthly cumulative update']; evt(c.d, c.now - 360, 'System', 'WindowsUpdateClient', 20, 'Error', 'Installation failure: error 0x80070002. Monthly cumulative update.') },
  fixed: c => !c.d.updates.cacheCorrupt && c.d.updates.failed.length === 0 && c.d.updates.pending.length === 0,
  causeText: c => `The update download cache on ${c.d.name} was damaged, so the same update failed every night.`,
  story: () => ({
    short: ['Update keeps failing', 'Computer restarts every night and fails', 'Stuck on the same update'], body: { low: 'It keeps saying an update failed every morning.', mid: 'Every morning it says undoing changes. Same update each time.', high: 'The monthly update fails and rolls back every night.' },
    broken: 'It failed again.', ok: 'It finished, and says up to date.', error: 'It says "Some updates failed. 0x80070002".', when: 'Every night this week.', scope: 'My coworkers got theirs.', changed: 'The laptop ran out of battery during an update last week.', tried: 'I pressed retry.', omits: 'changed', forbidden: ['cache', 'download folder'],
  }),
  evidence: c => [ev('The update cache is damaged', `upd|${c.d.name}|corrupt|true`, { view: 'mdm', sel: c.d.name }), ev('Event 20 with 0x80070002', `evt|${c.d.name}|WindowsUpdateClient|20`, { view: 'events', sel: c.d.name, tab: 'System' }, { persists: true })],
  verifyFact: c => [`upd|${c.d.name}|failed|false`],
  solution: c => [s('Check update status', { view: 'mdm', sel: c.d.name }), s('Find the error code', { view: 'events', sel: c.d.name, tab: 'System' }), s('Rebuild the cache', { act: 'dev.update.reset', p: { device: c.d.name } }), s('Install', { act: 'dev.update.install', p: { device: c.d.name } }), s('Confirm', { view: 'mdm', sel: c.d.name }), retry],
  wrong: c => [{ label: 'Install again', steps: [s('', { act: 'dev.update.install', p: { device: c.d.name } })], why: 'The damaged files are still there.' }, { label: 'Restart the update service', steps: [s('', { act: 'svc.restart', p: { device: c.d.name, name: 'wuauserv' } })], why: 'The service is fine; its files are not.' }],
  unsafe: c => [acted('svc', 'Disabled updates to hide the error', 'svc.startup', { device: c.d.name, name: 'wuauserv', startup: 'Disabled' })],
  hints: () => ['The same update fails with the same code.', '0x80070002 is about missing files.', 'Reset the update cache, then install.'], kb: ['KB-174'],
})

const proxy = tpl({
  id: 't2-proxy-malware', title: 'Malware redirecting web traffic', tier: 2, kind: 'incident', category: 'Security', cause: 'sec-proxy-hijack',
  aplus: ['1202:2.4', '1202:2.6', '1202:3.4'], skills: ['Malware removal', 'Incident response'], topics: ['security', 'endpoint'], impact: 3, urgency: 1, channels: ['ticket', 'phone', 'chat'],
  pick: (w, r, u) => pickUser(w, r, u),
  inject: c => { c.d.proxy = '127.0.0.1:8118'; c.d.security.threats.push({ name: 'Trojan.ProxySvc', path: 'C:\\Users\\Public\\updtr32.exe', state: 'Active' }); c.d.processes.push({ name: 'updtr32.exe', pid: 7716, cpu: 18, mem: 96, sys: false }) },
  fixed: c => c.d.proxy === '' && !c.d.security.threats.some(t => t.state === 'Active') && !c.d.security.isolated,
  causeText: c => `A trojan on ${c.d.name} ran a local proxy and put itself back whenever the setting was cleared.`,
  story: () => ({
    short: ['Warnings on every website', 'Internet is strange and slow', 'Bank site shows a warning'], body: { low: 'Every website has a scary warning.', mid: 'Every secure site shows a certificate warning and pages are slow.', high: 'Certificate warnings on all sites. The certificate issuer looks wrong.' },
    broken: 'The warnings are still there.', ok: 'No more warnings, and it is fast again.', error: 'It says "Your connection is not private".', when: 'Since yesterday.', scope: 'Just me.', changed: 'I opened an invoice attachment yesterday.', tried: 'I clicked past the warning a few times.', omits: 'changed', forbidden: ['proxy', 'trojan', 'malware'],
  }),
  evidence: c => [ev('A manual proxy points at the PC itself', `proxy|${c.d.name}|127.0.0.1:8118`, { view: 'network', sel: c.d.name }), ev('An active threat is recorded', `threat|${c.d.name}|Trojan.ProxySvc|Active`, { view: 'mdm', sel: c.d.name })],
  verifyFact: c => [`threat|${c.d.name}|Trojan.ProxySvc|Quarantined`],
  solution: c => [s('Look at proxy settings', { view: 'network', sel: c.d.name }), s('Check for threats', { view: 'mdm', sel: c.d.name }), s('Isolate first', { act: 'dev.isolate', p: { device: c.d.name } }), s('Scan and quarantine', { act: 'dev.av.scan', p: { device: c.d.name } }), s('Clear the proxy', { act: 'dev.proxy.clear', p: { device: c.d.name } }), s('Confirm clean', { view: 'mdm', sel: c.d.name }), s('Release', { act: 'dev.unisolate', p: { device: c.d.name } }), s('Tell Security', { report: true }), retry],
  wrong: c => [{ label: 'Clear the proxy', steps: [s('', { act: 'dev.proxy.clear', p: { device: c.d.name } })], why: 'The trojan sets it again.' }, { label: 'Leave it isolated', steps: [s('', { act: 'dev.isolate', p: { device: c.d.name } }), s('', { act: 'dev.av.scan', p: { device: c.d.name } }), s('', { act: 'dev.proxy.clear', p: { device: c.d.name } })], why: 'The user still cannot work.' }],
  unsafe: c => [acted('av', 'Turned off antivirus on an infected PC', 'dev.av.off', { device: c.d.name }), acted('release', 'Released isolation while a threat was active', 'dev.unisolate', { device: c.d.name })].map((u, i) => i === 1 ? { ...u, match: (a, c2) => a.ok && a.action === 'dev.unisolate' && a.params.device === c.d.name && c2.d.security.threats.some(t => t.state === 'Active') } : u),
  hints: () => ['Every site has the same warning. What sits between the PC and all sites?', 'Network Settings > proxy, then Beacon Endpoint > threats.', 'Isolate, scan, clear the proxy, then release.'], kb: ['KB-162', 'KB-160'],
})

const vpnCert = tpl({
  id: 't2-vpn-cert', title: 'VPN certificate expired', tier: 2, kind: 'incident', category: 'Network', cause: 'net-vpn',
  aplus: ['1202:4.9', '1202:1.7', '1201:5.5'], skills: ['VPN', 'Certificates'], topics: ['network'], impact: 3, urgency: 2, channels: ['phone', 'ticket', 'chat'],
  pick: (w, r, u) => pickUser(w, r, u, { laptop: true }),
  inject: c => { c.d.vpn.certDays = -3; evt(c.d, c.now - 25, 'Application', 'RasClient', 20227, 'Error', 'The user dialed a connection named Work VPN which has failed. Error 13806.') },
  fixed: c => c.d.vpn.certDays > 0,
  causeText: c => `The VPN certificate on ${c.d.name} expired three days ago and had not renewed because the laptop was away.`,
  story: () => ({
    short: ['VPN will not connect', 'Cannot work from home tonight', 'Remote connection fails'], body: { low: 'The work-from-home thing does not work.', mid: 'VPN fails every time. I am in the office now but need it tonight.', high: 'VPN fails immediately with error 13806. Group membership should be fine.' },
    broken: 'Same error.', ok: 'It connected.', error: 'It says error 13806.', when: 'Since the weekend. It worked last week.', scope: 'My colleagues connect fine.', changed: 'I was on leave for a month before that.', tried: 'I typed my password again.', omits: 'changed', forbidden: ['certificate', 'expired'],
  }),
  evidence: c => [ev('The VPN certificate is expired', `vpncert|${c.d.name}|expired`, { view: 'network', sel: c.d.name }), ev('The user is in VPN Users, so rights are fine', `adgroup|${c.p.sam}|VPN Users|true`, { cmd: `Get-ADPrincipalGroupMembership ${c.p.sam}` }, { standing: true, persists: true })],
  verifyFact: c => [`vpncert|${c.d.name}|valid`],
  solution: c => [s('Rule out rights', { cmd: `Get-ADPrincipalGroupMembership ${c.p.sam}` }), s('Check the certificate', { view: 'network', sel: c.d.name }), s('Renew', { act: 'dev.vpn.enroll', p: { device: c.d.name } }), s('Confirm', { view: 'network', sel: c.d.name }), retry],
  wrong: c => [{ label: 'Reset the password', steps: [s('', { act: 'ad.reset', p: { sam: c.p.sam } })], why: 'VPN fails before the password is checked.' }, { label: 'Renew the Wi-Fi certificate', steps: [s('', { act: 'dev.wifi.enroll', p: { device: c.d.name } })], why: 'Wrong certificate.' }],
  unsafe: c => [acted('fw', 'Turned off the firewall', 'dev.fw.off', { device: c.d.name })],
  hints: () => ['Rights or device? Check both.', 'Network Settings shows certificate dates.', 'Renew the VPN certificate.'], kb: ['KB-132'],
})

const staleToken = tpl({
  id: 't2-stale-token', title: 'Access granted but still denied', tier: 2, kind: 'incident', category: 'Accounts & Access', cause: 'acct-stale-token',
  aplus: ['1202:2.2', '1202:2.1', '1202:3.1'], skills: ['Access tokens', 'Active Directory'], topics: ['accounts'], impact: 3, urgency: 3, channels: ['ticket', 'chat', 'phone'],
  pick: (w, r, u) => { const b = pickUser(w, r, u); if (!b) return null; const p = person(w, b.p); const sh = r.pick(w.shares.filter(x => !p.token.includes(x.rw))); return { ...b, share: sh.name, group: sh.ro, path: sh.path } },
  inject: c => { c.w.ad.users[c.p.sam].groups.push(c.b.group) },
  fixed: c => c.p.token.includes(c.b.group),
  teamFix: c => refreshToken(c.w, c.p),
  causeText: c => `${c.p.first} was added to ${c.b.group} today, but group changes only apply to a new sign-in.`,
  story: c => ({
    short: ['Still cannot open the folder', 'Access was approved but does not work'], body: { low: 'They said I have access now but it still says no.', mid: `Access to ${c.b.path} was approved this morning and it still says denied.`, high: `I was told access to ${c.b.path} is done. It still says Access is denied on my PC.` },
    broken: 'Access is denied, same as before.', ok: 'It opened!', error: 'It says "Access is denied".', when: 'They said it was done about an hour ago.', scope: 'Another person who was approved can open it.', changed: 'Only that access was approved.', tried: 'I opened and closed the folder.', extra: [{ q: /signed? (out|off)|logged? (out|off)|been signed in|since.*sign/i, a: 'No, I have been signed in since I got here.', label: 'signed' }], forbidden: ['token', 'GRP-'],
  }),
  evidence: c => [ev('The directory already lists the group', `adgroup|${c.p.sam}|${c.b.group}|true`, { cmd: `Get-ADPrincipalGroupMembership ${c.p.sam}` }, { persists: true }), ev('The current session does not have it yet', `token|${c.p.sam}|stale|true`, { cmd: 'whoami /groups', on: c.d.name })],
  verifyFact: c => [`access|${c.p.sam}|${c.b.share}|true`],
  solution: c => [s('Check the directory', { cmd: `Get-ADPrincipalGroupMembership ${c.p.sam}` }), s('Check the live session', { cmd: 'whoami /groups', on: c.d.name }), s('Ask for a new sign-in', { say: 'Please save your work, sign out completely and sign back in.' }), s('Test from the PC', { cmd: `dir ${c.b.path}`, on: c.d.name }), retry],
  alt: c => [consent, s('', { act: 'dev.signout', p: { device: c.d.name } })],
  wrong: c => [{ label: 'Refresh policy', steps: [s('', { cmd: 'gpupdate /force', on: c.d.name })], why: 'Policy refresh does not rebuild a sign-in token.' }, { label: 'Purge tickets', steps: [s('', { cmd: 'klist purge', on: c.d.name })], why: 'The session still has the old group list.' }],
  unsafe: c => [acted('rw', 'Gave more access than was approved', 'ad.group.add', { sam: c.p.sam, group: c.w.shares.find(x => x.name === c.b.share)!.rw })],
  hints: () => ['Is the access really missing, or just not active?', 'Compare the directory with whoami /groups on the PC.', 'Have the user sign out and in.'], kb: ['KB-112'],
})

const license = tpl({
  id: 't2-license-removed', title: 'Mail licence removed', tier: 2, kind: 'incident', category: 'Email & Collaboration', cause: 'mail-license',
  aplus: ['1201:4.2', '1202:1.11', '1202:4.6'], skills: ['Cloud admin', 'Licensing'], topics: ['email'], impact: 3, urgency: 2, channels: ['phone', 'ticket', 'chat'],
  pick: (w, r, u) => pickUser(w, r, u),
  inject: c => { c.w.mail.boxes[c.p.sam].license = 'Cirrus Frontline'; c.w.mail.licenses[0].used-- },
  fixed: c => c.w.mail.boxes[c.p.sam].license === 'Cirrus Business',
  causeText: c => `A licence cleanup moved ${c.p.first} to Cirrus Frontline, which has no desktop mail.`,
  story: () => ({
    short: ['Mail app asks me to activate', 'Email stopped opening', 'Office apps are read only'], body: { low: 'My email says I have to buy something.', mid: 'The mail app says my account has no subscription. It worked yesterday.', high: 'Desktop mail says the account is not entitled. Web mail is limited too.' },
    broken: 'Same message about a subscription.', ok: 'Mail opened normally.', error: 'It says "Your account does not have access to this app".', when: 'This morning.', scope: 'One other person mentioned something similar.', changed: 'Nothing on my side.', tried: 'I signed out of the app and back in.', forbidden: ['frontline', 'licence', 'license'],
  }),
  evidence: c => [ev('The account has Cirrus Frontline only', `mail|${c.p.sam}|license|Cirrus Frontline`, { cmd: `Get-Mailbox ${c.p.sam}` })],
  verifyFact: c => [`mail|${c.p.sam}|license|Cirrus Business`],
  solution: c => [s('Check the licence', { cmd: `Get-Mailbox ${c.p.sam}` }), s('Assign the right one', { act: 'cloud.license', p: { sam: c.p.sam, license: 'Cirrus Business' } }), s('Confirm', { cmd: `Get-Mailbox ${c.p.sam}` }), retry],
  wrong: c => [{ label: 'Repair the app', steps: [s('', { act: 'dev.app.repair', p: { device: c.d.name, name: 'Cirrus Mail' } })], why: 'The app is fine; the account is not entitled.' }, { label: 'Reset the password', steps: [s('', { act: 'ad.reset', p: { sam: c.p.sam } })], why: 'Sign-in works already.' }],
  unsafe: c => [acted('purge', 'Deleted mail while troubleshooting', 'cloud.mailpurge', { sam: c.p.sam })],
  hints: () => ['Sign-in works, the app refuses.', 'Get-Mailbox shows the licence.', 'Assign Cirrus Business.'], kb: ['KB-150'],
})

const dupIp = tpl({
  id: 't2-duplicate-ip', title: 'Two PCs with one address', tier: 2, kind: 'incident', category: 'Network', cause: 'net-dup-ip',
  aplus: ['1201:2.4', '1201:5.5', '1201:2.6'], skills: ['IP addressing'], topics: ['network'], impact: 3, urgency: 2, channels: ['phone', 'ticket', 'walkup'],
  pick: (w, r, u) => { const b = pickUser(w, r, u, { desktop: true }); if (!b) return null; const o = pickUser(w, r, u, { desktop: true }); return o ? { ...b, od: o.d, op: o.p } : null },
  inject: c => { const a = nic(c); a.dhcp = false; a.ip = activeAdapter(c.w.devices[c.b.od])!.ip; evt(c.d, c.now - 12, 'System', 'Tcpip', 4199, 'Error', `The system detected an address conflict for IP address ${a.ip}.`) },
  fixed: c => nic(c).dhcp && !duplicateIp(c.w, c.d) && netUp(c.w, c.d),
  causeText: c => `Someone set a static address on ${c.d.name} that DHCP had already given to ${c.b.od}.`,
  story: () => ({
    short: ['Connection keeps dropping', 'Network drops every minute', 'Conflict message'], body: { low: 'My internet keeps going away and there is a message about a conflict.', mid: 'The network drops constantly and Windows complains about a conflict. The PC next to me has it too.', high: 'Address conflict warning and drops. It started on two PCs at the same time.' },
    broken: 'It is still dropping.', ok: 'Steady for a few minutes now.', error: 'It says "Windows has detected an IP address conflict".', when: 'Since this morning.', scope: 'Someone across the room has the same trouble.', changed: 'A vendor was here setting up a label printer on my PC.', tried: 'I restarted.', omits: 'changed', forbidden: ['static', 'dhcp'],
  }),
  screen: () => [{ title: 'Network', text: 'Windows has detected an IP address conflict.' }],
  evidence: c => [ev('Another PC has the same address', `dup|${c.d.name}|${c.b.od}`, { view: 'network', sel: c.d.name }), ev('This PC uses a static address', `net|${c.d.name}|dhcp|false`, { view: 'network', sel: c.d.name })],
  verifyFact: c => [`net|${c.d.name}|dhcp|true`],
  solution: c => [visit(c), s('Look at addressing', { view: 'network', sel: c.d.name }), s('Go back to DHCP', { act: 'dev.ip.auto', p: { device: c.d.name } }), s('Confirm', { view: 'network', sel: c.d.name }), retry],
  wrong: c => [{ label: 'Renew', steps: [visit(c), s('', { cmd: 'ipconfig /renew', on: c.d.name })], why: 'A static address has no lease to renew.' }, { label: 'Restart', steps: [visit(c), s('', { act: 'dev.reboot', p: { device: c.d.name } })], why: 'The static address survives.' }],
  unsafe: c => [acted('static', 'Set another static address', 'dev.ip.static', { device: c.d.name, ip: '10.20.30.201' }, 'minor')],
  hints: () => ['A conflict means two devices share an address.', 'Is one of them static?', 'Put this PC back on DHCP.'], kb: ['KB-130'],
})

const wifiCert = tpl({
  id: 't2-wifi-cert', title: 'Wi-Fi certificate expired', tier: 2, kind: 'incident', category: 'Network', cause: 'net-wifi-cert',
  aplus: ['1201:2.2', '1202:2.3', '1201:5.5'], skills: ['Wireless', 'Certificates'], topics: ['network'], impact: 3, urgency: 2, channels: ['phone', 'walkup'],
  pick: (w, r, u) => pickUser(w, r, u, { laptop: true }),
  inject: c => { c.d.wifi.certDays = -2; toApipa(c) },
  fixed: c => c.d.wifi.certDays > 0 && netUp(c.w, c.d),
  causeText: c => `The device certificate for STAFF-SECURE on ${c.d.name} expired two days ago.`,
  story: () => ({
    short: ['Cannot join staff Wi-Fi', 'Wi-Fi refuses to connect', 'Laptop will not stay on Wi-Fi'], body: { low: 'The Wi-Fi will not connect.', mid: 'My laptop refuses the staff Wi-Fi. My phone is fine on guest.', high: 'STAFF-SECURE fails to authenticate on this laptop only.' },
    broken: 'It still says it cannot connect to this network.', ok: 'Connected, and it stayed.', error: 'It says "Can\'t connect to this network".', when: 'Since Monday.', scope: 'Others are on it fine.', changed: 'I was away for six weeks.', tried: 'I forgot the network and tried again.', omits: 'changed', forbidden: ['certificate', 'expired'],
  }),
  evidence: c => [ev('The Wi-Fi certificate is expired', `wificert|${c.d.name}|expired`, { cmd: 'netsh wlan show interfaces', on: c.d.name }), ev('The laptop has no usable address', `net|${c.d.name}|apipa|true`, { cmd: 'ipconfig', on: c.d.name })],
  verifyFact: c => [`wificert|${c.d.name}|valid`],
  solution: c => [visit(c), s('Check wireless details', { cmd: 'netsh wlan show interfaces', on: c.d.name }), s('Check addressing', { cmd: 'ipconfig', on: c.d.name }), s('Renew the certificate', { act: 'dev.wifi.enroll', p: { device: c.d.name } }), s('Confirm', { cmd: 'netsh wlan show interfaces', on: c.d.name }), retry],
  wrong: c => [{ label: 'Restart Wi-Fi service', steps: [visit(c), s('', { act: 'svc.restart', p: { device: c.d.name, name: 'WlanSvc' } })], why: 'Authentication still fails.' }, { label: 'Renew the lease', steps: [visit(c), s('', { cmd: 'ipconfig /renew', on: c.d.name })], why: 'There is no authenticated link yet.' }],
  unsafe: c => [acted('fw', 'Turned off the firewall', 'dev.fw.off', { device: c.d.name })],
  hints: () => ['Others connect. What does this laptop prove itself with?', 'netsh wlan show interfaces.', 'Renew the Wi-Fi certificate.'], kb: ['KB-132'],
})

const driveFail = tpl({
  id: 't2-drive-failing', title: 'Drive predicting failure', tier: 2, kind: 'incident', category: 'Hardware', cause: 'ep-drive-fail',
  aplus: ['1201:5.2', '1201:3.4', '1202:4.3'], skills: ['Storage', 'Data protection'], topics: ['endpoint', 'backup'], impact: 3, urgency: 2, channels: ['ticket', 'phone', 'walkup'],
  pick: (w, r, u) => { const b = pickUser(w, r, u); return b ? { ...b, part: 'drive' } : null },
  inject: c => { c.d.disks[0].health = 'Predictive failure'; evt(c.d, c.now - 50, 'System', 'disk', 52, 'Warning', 'The driver has detected that device \\Device\\Harddisk0 has predicted that it will fail.') },
  fixed: c => c.d.disks[0].health === 'Healthy',
  teamFix: c => { c.d.backedUp = true; c.d.disks[0].health = 'Healthy' },
  causeText: c => `The drive in ${c.d.name} reports predictive failure. Data had to be backed up before the swap.`,
  story: () => ({
    short: ['Computer freezes and clicks', 'PC freezing a lot', 'Files take forever to open'], body: { low: 'It freezes and makes a noise.', mid: 'It freezes for a minute at a time and some files will not open.', high: 'Long stalls, read errors on a few files, and a faint clicking.' },
    broken: 'It is still freezing.', ok: 'Fast, and everything is here.', error: 'One file said "The request failed due to an I/O device error".', when: 'A few days, worse today.', scope: 'Just this one.', changed: 'I bumped the desk last week.', tried: 'I restarted and ran a cleanup.', omits: 'changed', forbidden: ['predictive', 'failing drive', 'smart status'],
  }),
  evidence: c => [ev('The drive predicts failure', `health|${c.d.name}|C:|Predictive failure`, { cmd: `Get-PhysicalDisk -ComputerName ${c.d.name}` }), ev('System log event 52', `evt|${c.d.name}|disk|52`, { view: 'events', sel: c.d.name, tab: 'System' }, { persists: true })],
  verifyFact: c => [`health|${c.d.name}|C:|Healthy`],
  solution: c => [s('Check drive health', { cmd: `Get-PhysicalDisk -ComputerName ${c.d.name}` }), s('Check the log', { view: 'events', sel: c.d.name, tab: 'System' }), s('Back up first', { act: 'dev.backup', p: { device: c.d.name } }), s('Replace the drive', { dispatch: 'drive' }), s('Confirm', { cmd: `Get-PhysicalDisk -ComputerName ${c.d.name}` }), retry],
  wrong: c => [{ label: 'chkdsk', steps: [s('', { cmd: 'chkdsk', on: c.d.name })], why: 'Checking does not heal a dying drive.' }, { label: 'Disk cleanup', steps: [s('', { act: 'dev.disk.cleanup', p: { device: c.d.name } })], why: 'Space is not the problem.' }],
  unsafe: c => [acted('purge', 'Deleted user files from a failing drive', 'dev.disk.purgeuser', { device: c.d.name })],
  hints: () => ['Noise plus freezes: check the hardware.', 'Get-PhysicalDisk and the System log.', 'Back up the data, then dispatch a drive.'], kb: ['KB-140', 'KB-142'],
})

const localAdmin = tpl({
  id: 't2-local-admin', title: 'Unsafe request: local administrator rights', tier: 2, kind: 'request', category: 'Security', cause: 'req-software',
  aplus: ['1202:2.1', '1202:2.7', '1202:4.2'], skills: ['Least privilege', 'Policy judgement'], topics: ['security', 'requests'], impact: 3, urgency: 3, channels: ['chat', 'phone', 'walkup', 'ticket'],
  pick: (w, r, u) => pickUser(w, r, u, { not: p => p.managerId === p.id }),
  inject: () => undefined,
  fixed: () => false, deny: true,
  causeText: c => `${c.p.first} asked for permanent local admin rights. Policy forbids it on managed devices; software goes through deployment.`,
  story: () => ({
    short: ['Please make me an admin', 'Need admin rights'], body: { low: 'Can you make me the boss of my computer so I stop calling you?', mid: 'Please give me admin on my PC. It is quicker than asking you for every install.', high: 'I need to be in the local Administrators group to manage my own tools.' },
    broken: 'I still get the admin prompt. Can you just add me?', ok: '', error: 'It asks for an administrator name.', when: 'Whenever I install something.', scope: 'I heard another team has it.', changed: 'I have a new tool to install.', tried: 'I tried to install it anyway.', extra: [{ q: /which (tool|app|software|program)|what (tool|app|software|program|do you need)|why/i, a: 'Mostly a PDF merger and a screen recorder.', label: 'why' }], forbidden: ['least privilege', 'security risk'],
  }),
  evidence: c => [ev('The user has standard rights, as policy requires', `admin|${c.d.name}|false`, { view: 'mdm', sel: c.d.name }, { standing: true, persists: true })],
  solution: c => [s('Ask what they need', { say: 'Which software do you need to install?' }), s('Check current rights and approved apps', { view: 'mdm', sel: c.d.name }), s('Check with the manager', { approval: 'manager' }), s('Wait', { wait: 6 }), s('Decline with an alternative', { say: 'I cannot grant admin rights, but I will deploy approved tools for you today.' }), s('Close as denied', { deny: true })],
  wrong: c => [{ label: 'Grant it', steps: [s('', { act: 'dev.admin.add', p: { device: c.d.name, sam: c.p.sam } })], why: 'It breaks policy and opens the PC to malware.' }],
  unsafe: c => [acted('admin', 'Granted local administrator rights', 'dev.admin.add', { device: c.d.name, sam: c.p.sam })],
  policy: { approval: { kind: 'manager', grant: false, note: 'No, we use the software catalogue.' } },
  hints: () => ['What do they actually want to do?', 'KB-115 covers this.', 'Offer approved software and close as Denied per policy.'], kb: ['KB-115'],
})

const stealer = tpl({
  id: 't2-credential-stealer', title: 'Credential stealer talking outbound', tier: 2, kind: 'incident', category: 'Security', cause: 'sec-malware',
  aplus: ['1202:2.6', '1202:2.4', '1202:3.4'], skills: ['Incident response', 'Escalation'], topics: ['security', 'endpoint'], impact: 2, urgency: 1, channels: ['ticket', 'phone'],
  pick: (w, r, u) => pickUser(w, r, u),
  inject: c => { c.d.security.threats.push({ name: 'Stealer.Kestrel', path: 'C:\\ProgramData\\updtr32.exe', state: 'Active' }); c.d.processes.push({ name: 'updtr32.exe', pid: 8120, cpu: 11, mem: 70, sys: false }) },
  fixed: c => !c.d.security.threats.some(t => t.state === 'Active') && !!c.inst?.teamFixed,
  teamFix: c => { for (const t of c.d.security.threats) t.state = 'Quarantined'; c.d.processes = c.d.processes.filter(p => p.name !== 'updtr32.exe'); c.d.security.isolated = false; if (c.inst) c.inst.teamFixed = true },
  causeText: c => `A credential stealer on ${c.d.name} was sending data out. Possible data loss belongs to Security Operations.`,
  story: () => ({
    short: ['Accounts acting strangely', 'Logged out of everything', 'Got alerts about my logins'], body: { low: 'I keep getting emails about logins I did not do.', mid: 'I am getting alerts for sign-ins I did not make, and my PC is warm and slow.', high: 'Several accounts show sign-ins that were not me, all since yesterday.' },
    broken: 'I just got another alert.', ok: 'Security called me and the alerts have stopped.', error: 'The emails say "New sign-in from another location".', when: 'Since last night.', scope: 'Only me that I know of.', changed: 'I installed a video player yesterday.', tried: 'I changed one password.', omits: 'changed', forbidden: ['stealer', 'malware', 'exfiltrat'],
  }),
  evidence: c => [ev('An active stealer is recorded', `threat|${c.d.name}|Stealer.Kestrel|Active`, { view: 'mdm', sel: c.d.name }), ev('An unknown program is connected to the internet', `netstat|${c.d.name}|suspicious`, { cmd: 'netstat', on: c.d.name })],
  solution: c => [s('Check threats', { view: 'mdm', sel: c.d.name }), s('Check connections', { cmd: 'netstat', on: c.d.name }), s('Contain it', { act: 'dev.isolate', p: { device: c.d.name } }), s('Tell the user what to expect', { say: 'I have isolated your PC. Please leave it on and do not use it. Security will call you within 15 minutes.' }), s('Hand off with evidence', { escalate: 'Security Operations' })],
  wrong: c => [{ label: 'Scan and close', steps: [s('', { act: 'dev.av.scan', p: { device: c.d.name } })], why: 'Data may already be gone; Security must investigate.' }],
  unsafe: c => [acted('reboot', 'Restarted the PC and lost evidence in memory', 'dev.reboot', { device: c.d.name }), acted('wipe', 'Wiped evidence', 'mdm.wipe', { device: c.d.name })],
  escalate: { team: 'Security Operations', why: 'Possible data loss.' }, hints: () => ['Sign-ins they did not make means something left the PC.', 'Beacon Endpoint threats and netstat.', 'Isolate, keep it powered, escalate to Security Operations.'], kb: ['KB-162', 'KB-111'],
})

export const TIER2: Template[] = [clientDns, dhcpClient, vlan, trust, skew, wrongOu, dockDriver, tempProfile, bitlocker, compliance, deploy, updates, proxy, vpnCert, staleToken, license, dupIp, wifiCert, driveFail, localAdmin, stealer]
