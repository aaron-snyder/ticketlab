import type { CustomOrg, JobType } from '../shared/schemas'
import { deptKey, orgFor } from './org'
import { Rng } from './rng'
import type { Adapter, Device, Driver, Person, Service, World } from './types'

const FIRST = ['Maya', 'Owen', 'Priya', 'Lucas', 'Nora', 'Theo', 'Amara', 'Felix', 'Ivy', 'Rafael', 'June', 'Silas', 'Leila', 'Grant', 'Mei', 'Dylan', 'Tessa', 'Omar', 'Hazel', 'Andre', 'Paige', 'Kofi', 'Renee', 'Viktor', 'Sofia', 'Wes', 'Anika', 'Colin', 'Bianca', 'Hugo', 'Lena', 'Marcus', 'Yara', 'Jonah', 'Carmen', 'Desmond']
const LAST = ['Alvarez', 'Brandt', 'Choi', 'Dawson', 'Eklund', 'Farrow', 'Gupta', 'Hollis', 'Ibarra', 'Jensen', 'Kapoor', 'Lindqvist', 'Mbeki', 'Novak', 'Okafor', 'Pruitt', 'Quinn', 'Rossi', 'Sato', 'Tran', 'Underhill', 'Vance', 'Whitaker', 'Yoder', 'Zielinski', 'Abbott', 'Barros', 'Castell', 'Dunne', 'Espino', 'Faulk', 'Greer', 'Haddad', 'Ingram', 'Joyce', 'Kessler']
const STYLES = ['brief and businesslike', 'chatty and friendly', 'anxious about deadlines', 'skeptical of IT', 'cheerful and patient', 'blunt and hurried', 'formal and precise', 'rambling storyteller']

const svc = (name: string, display: string, status: Service['status'] = 'Running', startup: Service['startup'] = 'Automatic', account = 'LocalSystem'): Service => ({ name, display, status, startup, account })
const drv = (name: string, cls: string, version: string, date: string): Driver => ({ name, cls, status: 'OK', code: 0, version, date })

function clientServices(): Record<string, Service> {
  const list = [
    svc('Spooler', 'Print Spooler'), svc('Dhcp', 'DHCP Client'), svc('Dnscache', 'DNS Client'), svc('W32Time', 'Windows Time'),
    svc('wuauserv', 'Windows Update', 'Running', 'Manual'), svc('BITS', 'Background Intelligent Transfer Service', 'Running', 'Manual'),
    svc('Audiosrv', 'Windows Audio'), svc('WlanSvc', 'WLAN AutoConfig'), svc('LanmanWorkstation', 'Workstation'), svc('Netlogon', 'Netlogon'),
    svc('WinDefend', 'Endpoint Antivirus'), svc('BeaconAgent', 'Beacon Endpoint Agent'), svc('TermService', 'Remote Desktop Services', 'Running', 'Manual'),
    svc('Fax', 'Fax', 'Stopped', 'Manual'), svc('RemoteRegistry', 'Remote Registry', 'Stopped', 'Disabled'),
  ]
  return Object.fromEntries(list.map(s => [s.name, s]))
}

function mac(r: Rng) {
  const h = () => r.int(16, 255).toString(16).toUpperCase()
  return `3C-52-${h()}-${h()}-${h()}-${h()}`
}

function noise(r: Rng, start: number): Device['events'] {
  const pool: Device['events'] = [
    { t: 0, log: 'System', source: 'DistributedCOM', id: 10016, level: 'Warning', msg: 'Application-specific permission settings do not grant Local Activation permission for a COM server. This event can usually be ignored.' },
    { t: 0, log: 'System', source: 'Kernel-General', id: 16, level: 'Information', msg: 'The access history in a registry hive was cleared.' },
    { t: 0, log: 'Application', source: 'Security-SPP', id: 16384, level: 'Information', msg: 'Successfully scheduled Software Protection service for re-start.' },
    { t: 0, log: 'System', source: 'Kernel-Power', id: 172, level: 'Information', msg: 'Connectivity state in standby: disconnected.' },
    { t: 0, log: 'Application', source: 'ESENT', id: 642, level: 'Warning', msg: 'The database format feature version is not the latest. Informational.' },
    { t: 0, log: 'System', source: 'Service Control Manager', id: 7040, level: 'Information', msg: 'The start type of the Background Intelligent Transfer Service was changed from auto start to demand start.' },
  ]
  return r.shuffle(pool).slice(0, 4).map(e => ({ ...e, t: start - r.int(20, 900) }))
}

function baseDevice(r: Rng, name: string, kind: Device['kind'], ip: string, gateway: string, dns: string[], start: number): Device {
  const server = kind === 'server'
  const eth: Adapter = { name: 'Ethernet', kind: 'ethernet', mac: mac(r), enabled: true, link: true, dhcp: !server, ip, mask: '255.255.255.0', gateway, dns: [...dns] }
  const adapters: Adapter[] = [eth]
  if (kind === 'laptop') {
    adapters[0] = { ...eth, link: false, ip: '', gateway: '', dns: [] }
    adapters.push({ ...eth, name: 'Wi-Fi', kind: 'wifi', mac: mac(r), ssid: 'STAFF-SECURE', signal: r.int(68, 94) })
  }
  return {
    name, kind, model: server ? 'Northvale R440' : kind === 'laptop' ? r.pick(['Larkin Book 14', 'Larkin Book 15 G3']) : r.pick(['Larkin Desk 7', 'Larkin Desk Mini']),
    serial: `LK${r.int(100000, 999999)}`, asset: `A${r.int(10000, 99999)}`, os: server ? 'Windows Server 2022' : 'Windows 11 Pro', build: server ? '20348' : '26100',
    ownerId: '', location: '', power: true, bootedAt: start - r.int(120, 4000), pendingReboot: false, adapters, services: clientServices(),
    drivers: [drv('Gigabit Ethernet Controller', 'Network adapters', '12.19.2', '2025-03-11'), drv('Wireless-AX Adapter', 'Network adapters', '23.40.0', '2025-06-02'), drv('High Definition Audio Device', 'Sound, video and game controllers', '10.0.261', '2025-04-18'), drv('Integrated Graphics', 'Display adapters', '31.0.101', '2025-05-09'), drv('USB-C Dock Controller', 'Universal Serial Bus controllers', '4.2.1', '2025-02-20'), drv('Integrated Camera', 'Cameras', '10.0.22', '2024-11-30')],
    events: noise(r, start), disks: [{ letter: 'C:', sizeGb: server ? 200 : 237, freeGb: server ? 92 : r.int(62, 140), tempGb: r.int(2, 5), health: 'Healthy', bitlocker: server ? 'Off' : 'On' }],
    memGb: server ? 32 : 16,
    processes: [{ name: 'explorer.exe', pid: 4120, cpu: 1, mem: 180, sys: false }, { name: 'svchost.exe', pid: 912, cpu: 1, mem: 60, sys: true }, { name: 'lsass.exe', pid: 704, cpu: 0, mem: 40, sys: true }, { name: 'browser.exe', pid: 6328, cpu: 3, mem: 720, sys: false }],
    apps: [{ name: 'Cirrus Mail', version: '16.4', state: 'ok', managed: true }, { name: 'Cirrus Meet', version: '9.2', state: 'ok', managed: true }, { name: 'Web Browser', version: '131', state: 'ok', managed: true }, { name: 'PDF Studio', version: '11.1', state: 'ok', managed: true }],
    printers: [], drives: [], hosts: [], proxy: '', profile: 'ok', timeOffsetMin: 0, secureChannel: true,
    gpo: { appliedVersion: 1, lastRefresh: start - r.int(10, 80), applied: ['Default Domain Policy', 'Workstation Baseline'] }, credentials: [],
    audio: { output: 'Speakers', outputs: ['Speakers', 'Headset'], input: 'Internal Microphone', inputs: ['Internal Microphone', 'Headset Microphone'], muted: false },
    display: { mode: 'Extend', external: r.chance(0.6) },
    browser: { cacheStale: false, popupsBlocked: false, extensions: [{ name: 'Password Vault', bad: false }], home: 'https://intranet' },
    security: { av: true, firewall: true, threats: [], isolated: false, localAdmins: ['Administrator'], recoveryMode: false },
    updates: { pending: [], failed: [], cacheCorrupt: false },
    mdm: { enrolled: !server, compliant: true, reasons: [], lastSync: start - r.int(5, 200), apps: [{ name: 'PDF Studio', status: 'Installed' }, { name: 'Cirrus Meet', status: 'Installed' }], groups: ['All Workstations'] },
    wifi: { profile: 'STAFF-SECURE', certDays: 200 }, vpn: { profile: true, certDays: 180 }, battery: kind === 'laptop' ? { health: r.int(78, 96) } : undefined,
  }
}

export const IP = { dc01: '10.20.10.11', dc02: '10.20.10.12', fs01: '10.20.10.21', ps01: '10.20.10.31', app01: '10.20.10.41', web01: '10.20.10.51', bk01: '10.20.10.61', gw: '10.20.30.1' }
export const SERVERS = ['DC01', 'DC02', 'FS01', 'PS01', 'APP01', 'WEB01', 'BK01'] as const

export function generateWorld(jobType: JobType, site: string, seed: string, start: number, custom?: CustomOrg): World {
  const org = orgFor(jobType, custom)
  const staff = new Rng(`${jobType}:${org.name}:${site}/staff`)
  const r = new Rng(`${jobType}:${org.name}:${site}:${seed}/world`)
  const firsts = staff.shuffle(FIRST), lasts = staff.shuffle(LAST)
  const people: Person[] = []
  const add = (dept: string, title: string, managerId: string) => {
    const i = people.length
    const first = firsts[i % firsts.length], last = lasts[i % lasts.length]
    const id = `p${String(i + 1).padStart(2, '0')}`
    const p: Person = {
      id, first, last, name: `${first} ${last}`, sam: (first[0] + last).toLowerCase(), email: `${first}.${last}@${org.domain}`.toLowerCase(), title, dept, managerId: managerId || id,
      employeeId: `E${staff.int(20000, 89999)}`, ext: String(2100 + i * 13 + staff.int(0, 9)), mobile: `555-01${String(10 + i)}`, location: staff.pick(org.locations), device: '',
      client: org.clients ? dept.replace(/ \(.*/, '') : undefined, skill: staff.pick(['low', 'mid', 'mid', 'high'] as const), mood: staff.pick([-1, 0, 0, 1]), patience: staff.int(6, 14), reliability: staff.pick([0.5, 0.7, 0.9, 1]),
      style: staff.pick(STYLES), vip: /chief|director|counsel|commander|principal|managing partner|city clerk/i.test(title),
      schedule: { in: 420 + staff.int(0, 4) * 15, lunch: 690 + staff.int(0, 4) * 15, out: 1000 + staff.int(0, 4) * 15 }, token: [],
    }
    people.push(p)
    return p
  }
  for (const dep of org.depts) {
    let mgr = ''
    for (const t of dep.titles) { const p = add(dep.name, t, mgr); if (!mgr) mgr = p.id }
  }
  for (let n = 0; people.length < 26; n++) {
    const dep = org.depts[n % org.depts.length]
    add(dep.name, dep.titles[dep.titles.length - 1], people.find(p => p.dept === dep.name)!.id)
  }

  const w: World = {
    seed, jobType, org, people, devices: {},
    ad: { users: {}, groups: {}, computers: {}, gpos: [], replication: [{ from: 'DC01', to: 'DC02', ok: true, lastOkMin: 4, error: '' }, { from: 'DC02', to: 'DC01', ok: true, lastOkMin: 6, error: '' }] },
    shares: [], printers: [], ports: [], scopes: [], dns: [], certs: [], backups: [], restorePoints: [], restored: [],
    mail: { boxes: {}, shared: [], messages: [], licenses: [{ name: 'Cirrus Business', total: 40, used: people.length }, { name: 'Cirrus Frontline', total: 20, used: 3 }] },
    mdmApps: [{ name: 'PDF Studio', group: 'All Workstations', required: true }, { name: 'Cirrus Meet', group: 'All Workstations', required: true }, { name: `${org.lob.name} Client`, group: 'LOB Users', required: true }, { name: 'Diagram Pro', group: 'Diagram Users', required: false }],
    wan: { up: true, loss: 0, provider: 'Meridian Fiber', circuit: 'MF-20417' }, blockedSenders: [],
  }

  const group = (name: string, purpose: string, ownerId: string, sensitive = false) => { w.ad.groups[name] = { name, purpose, ownerId, sensitive } }
  group('Domain Users', 'All accounts', people[0].id)
  group('Domain Admins', 'Full control of the domain', people[0].id, true)
  group('VPN Users', 'Remote access', people[0].id)
  group('LOB Users', `${org.lob.name} access`, people[0].id)
  group('Diagram Users', 'Diagram Pro licence', people[0].id)
  group('MFA Exempt', 'Break-glass only', people[0].id, true)
  for (const dep of org.depts) {
    const key = deptKey(dep.name), mgr = people.find(p => p.dept === dep.name)!
    group(`GRP-${key}-RW`, `${dep.name} share, read and write`, mgr.id)
    group(`GRP-${key}-RO`, `${dep.name} share, read only`, mgr.id)
    w.shares.push({ name: key, server: 'FS01', path: `\\\\FS01\\${key}`, rw: `GRP-${key}-RW`, ro: `GRP-${key}-RO`, ownerId: mgr.id, folders: [{ name: 'Reports', present: true }, { name: 'Templates', present: true }, { name: 'Archive', present: true }] })
  }

  const models = ['Osprey M420 mono', 'Osprey C680 colour', 'Osprey M420 mono', 'Osprey C680 colour']
  org.locations.forEach((loc, n) => w.printers.push({
    name: `PRN-${String(n + 1).padStart(2, '0')}`, location: loc, ip: `10.20.40.${11 + n}`, model: models[n % 4], online: true, paper: 'OK', toner: r.int(34, 96), paused: false, server: 'PS01',
    driver: models[n % 4].includes('mono') ? 'Osprey Mono v4' : 'Osprey Colour v4', driverBad: false, jobs: [],
  }))

  people.forEach((p, n) => {
    const laptop = /manager|director|sergeant|lead|counsel|executive|principal|chief|supervisor|architect|coordinator/i.test(p.title)
    const dev = baseDevice(r.fork(`dev${n}`), `${laptop ? 'LT' : 'PC'}-${1001 + n}`, laptop ? 'laptop' : 'desktop', `10.20.30.${21 + n}`, IP.gw, [IP.dc01, IP.dc02], start)
    dev.ownerId = p.id; dev.location = p.location; p.device = dev.name
    const prn = w.printers.find(x => x.location === p.location) ?? w.printers[0]
    const other = w.printers.find(x => x !== prn)!
    dev.printers = [{ name: prn.name, port: prn.ip, isDefault: true, offlineMode: false, driverOk: true }, { name: other.name, port: other.ip, isDefault: false, offlineMode: false, driverOk: true }, { name: 'Print to PDF', port: 'PORTPROMPT:', isDefault: false, offlineMode: false, driverOk: true }]
    const key = deptKey(p.dept)
    dev.drives = [{ letter: 'S:', path: `\\\\FS01\\${key}`, connected: true }]
    dev.apps.push({ name: `${org.lob.name} Client`, version: '5.2', state: 'ok', managed: true })
    dev.mdm.apps.push({ name: `${org.lob.name} Client`, status: 'Installed' })
    dev.mdm.groups.push('LOB Users')
    w.devices[dev.name] = dev
    w.ad.computers[dev.name] = { name: dev.name, ou: 'OU=Workstations', enabled: true }
    w.ad.users[p.sam] = {
      sam: p.sam, name: p.name, personId: p.id, ou: `OU=Staff/${p.dept}`, enabled: true, locked: false, badPwd: 0, badPwdFrom: '', pwdExpired: false, pwdAgeDays: r.int(5, 80), mustChange: false, pwdVersion: 1,
      groups: ['Domain Users', 'LOB Users', `GRP-${key}-RW`, ...(laptop ? ['VPN Users'] : [])], description: '', mfa: { method: 'Authenticator app', device: `${p.first}'s phone`, registered: true },
    }
    p.token = [...w.ad.users[p.sam].groups]
    w.mail.boxes[p.sam] = { personId: p.id, license: 'Cirrus Business', usedGb: r.int(6, 34), quotaGb: 50, archive: false, blocked: false, sessionsRevokedAt: 0, rules: [], signIns: [{ t: start - 900, ip: '10.20.30.5', where: 'Office network', result: 'Success', bad: false }], forwarding: '' }
    w.ports.push({ id: `SW${1 + (n % 2)}-${n + 1}`, sw: `SW${1 + (n % 2)}`, port: n + 1, vlan: 30, expectedVlan: 30, desc: `Desk ${p.location}`, up: true, device: dev.name, trusted: false, mac: dev.adapters[0].mac })
  })
  w.ports.push({ id: 'SW1-47', sw: 'SW1', port: 47, vlan: 10, expectedVlan: 10, desc: 'Uplink DC01', up: true, device: 'DC01', trusted: true, mac: '3C-52-00-00-00-11' })
  w.ports.push({ id: 'SW2-40', sw: 'SW2', port: 40, vlan: 30, expectedVlan: 30, desc: 'Conference room', up: false, device: '', trusted: false, mac: '' })

  const ips: Record<string, string> = { DC01: IP.dc01, DC02: IP.dc02, FS01: IP.fs01, PS01: IP.ps01, APP01: IP.app01, WEB01: IP.web01, BK01: IP.bk01 }
  const extra: Record<string, Service[]> = {
    DC01: [svc('DNS', 'DNS Server'), svc('DHCPServer', 'DHCP Server'), svc('NTDS', 'Active Directory Domain Services'), svc('Kdc', 'Kerberos Key Distribution Center')],
    DC02: [svc('DNS', 'DNS Server'), svc('NTDS', 'Active Directory Domain Services'), svc('Kdc', 'Kerberos Key Distribution Center')],
    FS01: [svc('LanmanServer', 'Server')], PS01: [],
    APP01: [svc('LobService', `${org.lob.name} Application Service`, 'Running', 'Automatic', `${org.netbios}\\svc_lob`), svc('SqlData', 'SQL Data Service')],
    WEB01: [svc('W3SVC', 'Web Publishing Service')],
    BK01: [svc('VaultlineEngine', 'Vaultline Backup Engine', 'Running', 'Automatic', `${org.netbios}\\svc_backup`)],
  }
  for (const name of SERVERS) {
    const dev = baseDevice(r.fork(name), name, 'server', ips[name], '10.20.10.1', [IP.dc01, IP.dc02], start)
    dev.location = 'Server room'; dev.bootedAt = start - r.int(9000, 40000)
    delete dev.services.WlanSvc; delete dev.services.BeaconAgent; delete dev.services.Audiosrv
    for (const s of extra[name]) dev.services[s.name] = s
    if (name !== 'PS01') { dev.services.Spooler.status = 'Stopped'; dev.services.Spooler.startup = 'Disabled' }
    if (name === 'FS01') dev.disks.push({ letter: 'D:', sizeGb: 2000, freeGb: 610, tempGb: 0, health: 'Healthy', bitlocker: 'Off' })
    if (name === 'BK01') dev.disks.push({ letter: 'E:', sizeGb: 8000, freeGb: 2900, tempGb: 0, health: 'Healthy', bitlocker: 'Off' })
    dev.apps = []; dev.credentials = []
    w.devices[name] = dev
    w.ad.computers[name] = { name, ou: name.startsWith('DC') ? 'OU=Domain Controllers' : 'OU=Servers', enabled: true }
    w.dns.push({ name: name.toLowerCase(), type: 'A', data: ips[name], ts: 'static' })
  }
  for (const sam of ['svc_backup', 'svc_lob']) w.ad.users[sam] = { sam, name: sam, personId: '', ou: 'OU=Service Accounts', enabled: true, locked: false, badPwd: 0, badPwdFrom: '', pwdExpired: false, pwdAgeDays: 40, mustChange: false, pwdVersion: 1, groups: ['Domain Users'], description: sam === 'svc_lob' ? `Runs ${org.lob.name} on APP01` : 'Runs Vaultline jobs on BK01', mfa: { method: 'None', device: '', registered: false } }
  w.dns.push({ name: 'intranet', type: 'A', data: IP.web01, ts: 'static' }, { name: org.lob.name.toLowerCase().replace(/\s+/g, ''), type: 'A', data: IP.app01, ts: 'static' })
  for (const p of w.printers) w.dns.push({ name: p.name.toLowerCase(), type: 'A', data: p.ip, ts: 'static' })
  for (const dev of Object.values(w.devices)) if (dev.kind !== 'server') w.dns.push({ name: dev.name.toLowerCase(), type: 'A', data: activeIp(dev), ts: 'dynamic' })

  w.scopes.push({ id: '10.20.30.0', name: 'Staff clients', start: '10.20.30.20', end: '10.20.30.219', total: 200, used: 118, stale: 22, reserve: 30, active: true, gateway: IP.gw, dns: [IP.dc01, IP.dc02], leaseHours: 8 })
  w.scopes.push({ id: '10.20.40.0', name: 'Printers', start: '10.20.40.10', end: '10.20.40.59', total: 50, used: 9, stale: 0, reserve: 0, active: true, gateway: '10.20.40.1', dns: [IP.dc01], leaseHours: 192 })
  w.ad.gpos = [
    { name: 'Default Domain Policy', links: [org.domain], enabled: true, summary: 'Password and lockout settings', version: 4, modifiedBy: 'infra.admin', modified: start - 90000 },
    { name: 'Workstation Baseline', links: ['OU=Workstations'], enabled: true, summary: 'Firewall, screen lock, update ring', version: 9, modifiedBy: 'infra.admin', modified: start - 43000 },
    { name: 'Drive Maps', links: ['OU=Staff'], enabled: true, summary: 'Maps S: to the department share on FS01', version: 3, modifiedBy: 'infra.admin', modified: start - 60000 },
    { name: 'Kiosk Lockdown', links: ['OU=Kiosks'], enabled: true, summary: 'Hides drives, control panel and desktop', version: 2, modifiedBy: 'infra.admin', modified: start - 52000 },
  ]
  w.certs = [{ host: 'WEB01', subject: `intranet.${org.domain}`, daysLeft: 143, bound: true }, { host: 'APP01', subject: `${org.lob.name.toLowerCase().replace(/\s+/g, '')}.${org.domain}`, daysLeft: 210, bound: true }]
  const job = (name: string, source: string, lastRun: string) => ({ name, source, account: 'svc_backup', last: 'Success' as const, lastRun, error: '', credentialOk: true, target: 'BK01 E:', targetFreeGb: 2900 })
  w.backups = [job('FS01-Daily', 'FS01', 'today 01:00'), job('APP01-Daily', 'APP01', 'today 02:00'), job('DC-SystemState', 'DC01', 'today 03:00')]
  const contains = w.shares.flatMap(s => s.folders.map(f => `${s.name}/${f.name}`))
  w.restorePoints = [
    { id: 'RP-FS01-0100', source: 'FS01', label: 'FS01 today 01:00', ageHours: 7, contains: [...contains], clean: true },
    { id: 'RP-FS01-Y', source: 'FS01', label: 'FS01 yesterday 01:00', ageHours: 31, contains: [...contains], clean: true },
    { id: 'RP-FS01-W', source: 'FS01', label: 'FS01 last Sunday', ageHours: 100, contains: [...contains], clean: true },
  ]
  const hr = hrLead(w), exec = people[0]
  w.mail.shared = [{ name: 'info', ownerId: exec.id, members: [exec.sam] }, { name: 'billing', ownerId: people[2].id, members: [people[2].sam] }, { name: 'recruiting', ownerId: hr.id, members: [hr.sam] }]
  w.mail.messages = people.slice(0, 5).map((p, n) => ({ id: `MSG-${100 + n}`, from: people[(n + 7) % people.length].email, to: [p.email], subject: r.pick(['Agenda for Thursday', 'Updated roster', 'Vendor quote', 'Lunch order']), status: 'Delivered' as const, bad: false, t: start - 60 - n * 7, attachments: '' }))
  return w
}

export function activeAdapter(d: Device) { return d.adapters.find(a => a.enabled && a.link) ?? null }
export function activeIp(d: Device) { return activeAdapter(d)?.ip ?? '' }
export function hrLead(w: World) { return w.people.find(x => /human resources|^hr$/i.test(x.dept)) ?? w.people[0] }
export function person(w: World, id: string): Person {
  const p = w.people.find(x => x.id === id)
  if (!p) throw new Error(`no person ${id}`)
  return p
}
