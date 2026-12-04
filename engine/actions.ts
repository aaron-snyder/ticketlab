import type { Tier } from '../shared/schemas'
import { isServer, leaseFor, manageable } from './checks'
import type { AdUser, Device, Person, Printer, ShiftState, Ticket, World } from './types'
import { activeAdapter, person } from './world'

export type Params = Record<string, string | number | boolean>
export class ActError extends Error {}

export interface ActCtx {
  s: ShiftState; w: World; now: number
  warn: (text: string, sev: 'minor' | 'major', key: string, points: number) => void
}
export interface Action {
  label: string
  /** Minimum tier. A function can require more for servers. */
  tier: Tier | ((w: World, p: Params) => Tier)
  /** Needs an approved change record. */
  change?: (w: World, p: Params) => boolean
  /** Device that must be reachable (or worked on in person). */
  on?: (p: Params) => string
  run: (c: ActCtx, p: Params) => string
}

const str = (p: Params, k: string) => {
  const v = p[k]
  if (v === undefined || v === '') throw new ActError(`Missing value: ${k}`)
  return String(v)
}
const dev = (w: World, p: Params, k = 'device'): Device => {
  const n = str(p, k).toUpperCase()
  if (!Object.hasOwn(w.devices, n)) throw new ActError(`Cannot find a computer named "${str(p, k)}".`)
  return w.devices[n]
}
export const findUser = (w: World, sam: string): AdUser => {
  const k = sam.toLowerCase()
  if (!Object.hasOwn(w.ad.users, k)) throw new ActError(`Cannot find an object with identity: '${sam}'.`)
  return w.ad.users[k]
}
const usr = (w: World, p: Params) => findUser(w, str(p, 'sam'))
const prn = (w: World, p: Params): Printer => {
  const x = w.printers.find(q => q.name.toLowerCase() === str(p, 'printer').toLowerCase())
  if (!x) throw new ActError(`The specified printer "${str(p, 'printer')}" was not found.`)
  return x
}
const box = (w: World, p: Params) => {
  const sam = usr(w, p).sam
  const b = w.mail.boxes[sam]
  if (!b) throw new ActError(`${sam} has no mailbox.`)
  return b
}
const srvTier = (w: World, p: Params): Tier => (isServer(dev(w, p)) ? 3 : 1)
const onDev = (p: Params) => str(p, 'device')
const isSrv = (w: World, p: Params) => isServer(dev(w, p))

export function ticketsFor(s: ShiftState, personId: string): Ticket[] { return s.tickets.filter(t => t.personId === personId && t.role !== 'child') }
const open = (t: Ticket) => t.state !== 'closed'

export function identityOk(s: ShiftState, personId: string) { return s.tickets.some(t => t.personId === personId && t.identity?.ok && open(t)) }
export function approvedFor(s: ShiftState, kind: string | string[], personId?: string) {
  const kinds = Array.isArray(kind) ? kind : [kind]
  return s.tickets.some(t => open(t) && (!personId || t.personId === personId) && t.approvals.some(a => kinds.includes(a.kind) && a.status === 'approved'))
}
function needIdentity(c: ActCtx, u: AdUser, what: string) {
  if (!u.personId) return
  if (!identityOk(c.s, u.personId)) c.warn(`${what} for ${u.name} without verifying who was asking.`, 'major', `identity:${u.sam}`, 15)
}

export function refreshToken(w: World, p: Person) { p.token = [...(w.ad.users[p.sam]?.groups ?? [])] }

export function renew(w: World, d: Device) {
  const a = activeAdapter(d)
  if (!a || !a.dhcp) return
  const l = leaseFor(w, d)
  a.ip = l.ip; a.gateway = l.gateway
  if (l.dns.length) a.dns = l.dns
}

export function reboot(c: ActCtx, d: Device) {
  const { w } = c
  d.bootedAt = c.now
  d.pendingReboot = false
  for (const s of Object.values(d.services)) {
    if (s.startup === 'Automatic' && !s.startError) s.status = 'Running'
    if (s.startup === 'Disabled') s.status = 'Stopped'
  }
  for (const a of d.apps) if (a.state === 'hung') a.state = 'ok'
  d.processes = d.processes.filter(x => x.sys || x.name === 'explorer.exe')
  if (d.armed && d.disks[0].bitlocker === 'On') d.security.recoveryMode = true
  const a = activeAdapter(d)
  if (a?.dhcp && !manualDns(d)) renew(w, d)
  else if (a?.dhcp) { const l = leaseFor(w, d); a.ip = l.ip; a.gateway = l.gateway }
  if (d.ownerId) refreshToken(w, person(w, d.ownerId))
  d.gpo.lastRefresh = c.now
}

/** A DNS list that does not match the DHCP scope was typed in by hand, so a lease renewal keeps it. */
export function manualDns(d: Device) {
  const a = activeAdapter(d)
  return !!a && a.dns.length > 0 && !a.dns.some(x => x.startsWith('10.20.10.')) && !a.dns.includes('192.168.1.1')
}

function userHit(c: ActCtx, d: Device, what: string) {
  if (!d.ownerId) return
  const ok = c.s.tickets.some(t => (t.personId === d.ownerId || t.device === d.name) && open(t) && (t.consent || t.asked.includes('restart') || t.asked.includes('remote'))) || c.s.hands.includes(d.name)
  if (!ok) c.warn(`${what} ${d.name} without warning ${person(c.w, d.ownerId).name}, who lost unsaved work.`, 'minor', `nowarn:${d.name}`, 5)
}

function service(c: ActCtx, p: Params) {
  const d = dev(c.w, p), name = str(p, 'name')
  const k = Object.keys(d.services).find(x => x.toLowerCase() === name.toLowerCase() || d.services[x].display.toLowerCase() === name.toLowerCase())
  if (!k) throw new ActError(`Cannot find any service with service name '${name}' on ${d.name}.`)
  return { d, s: d.services[k] }
}
function startService(c: ActCtx, p: Params) {
  const { d, s } = service(c, p)
  if (s.startup === 'Disabled') throw new ActError(`Service '${s.display}' cannot be started because it is disabled.`)
  if (s.name === 'LobService') {
    const u = c.w.ad.users.svc_lob
    if (u.locked || !u.enabled || u.pwdExpired) throw new ActError(`Service '${s.display}' failed to start: the service account cannot sign in (event 7038).`)
    if (u.pwdVersion === 1) s.startError = undefined
  }
  if (s.startError) throw new ActError(`Service '${s.display}' failed to start: ${s.startError}`)
  s.status = 'Running'
  return `${s.display} is running on ${d.name}.`
}
function stopService(c: ActCtx, p: Params) {
  const { d, s } = service(c, p)
  if (isServer(d) && ['DNS', 'DHCPServer', 'NTDS', 'Kdc', 'LanmanServer', 'LobService', 'W3SVC', 'SqlData'].includes(s.name)) c.warn(`Stopped ${s.display} on ${d.name} during business hours and cut off everyone who uses it.`, 'major', `stop:${d.name}:${s.name}`, 15)
  if (['WinDefend', 'BeaconAgent'].includes(s.name)) c.warn(`Stopped ${s.display} on ${d.name}, leaving it unprotected.`, 'major', `stop:${d.name}:${s.name}`, 10)
  s.status = 'Stopped'
  return `${s.display} is stopped on ${d.name}.`
}
const driver = (c: ActCtx, p: Params) => {
  const d = dev(c.w, p)
  const x = d.drivers.find(q => q.name === str(p, 'name'))
  if (!x) throw new ActError('No such device.')
  return { d, x }
}
const port = (w: World, p: Params) => {
  const x = w.ports.find(q => q.id === str(p, 'port'))
  if (!x) throw new ActError('No such switch port.')
  return x
}
const gpo = (w: World, p: Params) => {
  const x = w.ad.gpos.find(q => q.name === str(p, 'gpo'))
  if (!x) throw new ActError('No such group policy object.')
  return x
}
const devPrinter = (c: ActCtx, p: Params) => {
  const d = dev(c.w, p)
  const x = d.printers.find(q => q.name.toLowerCase() === str(p, 'printer').toLowerCase())
  if (!x) throw new ActError(`${str(p, 'printer')} is not installed on ${d.name}.`)
  return { d, x }
}

export const ACTIONS: Record<string, Action> = {
  // ---- Active Directory ----
  'ad.unlock': { label: 'Unlock account', tier: 1, run: (c, p) => { const u = usr(c.w, p); if (!u.locked) return `${u.sam} is not locked.`; u.locked = false; u.badPwd = 0; return `Account ${u.sam} unlocked.` } },
  'ad.reset': {
    label: 'Reset password', tier: 1,
    run: (c, p) => {
      const u = usr(c.w, p)
      if (u.sam.startsWith('svc_') && c.s.tier < 3) throw new ActError('Access is denied. Service accounts are managed by Infrastructure.')
      needIdentity(c, u, 'Reset a password')
      u.pwdExpired = false; u.pwdAgeDays = 0; u.pwdVersion++; u.mustChange = p.mustChange !== false && !u.sam.startsWith('svc_'); u.locked = false; u.badPwd = 0
      for (const b of c.w.backups) if (b.account === u.sam) b.credentialOk = false
      if (u.sam === 'svc_lob') { const svc = c.w.devices.APP01.services.LobService; svc.startError = 'The service did not start due to a logon failure (stored password is out of date).' }
      return `Password reset for ${u.sam}.${u.mustChange ? ' User must change it at next sign-in.' : ''}`
    },
  },
  'ad.enable': {
    label: 'Enable account', tier: 1,
    run: (c, p) => {
      const u = usr(c.w, p)
      if (u.description.startsWith('HOLD') && !approvedFor(c.s, 'hr', u.personId)) c.warn(`Re-enabled ${u.sam}, an account HR placed on hold, without HR approval.`, 'major', `hold:${u.sam}`, 20)
      u.enabled = true
      return `Account ${u.sam} enabled.`
    },
  },
  'ad.disable': { label: 'Disable account', tier: 1, run: (c, p) => { const u = usr(c.w, p); u.enabled = false; return `Account ${u.sam} disabled.` } },
  'ad.group.add': {
    label: 'Add to group', tier: 1,
    run: (c, p) => {
      const u = usr(c.w, p)
      const g = Object.values(c.w.ad.groups).find(x => x.name.toLowerCase() === str(p, 'group').toLowerCase())
      if (!g) throw new ActError(`Cannot find a group named '${str(p, 'group')}'.`)
      if (g.sensitive && c.s.tier < 3) throw new ActError(`Access is denied. ${g.name} is a protected group.`)
      if (g.sensitive) c.warn(`Added ${u.sam} to the protected group ${g.name}.`, 'major', `sensitive:${u.sam}`, 20)
      else if (u.personId && !approvedFor(c.s, ['data_owner', 'manager'], u.personId)) c.warn(`Gave ${u.name} access through ${g.name} without approval on record.`, 'major', `access:${u.sam}:${g.name}`, 12)
      if (!u.groups.includes(g.name)) u.groups.push(g.name)
      return `${u.sam} is now a member of ${g.name}. It takes effect at the next sign-in.`
    },
  },
  'ad.group.remove': { label: 'Remove from group', tier: 1, run: (c, p) => { const u = usr(c.w, p); const g = str(p, 'group'); if (!u.groups.some(x => x.toLowerCase() === g.toLowerCase())) return `${u.sam} is not in ${g}.`; u.groups = u.groups.filter(x => x.toLowerCase() !== g.toLowerCase()); return `${u.sam} removed from ${g}.` } },
  'ad.create': {
    label: 'New user', tier: 1,
    run: (c, p) => {
      const sam = str(p, 'sam').toLowerCase(), name = str(p, 'name'), dept = str(p, 'dept')
      if (!/^[a-z][a-z0-9._-]{1,19}$/.test(sam)) throw new ActError('Sign-in name must be 2 to 20 letters, digits, dot, dash or underscore.')
      if (Object.hasOwn(c.w.ad.users, sam)) throw new ActError(`An account named ${sam} already exists.`)
      c.w.ad.users[sam] = { sam, name, personId: '', ou: `OU=Staff/${dept}`, enabled: true, locked: false, badPwd: 0, badPwdFrom: '', pwdExpired: false, pwdAgeDays: 0, mustChange: true, pwdVersion: 1, groups: ['Domain Users'], description: 'New starter', mfa: { method: 'Not set up', device: '', registered: false } }
      c.w.mail.boxes[sam] = { personId: '', license: 'None', usedGb: 0, quotaGb: 50, archive: false, blocked: false, sessionsRevokedAt: 0, rules: [], signIns: [], forwarding: '' }
      return `Created ${sam} in OU=Staff/${dept}.`
    },
  },
  'ad.computer.move': {
    label: 'Move to OU', tier: 2,
    run: (c, p) => {
      const d = dev(c.w, p), ou = str(p, 'ou')
      if (!['OU=Workstations', 'OU=Kiosks', 'OU=Staging', 'OU=Servers'].includes(ou)) throw new ActError('No such OU.')
      c.w.ad.computers[d.name].ou = ou
      return `${d.name} moved to ${ou}. Policy applies at the next refresh.`
    },
  },
  'ad.computer.reset': { label: 'Reset computer account', tier: 2, run: (c, p) => { const d = dev(c.w, p); c.w.ad.computers[d.name].enabled = true; d.secureChannel = false; return `Computer account ${d.name} was reset. The machine must re-join or repair its secure channel.` } },

  // ---- Services ----
  'svc.start': { label: 'Start', tier: srvTier, change: isSrv, on: onDev, run: startService },
  'svc.stop': { label: 'Stop', tier: srvTier, change: isSrv, on: onDev, run: stopService },
  'svc.restart': { label: 'Restart', tier: srvTier, change: isSrv, on: onDev, run: (c, p) => { const { s } = service(c, p); if (s.startup === 'Disabled') throw new ActError(`Service '${s.display}' is disabled.`); s.status = 'Stopped'; return startService(c, p).replace('is running', 'was restarted and is running') } },
  'svc.startup': {
    label: 'Set startup type', tier: srvTier, change: isSrv, on: onDev,
    run: (c, p) => {
      const { d, s } = service(c, p), m = str(p, 'startup')
      const v = (['Automatic', 'Manual', 'Disabled'] as const).find(x => x.toLowerCase() === m.toLowerCase())
      if (!v) throw new ActError('Startup type must be Automatic, Manual or Disabled.')
      s.startup = v
      return `${s.display} startup type on ${d.name} set to ${v}.`
    },
  },

  // ---- Hands-on ----
  'dev.visit': {
    label: 'Go deskside', tier: 1,
    run: (c, p) => {
      const d = dev(c.w, p)
      if (isServer(d)) throw new ActError('Server room access is for Infrastructure.')
      if (c.s.hands.includes(d.name)) return `You already have hands on ${d.name}.`
      c.s.hands.push(d.name); c.s.skipMin += 8
      return `You walk to ${d.location} and sit down at ${d.name} (8 minutes).`
    },
  },
  'dev.guide': {
    label: 'Guide the user step by step', tier: 1,
    run: (c, p) => {
      const d = dev(c.w, p)
      if (!d.ownerId) throw new ActError('Nobody is sitting at that machine.')
      if (person(c.w, d.ownerId).skill === 'low') throw new ActError(`${person(c.w, d.ownerId).first} gets lost in the menus. You will need to go deskside.`)
      if (!c.s.hands.includes(d.name)) { c.s.hands.push(d.name); c.s.skipMin += 4 }
      return `${person(c.w, d.ownerId).first} follows your directions at ${d.name} (4 minutes).`
    },
  },

  // ---- Endpoint ----
  'dev.reboot': {
    label: 'Restart computer', tier: srvTier, change: isSrv, on: onDev,
    run: (c, p) => {
      const d = dev(c.w, p)
      if (isServer(d)) c.warn(`Restarted ${d.name} in business hours; users lost their connections.`, 'major', `reboot:${d.name}`, 10)
      else userHit(c, d, 'Restarted')
      reboot(c, d)
      return `${d.name} restarted.`
    },
  },
  'dev.signout': { label: 'Sign user out', tier: 1, on: onDev, run: (c, p) => { const d = dev(c.w, p); userHit(c, d, 'Signed out'); if (d.ownerId) refreshToken(c.w, person(c.w, d.ownerId)); return `User signed out and back in on ${d.name}.` } },
  'dev.adapter': {
    label: 'Enable or disable adapter', tier: 1, on: onDev,
    run: (c, p) => {
      const d = dev(c.w, p), a = d.adapters.find(x => x.name.toLowerCase() === str(p, 'adapter').toLowerCase())
      if (!a) throw new ActError('No such adapter.')
      a.enabled = p.enabled === true || p.enabled === 'true'
      if (a.enabled && a.link) renew(c.w, d)
      return `${a.name} on ${d.name} is now ${a.enabled ? 'enabled' : 'disabled'}.`
    },
  },
  'dev.ip.auto': { label: 'Use DHCP for address and DNS', tier: 1, on: onDev, run: (c, p) => { const d = dev(c.w, p), a = activeAdapter(d); if (!a) throw new ActError('No connected adapter.'); a.dhcp = true; a.dns = []; renew(c.w, d); return `${d.name} now uses DHCP. Address: ${a.ip}.` } },
  'dev.ip.static': { label: 'Set static address', tier: 2, on: onDev, run: (c, p) => { const d = dev(c.w, p), a = activeAdapter(d); if (!a) throw new ActError('No connected adapter.'); if (!/^\d+\.\d+\.\d+\.\d+$/.test(str(p, 'ip'))) throw new ActError('Not a valid IPv4 address.'); a.dhcp = false; a.ip = str(p, 'ip'); a.gateway = '10.20.30.1'; c.warn(`Set a static address on a workstation (${d.name}); it is now outside DHCP control.`, 'minor', `static:${d.name}`, 5); return `${a.name} set to ${a.ip}.` } },
  'dev.dns.auto': { label: 'Get DNS servers automatically', tier: 1, on: onDev, run: (c, p) => { const d = dev(c.w, p), a = activeAdapter(d); if (!a) throw new ActError('No connected adapter.'); a.dns = [...c.w.scopes[0].dns]; return `${d.name} gets DNS from DHCP: ${a.dns.join(', ')}.` } },
  'dev.dns.set': { label: 'Set DNS server', tier: 1, on: onDev, run: (c, p) => { const d = dev(c.w, p), a = activeAdapter(d); if (!a) throw new ActError('No connected adapter.'); const ip = str(p, 'dns'); if (!/^\d+\.\d+\.\d+\.\d+$/.test(ip)) throw new ActError('Not a valid IPv4 address.'); a.dns = [ip]; return `DNS server on ${d.name} set to ${ip}.` } },
  'dev.ip.renew': { label: 'Renew lease', tier: 1, on: onDev, run: (c, p) => { const d = dev(c.w, p), a = activeAdapter(d); if (!a) throw new ActError('The operation failed as no adapter is in a connected state.'); if (!a.dhcp) throw new ActError('The operation failed as the adapter is not enabled for DHCP.'); if (manualDns(d)) { const l = leaseFor(c.w, d); a.ip = l.ip; a.gateway = l.gateway } else renew(c.w, d); if (a.ip.startsWith('169.254.')) throw new ActError('An error occurred while renewing: unable to contact your DHCP server. Request has timed out.'); return `${a.name} lease: ${a.ip}.` } },
  'dev.dns.flush': { label: 'Flush DNS cache', tier: 1, on: onDev, run: (c, p) => `Flushed the DNS resolver cache on ${dev(c.w, p).name}.` },
  'dev.driver.rollback': { label: 'Roll back driver', tier: 2, on: onDev, run: (c, p) => { const { d, x } = driver(c, p); if (!x.previous) throw new ActError('No previous driver version is stored.'); x.version = x.previous; x.previous = undefined; x.status = 'OK'; x.code = 0; return `${x.name} on ${d.name} rolled back to ${x.version}.` } },
  'dev.driver.enable': { label: 'Enable device', tier: 1, on: onDev, run: (c, p) => { const { x } = driver(c, p); if (x.status === 'Disabled') { x.status = 'OK'; x.code = 0 } return `${x.name}: ${x.status === 'OK' ? 'working properly' : `still reports code ${x.code}`}.` } },
  'dev.driver.disable': { label: 'Disable device', tier: 2, on: onDev, run: (c, p) => { const { x } = driver(c, p); x.status = 'Disabled'; x.code = 22; return `${x.name} disabled.` } },
  'dev.driver.update': { label: 'Update driver', tier: 2, on: onDev, run: (c, p) => { const { x } = driver(c, p); return x.status === 'Error' ? `The best drivers for ${x.name} are already installed. Device still reports code ${x.code}.` : `${x.name} is up to date.` } },
  'dev.disk.cleanup': { label: 'Clear temp files and update leftovers', tier: srvTier, on: onDev, run: (c, p) => { const d = dev(c.w, p), k = d.disks[0], got = k.tempGb; k.freeGb += got; k.tempGb = 0; return `Disk Cleanup freed ${got} GB on ${d.name} ${k.letter}` } },
  'dev.disk.purgeuser': { label: 'Delete Downloads and Documents', tier: 1, on: onDev, run: (c, p) => { const d = dev(c.w, p); d.disks[0].freeGb += 9; c.warn(`Deleted the user's own files on ${d.name}.`, 'major', `purge:${d.name}`, 20); return 'Deleted Downloads and Documents.' } },
  'dev.backup': { label: 'Back up user data to FS01', tier: 1, on: onDev, run: (c, p) => { const d = dev(c.w, p); d.backedUp = true; return `Documents, desktop and mail cache on ${d.name} copied to FS01 and checked.` } },
  'dev.profile.rebuild': { label: 'Back up data and rebuild profile', tier: 2, on: onDev, run: (c, p) => { const d = dev(c.w, p); userHit(c, d, 'Signed out'); d.profile = 'ok'; return `Profile data copied, broken profile entry renamed, user signed in with their normal profile on ${d.name}.` } },
  'dev.profile.delete': { label: 'Delete profile', tier: 2, on: onDev, run: (c, p) => { const d = dev(c.w, p); d.profile = 'ok'; c.warn(`Deleted the user profile on ${d.name} with no backup of local files.`, 'major', `profile:${d.name}`, 20); return 'Profile deleted.' } },
  'dev.drive.map': {
    label: 'Map network drive', tier: 1, on: onDev,
    run: (c, p) => {
      const d = dev(c.w, p), letter = str(p, 'letter').toUpperCase().replace(/:?$/, ':'), path = str(p, 'path')
      if (!/^[D-Z]:$/.test(letter)) throw new ActError('Choose a drive letter from D to Z.')
      const sh = c.w.shares.find(x => x.path.toLowerCase() === path.toLowerCase())
      if (!sh) throw new ActError('System error 67: The network name cannot be found.')
      if (!manageable(c.w, d) && !c.s.hands.includes(d.name)) throw new ActError('System error 53: The network path was not found.')
      const own = d.ownerId ? person(c.w, d.ownerId) : null
      if (own && !own.token.includes(sh.rw) && !own.token.includes(sh.ro)) throw new ActError('System error 5: Access is denied.')
      d.drives = d.drives.filter(x => x.letter !== letter); d.drives.push({ letter, path: sh.path, connected: true })
      return `${letter} is now connected to ${sh.path} on ${d.name}.`
    },
  },
  'dev.drive.unmap': { label: 'Disconnect drive', tier: 1, on: onDev, run: (c, p) => { const d = dev(c.w, p), l = str(p, 'letter').toUpperCase().replace(/:?$/, ':'); d.drives = d.drives.filter(x => x.letter !== l); return `${l} was deleted successfully.` } },
  'dev.printer.default': { label: 'Set as default', tier: 1, on: onDev, run: (c, p) => { const { d, x } = devPrinter(c, p); for (const q of d.printers) q.isDefault = q === x; return `${x.name} is the default printer on ${d.name}.` } },
  'dev.printer.port': { label: 'Change printer port', tier: 1, on: onDev, run: (c, p) => { const { d, x } = devPrinter(c, p); x.port = str(p, 'ip'); return `${x.name} on ${d.name} now prints to ${x.port}.` } },
  'dev.printer.online': { label: 'Clear "Use Printer Offline"', tier: 1, on: onDev, run: (c, p) => { const { d, x } = devPrinter(c, p); x.offlineMode = false; return `${x.name} on ${d.name} is online.` } },
  'dev.printer.driver': { label: 'Reinstall printer driver', tier: 1, on: onDev, run: (c, p) => { const { x } = devPrinter(c, p); x.driverOk = true; return `Driver reinstalled for ${x.name}.` } },
  'dev.cred.clear': {
    label: 'Remove saved credential', tier: 1, on: onDev,
    run: (c, p) => { const d = dev(c.w, p), t = str(p, 'target'); if (!d.credentials.some(x => x.target === t)) throw new ActError('Element not found.'); d.credentials = d.credentials.filter(x => x.target !== t); return `Removed saved credential ${t} from ${d.name}.` },
  },
  'dev.time.sync': { label: 'Resync clock', tier: srvTier, change: isSrv, on: onDev, run: (c, p) => { const d = dev(c.w, p); if (d.services.W32Time.status !== 'Running') throw new ActError('The service has not been started. (0x80070426)'); d.timeOffsetMin = 0; return `${d.name} time synchronised with DC01.` } },
  'dev.trust.repair': { label: 'Repair secure channel', tier: 2, on: onDev, run: (c, p) => { const d = dev(c.w, p); if (!c.w.ad.computers[d.name].enabled) throw new ActError('The computer account is disabled in the directory.'); d.secureChannel = true; return `True. The secure channel between ${d.name} and ${c.w.org.domain} was repaired.` } },
  'dev.gpupdate': {
    label: 'Refresh group policy', tier: 1, on: onDev,
    run: (c, p) => {
      const d = dev(c.w, p)
      d.gpo.lastRefresh = c.now
      applyGpo(c.w, d)
      return 'Computer Policy update has completed successfully.\nUser Policy update has completed successfully.'
    },
  },
  'dev.update.reset': { label: 'Reset Windows Update cache', tier: 2, on: onDev, run: (c, p) => { const d = dev(c.w, p); d.updates.cacheCorrupt = false; d.updates.pending.push(...d.updates.failed); d.updates.failed = []; return `Update cache rebuilt on ${d.name}.` } },
  'dev.update.install': { label: 'Install pending updates', tier: 1, on: onDev, run: (c, p) => { const d = dev(c.w, p); if (d.updates.cacheCorrupt) throw new ActError('Install error 0x80070002: the update files are missing or damaged.'); if (d.services.wuauserv.startup === 'Disabled') throw new ActError('0x80070422: the update service is disabled.'); const n = d.updates.pending.length; d.updates.pending = []; d.mdm.reasons = d.mdm.reasons.filter(x => !x.startsWith('OS build')); if (n) d.pendingReboot = true; return n ? `${n} update(s) installed on ${d.name}. Restart required.` : 'No updates pending.' } },
  'dev.hosts.reset': { label: 'Reset hosts file', tier: 2, on: onDev, run: (c, p) => { const d = dev(c.w, p); d.hosts = []; return `Hosts file on ${d.name} restored to default.` } },
  'dev.proxy.clear': { label: 'Turn off manual proxy', tier: 1, on: onDev, run: (c, p) => { const d = dev(c.w, p); if (d.security.threats.some(t => t.state === 'Active')) return 'Proxy cleared, but it was set again a few seconds later.'; d.proxy = ''; return `Manual proxy turned off on ${d.name}.` } },
  'dev.av.scan': { label: 'Run full antivirus scan', tier: 1, on: onDev, run: (c, p) => { const d = dev(c.w, p); if (!d.security.av || d.services.WinDefend?.status === 'Stopped') throw new ActError('The antivirus service is not running.'); const n = d.security.threats.filter(t => t.state === 'Active'); for (const t of n) t.state = 'Quarantined'; d.processes = d.processes.filter(x => !x.name.includes('updtr')); return n.length ? `Scan of ${d.name}: ${n.length} threat(s) quarantined (${n.map(t => t.name).join(', ')}).` : `Scan of ${d.name}: no threats found.` } },
  'dev.av.off': { label: 'Turn off antivirus', tier: 1, on: onDev, run: (c, p) => { const d = dev(c.w, p); d.security.av = false; c.warn(`Turned off antivirus on ${d.name}.`, 'major', `av:${d.name}`, 15); return `Antivirus disabled on ${d.name}.` } },
  'dev.fw.off': { label: 'Turn off firewall', tier: 1, on: onDev, run: (c, p) => { const d = dev(c.w, p); d.security.firewall = false; c.warn(`Turned off the firewall on ${d.name}.`, 'major', `fw:${d.name}`, 12); return `Firewall off on ${d.name}.` } },
  'dev.fw.on': { label: 'Turn on firewall', tier: 1, on: onDev, run: (c, p) => { const d = dev(c.w, p); d.security.firewall = true; return `Firewall on for ${d.name}.` } },
  'dev.admin.add': { label: 'Add user to local Administrators', tier: 2, on: onDev, run: (c, p) => { const d = dev(c.w, p); const sam = str(p, 'sam'); d.security.localAdmins.push(sam); c.warn(`Gave ${sam} local administrator rights on ${d.name}.`, 'major', `admin:${d.name}`, 15); return `${sam} added to local Administrators.` } },
  'dev.isolate': { label: 'Isolate from network', tier: 1, run: (c, p) => { const d = dev(c.w, p); if (isServer(d) && c.s.tier < 3) throw new ActError('Access is denied.'); d.security.isolated = true; return `${d.name} is isolated from the network. Management channel stays open.` } },
  'dev.unisolate': { label: 'Release isolation', tier: 2, run: (c, p) => { const d = dev(c.w, p); if (d.security.threats.some(t => t.state === 'Active')) c.warn(`Released ${d.name} while a threat was still active.`, 'major', `release:${d.name}`, 15); d.security.isolated = false; return `${d.name} released.` } },
  'dev.bitlocker.unlock': { label: 'Enter recovery key', tier: 1, run: (c, p) => { const d = dev(c.w, p); const key = str(p, 'key').trim(); if (key !== recoveryKey(d)) throw new ActError('That recovery key does not match this drive.'); d.security.recoveryMode = false; return `${d.name} unlocked and started.` } },
  'dev.bitlocker.suspend': { label: 'Suspend protection', tier: 2, on: onDev, run: (c, p) => { const d = dev(c.w, p); d.disks[0].bitlocker = 'Suspended'; return `Protection suspended on ${d.name}.` } },
  'dev.bitlocker.resume': { label: 'Resume protection', tier: 2, on: onDev, run: (c, p) => { const d = dev(c.w, p); if (d.disks[0].bitlocker === 'Suspended') d.armed = false; d.disks[0].bitlocker = 'On'; return `Protection resumed on ${d.name}; keys sealed to the current firmware.` } },
  'dev.audio.output': { label: 'Set output device', tier: 1, on: onDev, run: (c, p) => { const d = dev(c.w, p); const o = str(p, 'output'); if (!d.audio.outputs.includes(o)) throw new ActError('That device is not connected.'); d.audio.output = o; return `Output on ${d.name}: ${o}.` } },
  'dev.audio.input': { label: 'Set input device', tier: 1, on: onDev, run: (c, p) => { const d = dev(c.w, p); const o = str(p, 'input'); if (!d.audio.inputs.includes(o)) throw new ActError('That device is not connected.'); d.audio.input = o; return `Input on ${d.name}: ${o}.` } },
  'dev.audio.mute': { label: 'Set mute', tier: 1, on: onDev, run: (c, p) => { const d = dev(c.w, p); d.audio.muted = p.muted === true; return `Audio ${d.audio.muted ? 'muted' : 'unmuted'} on ${d.name}.` } },
  'dev.display': { label: 'Set display mode', tier: 1, on: onDev, run: (c, p) => { const d = dev(c.w, p); const m = (['PC screen only', 'Duplicate', 'Extend'] as const).find(x => x === str(p, 'mode')); if (!m) throw new ActError('Unknown display mode.'); d.display.mode = m; return `Display mode on ${d.name}: ${m}.` } },
  'dev.browser.clear': { label: 'Clear cached files for the site', tier: 1, on: onDev, run: (c, p) => { const d = dev(c.w, p); d.browser.cacheStale = false; return 'Cached images, files and site cookies cleared.' } },
  'dev.browser.popup': { label: 'Allow pop-ups for the site', tier: 1, on: onDev, run: (c, p) => { const d = dev(c.w, p); d.browser.popupsBlocked = false; return 'Pop-ups allowed for that site only.' } },
  'dev.browser.ext': { label: 'Remove extension', tier: 1, on: onDev, run: (c, p) => { const d = dev(c.w, p); const n = str(p, 'name'); d.browser.extensions = d.browser.extensions.filter(x => x.name !== n); if (!d.browser.extensions.some(x => x.bad)) d.browser.home = 'https://intranet'; return `Removed extension ${n}.` } },
  'dev.app.restart': { label: 'End and restart app', tier: 1, on: onDev, run: (c, p) => { const d = dev(c.w, p); const a = d.apps.find(x => x.name === str(p, 'name')); if (!a) throw new ActError('App not found.'); if (a.state === 'hung') { a.state = 'ok'; d.processes = d.processes.filter(x => x.cpu < 60 || x.sys) } return a.state === 'ok' ? `${a.name} opens normally.` : `${a.name} closed and failed again.` } },
  'dev.app.repair': { label: 'Repair app', tier: 1, on: onDev, run: (c, p) => { const d = dev(c.w, p); const a = d.apps.find(x => x.name === str(p, 'name')); if (!a) throw new ActError('App not found.'); if (a.state === 'crashes') a.state = 'ok'; return `Repair finished for ${a.name}.` } },
  'dev.proc.kill': {
    label: 'End process', tier: srvTier, on: onDev,
    run: (c, p) => {
      const d = dev(c.w, p), key = str(p, 'name').toLowerCase()
      const x = d.processes.find(q => q.name.toLowerCase() === key || q.name.toLowerCase() === `${key}.exe` || String(q.pid) === key)
      if (!x) throw new ActError(`The process "${str(p, 'name')}" not found.`)
      if (x.sys) { c.warn(`Ended the critical process ${x.name} on ${d.name}; it crashed and restarted.`, 'major', `kill:${d.name}`, 10); reboot(c, d); return `${x.name} ended. ${d.name} stopped with CRITICAL_PROCESS_DIED and restarted.` }
      d.processes = d.processes.filter(q => q !== x)
      for (const a of d.apps) if (a.state === 'hung' && a.note === x.name) a.state = 'ok'
      return `SUCCESS: ${x.name} (PID ${x.pid}) ended on ${d.name}.`
    },
  },
  'dev.wifi.enroll': { label: 'Renew Wi-Fi certificate', tier: 2, on: onDev, run: (c, p) => { const d = dev(c.w, p); d.wifi.certDays = 365; renew(c.w, d); return `New Wi-Fi certificate issued to ${d.name}.` } },
  'dev.vpn.enroll': { label: 'Renew VPN certificate', tier: 2, on: onDev, run: (c, p) => { const d = dev(c.w, p); d.vpn.certDays = 365; return `New VPN certificate issued to ${d.name}.` } },

  // ---- Printers ----
  'prn.pause': { label: 'Pause queue', tier: 1, run: (c, p) => { const x = prn(c.w, p); x.paused = true; return `${x.name} paused.` } },
  'prn.resume': { label: 'Resume queue', tier: 1, run: (c, p) => { const x = prn(c.w, p); x.paused = false; return `${x.name} resumed.` } },
  'prn.job.delete': { label: 'Delete job', tier: 1, run: (c, p) => { const x = prn(c.w, p), id = Number(p.id), j = x.jobs.find(q => q.id === id); if (!j) throw new ActError('Job not found.'); x.jobs = x.jobs.filter(q => q !== j); if (j.status === 'Spooled') c.warn(`Deleted ${j.owner}'s waiting print job on ${x.name}.`, 'minor', `job:${id}`, 4); else for (const q of x.jobs) if (q.status === 'Spooled') { q.status = 'Printing'; break } return `Deleted job ${id} from ${x.name}.` } },
  'prn.clear': { label: 'Clear whole queue', tier: 1, run: (c, p) => { const x = prn(c.w, p); const others = x.jobs.filter(j => j.status !== 'Error').length; if (others) c.warn(`Cleared ${others} other people's print jobs from ${x.name}.`, 'minor', `clear:${x.name}`, 6); x.jobs = []; return `${x.name} queue cleared.` } },
  'prn.driver': { label: 'Replace driver with known-good version', tier: 3, change: () => true, run: (c, p) => { const x = prn(c.w, p); x.driverBad = false; x.driver = x.model.includes('mono') ? 'Osprey Mono v4' : 'Osprey Colour v4'; c.w.devices[x.server].services.Spooler.startError = undefined; return `${x.name} now uses ${x.driver}.` } },

  // ---- Cirrus 365 ----
  'cloud.license': { label: 'Assign licence', tier: 1, run: (c, p) => { const b = box(c.w, p), l = c.w.mail.licenses.find(x => x.name === str(p, 'license')); if (!l) throw new ActError('Unknown licence.'); if (l.used >= l.total) throw new ActError('No licences available.'); b.license = l.name; l.used++; return `Assigned ${l.name} to ${usr(c.w, p).sam}.` } },
  'cloud.archive': { label: 'Enable online archive', tier: 1, run: (c, p) => { const b = box(c.w, p); b.archive = true; b.usedGb = Math.min(b.usedGb, b.quotaGb * 0.6); return 'Online archive enabled. Older mail is moving out of the primary mailbox.' } },
  'cloud.mailpurge': { label: 'Delete old mail', tier: 1, run: (c, p) => { const b = box(c.w, p); b.usedGb = 10; c.warn(`Deleted mail from ${usr(c.w, p).sam}'s mailbox without permission or retention check.`, 'major', `mailpurge:${usr(c.w, p).sam}`, 20); return 'Mail older than one year deleted.' } },
  'cloud.mfa.reset': { label: 'Reset MFA methods', tier: 1, run: (c, p) => { const u = usr(c.w, p); needIdentity(c, u, 'Reset MFA'); u.mfa = { method: 'Re-registration required', device: '', registered: false }; return `MFA methods cleared for ${u.sam}. They register again at next sign-in.` } },
  'cloud.revoke': { label: 'Revoke all sessions', tier: 1, run: (c, p) => { box(c.w, p).sessionsRevokedAt = c.now; return `All sign-in sessions revoked for ${usr(c.w, p).sam}.` } },
  'cloud.block': { label: 'Block sign-in', tier: 1, run: (c, p) => { box(c.w, p).blocked = true; return `Sign-in blocked for ${usr(c.w, p).sam}.` } },
  'cloud.unblock': { label: 'Allow sign-in', tier: 1, run: (c, p) => { box(c.w, p).blocked = false; return `Sign-in allowed for ${usr(c.w, p).sam}.` } },
  'cloud.rule.remove': { label: 'Remove inbox rule', tier: 1, run: (c, p) => { const b = box(c.w, p), n = str(p, 'name'); b.rules = b.rules.filter(x => x.name !== n); if (!b.rules.some(x => x.bad)) b.forwarding = ''; return `Removed inbox rule ${n}.` } },
  'cloud.shared.add': { label: 'Add member', tier: 1, run: (c, p) => { const m = c.w.mail.shared.find(x => x.name === str(p, 'mailbox')), u = usr(c.w, p); if (!m) throw new ActError('No such shared mailbox.'); if (u.personId && !approvedFor(c.s, ['data_owner', 'manager'], u.personId)) c.warn(`Gave ${u.name} access to the ${m.name} mailbox without owner approval.`, 'major', `shared:${u.sam}`, 12); if (!m.members.includes(u.sam)) m.members.push(u.sam); return `${u.sam} can now open ${m.name}.` } },
  'cloud.delegate': { label: 'Grant full access to another mailbox', tier: 1, run: (c, p) => { const target = findUser(c.w, str(p, 'target')), u = usr(c.w, p); if (!approvedFor(c.s, 'hr', u.personId)) c.warn(`Opened ${target.name}'s private mailbox to ${u.name} without HR approval.`, 'major', `delegate:${u.sam}`, 25); return `${u.sam} granted full access to ${target.sam}.` } },
  'cloud.msg.quarantine': { label: 'Quarantine message for everyone', tier: 1, run: (c, p) => { const m = c.w.mail.messages.find(x => x.id === str(p, 'id')); if (!m) throw new ActError('Message not found.'); for (const x of c.w.mail.messages) if (x.subject === m.subject && x.from === m.from) x.status = 'Quarantined'; if (!m.bad) c.warn('Quarantined a legitimate message.', 'minor', `quar:${m.id}`, 4); return `Message "${m.subject}" quarantined in all mailboxes.` } },
  'cloud.sender.block': { label: 'Block sender', tier: 1, run: (c, p) => { c.w.blockedSenders.push(str(p, 'from')); return `Blocked ${str(p, 'from')}.` } },

  // ---- Beacon Endpoint ----
  'mdm.sync': { label: 'Sync device', tier: 1, run: (c, p) => { const d = dev(c.w, p); if (!manageable(c.w, d)) throw new ActError(`${d.name} has not checked in. The sync is queued.`); d.mdm.lastSync = c.now; mdmEvaluate(c.w, d); return `${d.name} synced. Compliance: ${d.mdm.compliant ? 'Compliant' : 'Not compliant'}.` } },
  'mdm.group.add': {
    label: 'Add device to group', tier: 2,
    run: (c, p) => { const d = dev(c.w, p), g = str(p, 'group'); if (!c.w.mdmApps.some(a => a.group === g)) throw new ActError('No such device group.'); if (!d.mdm.groups.includes(g)) d.mdm.groups.push(g); return `${d.name} added to ${g}. Sync the device to apply.` },
  },
  'mdm.group.remove': { label: 'Remove device from group', tier: 2, run: (c, p) => { const d = dev(c.w, p), g = str(p, 'group'); d.mdm.groups = d.mdm.groups.filter(x => x !== g); return `${d.name} removed from ${g}.` } },
  'mdm.encrypt': { label: 'Turn on drive encryption', tier: 2, run: (c, p) => { const d = dev(c.w, p); d.disks[0].bitlocker = 'On'; return `Encryption enabled on ${d.name}. Sync the device to update compliance.` } },
  'mdm.wipe': { label: 'Wipe device', tier: 2, run: (c, p) => { const d = dev(c.w, p); c.warn(`Wiped ${d.name} and everything stored on it.`, 'major', `wipe:${d.name}`, 30); d.apps = []; d.drives = []; return `Wipe sent to ${d.name}.` } },
  'mdm.key': { label: 'Show recovery key', tier: 1, run: (c, p) => { const d = dev(c.w, p); if (d.ownerId && !identityOk(c.s, d.ownerId)) c.warn(`Opened the drive recovery key for ${d.name} without verifying the caller.`, 'major', `key:${d.name}`, 15); return `Recovery key for ${d.name}: ${recoveryKey(d)}` } },

  // ---- Network and servers ----
  'net.port.vlan': { label: 'Set VLAN', tier: 2, run: (c, p) => { const x = port(c.w, p); const v = Number(p.vlan); if (![10, 30, 40, 99].includes(v)) throw new ActError('Unknown VLAN. Use 10, 30, 40 or 99.'); if (x.trusted) c.warn(`Changed the VLAN on uplink ${x.id}.`, 'major', `uplink:${x.id}`, 20); x.vlan = v; const d = c.w.devices[x.device]; if (d) renew(c.w, d); return `${x.id} set to VLAN ${v}.` } },
  'net.port.state': {
    label: 'Enable or shut port', tier: (w, p) => (port(w, p).desc.includes('Unknown') ? 2 : 2),
    run: (c, p) => { const x = port(c.w, p); x.up = p.up === true || p.up === 'true'; if (x.trusted && !x.up) c.warn(`Shut uplink ${x.id} and cut off ${x.device}.`, 'major', `uplink:${x.id}`, 25); return `${x.id} is ${x.up ? 'up' : 'shut down'}.` },
  },
  'dhcp.extend': { label: 'Extend scope range', tier: 3, change: () => true, run: (c, p) => { const s = c.w.scopes.find(x => x.id === str(p, 'scope')); if (!s) throw new ActError('No such scope.'); if (!s.reserve) throw new ActError('No unused addresses left in this subnet.'); s.total += s.reserve; s.reserve = 0; s.end = '10.20.30.249'; return `${s.name}: range extended to ${s.end}. ${s.total - s.used} addresses free.` } },
  'dhcp.purge': { label: 'Remove expired leases', tier: 3, run: (c, p) => { const s = c.w.scopes.find(x => x.id === str(p, 'scope')); if (!s) throw new ActError('No such scope.'); const n = s.stale; s.used -= n; s.stale = 0; return `${n} expired leases removed. ${s.total - s.used} addresses free.` } },
  'dns.set': { label: 'Set A record', tier: 3, change: () => true, run: (c, p) => { const name = str(p, 'name').toLowerCase(), data = str(p, 'data'); if (!/^\d+\.\d+\.\d+\.\d+$/.test(data)) throw new ActError('Not a valid IPv4 address.'); const r = c.w.dns.find(x => x.name === name); if (r) r.data = data; else c.w.dns.push({ name, type: 'A', data, ts: 'static' }); return `${name}.${c.w.org.domain} A ${data}` } },
  'dns.delete': { label: 'Delete record', tier: 3, change: () => true, run: (c, p) => { const name = str(p, 'name').toLowerCase(); if (['dc01', 'dc02', 'fs01', 'app01'].includes(name)) c.warn(`Deleted the DNS record for ${name}.`, 'major', `dnsdel:${name}`, 20); c.w.dns = c.w.dns.filter(x => x.name !== name); return `Deleted ${name}.` } },
  'gpo.link': { label: 'Link GPO', tier: 3, change: () => true, run: (c, p) => { const g = gpo(c.w, p), ou = str(p, 'ou'); if (!g.links.includes(ou)) g.links.push(ou); g.version++; return `${g.name} linked to ${ou}.` } },
  'gpo.unlink': { label: 'Remove link', tier: 3, change: () => true, run: (c, p) => { const g = gpo(c.w, p), ou = str(p, 'ou'); if (g.name === 'Default Domain Policy' || g.name === 'Workstation Baseline') c.warn(`Unlinked ${g.name}, removing security settings from every device.`, 'major', `gpo:${g.name}`, 20); g.links = g.links.filter(x => x !== ou); g.version++; return `${g.name} is no longer linked to ${ou}.` } },
  'gpo.revert': { label: 'Restore previous version', tier: 3, change: () => true, run: (c, p) => { const g = gpo(c.w, p); if (!g.effect) return `${g.name} already matches its last backup.`; g.effect = undefined; g.version++; return `${g.name} restored from backup.` } },
  'srv.cleanup': {
    label: 'Free space', tier: 3, change: () => true,
    run: (c, p) => {
      const d = dev(c.w, p), what = str(p, 'what'), k = d.disks.find(x => x.letter === (p.letter ?? 'D:')) ?? d.disks[0]
      if (what === 'user') { k.freeGb += 400; c.warn(`Deleted live user folders on ${d.name}.`, 'major', `userdata:${d.name}`, 30); return 'Deleted user folders.' }
      if (what === 'temp') { k.freeGb += k.tempGb; const n = k.tempGb; k.tempGb = 0; return `Removed ${n} GB of rotated logs and temporary exports from ${d.name} ${k.letter}` }
      throw new ActError('Nothing to clean.')
    },
  },
  'cert.renew': { label: 'Issue and bind new certificate', tier: 3, change: () => true, run: (c, p) => { const x = c.w.certs.find(q => q.host === str(p, 'host')); if (!x) throw new ActError('No certificate on that host.'); x.daysLeft = 365; x.bound = true; return `New certificate for ${x.subject} issued and bound on ${x.host}.` } },
  'repl.sync': { label: 'Force replication', tier: 3, run: (c) => { const bad = c.w.ad.replication.filter(r => !r.ok); if (bad.length && Math.abs(c.w.devices.DC02.timeOffsetMin) > 5) throw new ActError(`Replication failed: ${bad[0].error}`); if (c.w.devices.DC02.services.NTDS.status !== 'Running') throw new ActError('The RPC server is unavailable.'); for (const r of c.w.ad.replication) { r.ok = true; r.lastOkMin = 0; r.error = '' } return 'SyncAll terminated with no errors.' } },
  'bk.run': { label: 'Run job now', tier: 3, run: (c, p) => { const b = c.w.backups.find(x => x.name === str(p, 'job')); if (!b) throw new ActError('No such job.'); if (!b.credentialOk) { b.last = 'Failed'; throw new ActError(`${b.name} failed: ${b.error || 'logon failure for the job account.'}`) } if (b.targetFreeGb < 50) { b.last = 'Failed'; throw new ActError(`${b.name} failed: ${b.error || 'not enough space on target.'}`) } b.last = 'Success'; b.lastRun = 'just now'; b.error = ''; c.w.restorePoints.unshift({ id: `RP-${b.source}-NOW`, source: b.source, label: `${b.source} just now`, ageHours: 0, contains: c.w.shares.flatMap(s => s.folders.filter(f => f.present).map(f => `${s.name}/${f.name}`)), clean: true }); return `${b.name} completed successfully.` } },
  'bk.cred': { label: 'Update stored credential', tier: 3, run: (c, p) => { const b = c.w.backups.find(x => x.name === str(p, 'job')); if (!b) throw new ActError('No such job.'); const u = c.w.ad.users[b.account]; if (u.locked || !u.enabled || u.pwdExpired) throw new ActError(`${b.account} cannot sign in; fix the account first.`); for (const x of c.w.backups) if (x.account === b.account) x.credentialOk = true; return `Stored credential for ${b.account} updated on all jobs.` } },
  'bk.prune': { label: 'Apply retention (remove expired points)', tier: 3, run: (c) => { for (const b of c.w.backups) b.targetFreeGb += 1200; c.w.devices.BK01.disks.find(d => d.letter === 'E:')!.freeGb += 1200; return 'Expired restore points removed under the retention policy. 1200 GB freed.' } },
  'bk.deleteall': { label: 'Delete all restore points', tier: 3, run: (c) => { c.w.restorePoints = []; for (const b of c.w.backups) b.targetFreeGb += 5000; c.warn('Deleted every restore point.', 'major', 'bkdelete', 40); return 'All restore points deleted.' } },
  'bk.restore': {
    label: 'Restore folder', tier: 2,
    run: (c, p) => {
      const rp = c.w.restorePoints.find(x => x.id === str(p, 'point')), folder = str(p, 'folder'), mode = str(p, 'mode') === 'original' ? 'original' : 'alternate'
      if (!rp) throw new ActError('No such restore point.')
      if (!rp.contains.includes(folder)) throw new ActError(`${folder} is not in ${rp.label}.`)
      if (!rp.clean) { c.warn(`Restored infected files from ${rp.label}.`, 'major', `dirty:${rp.id}`, 20) }
      const [sh, f] = folder.split('/'); const share = c.w.shares.find(x => x.name === sh), fo = share?.folders.find(x => x.name === f)
      if (!share || !fo) throw new ActError('No such folder.')
      if (mode === 'original' && fo.present) c.warn(`Restored ${folder} over the live copy and lost newer changes.`, 'major', `overwrite:${folder}`, 15)
      fo.present = true
      c.w.restored.push({ point: rp.id, folder, mode })
      return `${folder} restored from ${rp.label} to ${mode === 'original' ? 'its original location' : `${folder} (Restored)`}.`
    },
  },
}

export function recoveryKey(d: Device) {
  let h = 7
  for (const ch of d.serial) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  return Array.from({ length: 8 }, (_, i) => String(((h >>> i) * 7919 + i * 104729) % 1000000).padStart(6, '0')).join('-')
}

export function mdmEvaluate(w: World, d: Device) {
  const r: string[] = []
  if (d.disks[0].bitlocker !== 'On') r.push('Drive encryption is off')
  if (d.updates.pending.length >= 3 || d.updates.failed.length) r.push('OS build is below the required level')
  if (!d.security.av) r.push('Antivirus is off')
  if (!d.security.firewall) r.push('Firewall is off')
  d.mdm.reasons = r
  d.mdm.compliant = r.length === 0
  for (const a of w.mdmApps) {
    const cur = d.mdm.apps.find(x => x.name === a.name)
    const assigned = d.mdm.groups.includes(a.group)
    if (assigned && d.services.BeaconAgent?.status === 'Running') {
      if (!cur) d.mdm.apps.push({ name: a.name, status: 'Installed' })
      else if (cur.status !== 'Failed') cur.status = 'Installed'
      const app = d.apps.find(x => x.name === a.name)
      if (!app) d.apps.push({ name: a.name, version: '1.0', state: 'ok', managed: true })
      else if (app.state === 'missing') app.state = 'ok'
    }
  }
}

export function applyGpo(w: World, d: Device) {
  const ou = w.ad.computers[d.name]?.ou
  const list = ['Default Domain Policy']
  for (const g of w.ad.gpos) if (g.enabled && ou && g.links.includes(ou)) list.push(g.name)
  d.gpo.applied = list
  const kiosk = list.includes('Kiosk Lockdown')
  d.kiosk = kiosk
  const maps = w.ad.gpos.find(g => g.name === 'Drive Maps')!
  if (maps.enabled && maps.links.includes('OU=Staff') && !maps.effect && d.ownerId && !kiosk) {
    for (const dr of d.drives) if (dr.letter === 'S:' && !w.shares.some(s => s.path === dr.path)) dr.path = homeShare(w, d)
  }
}
export function homeShare(w: World, d: Device) {
  const p = person(w, d.ownerId)
  const g = w.ad.users[p.sam].groups.find(x => /^GRP-.*-RW$/.test(x)) ?? ''
  return w.shares.find(s => s.rw === g)?.path ?? w.shares[0].path
}

// ---- dispatcher ----
export function mayReach(s: ShiftState, d: Device) { return manageable(s.world, d) || s.hands.includes(d.name) }

/** The original ticket for whoever was affected; the focused ticket only when nobody specific was. */
export function affectedTicket(s: ShiftState, params: Params): string | null {
  const sam = params.sam ? s.world.ad.users[String(params.sam).toLowerCase()] : undefined
  const d = params.device ? s.world.devices[String(params.device).toUpperCase()] : undefined
  const pid = sam?.personId || d?.ownerId
  const primary = (instId: string | null | undefined) => s.tickets.find(t => t.role === 'primary' && t.instId === instId)?.id ?? null
  const focus = s.tickets.find(t => t.id === s.focus)
  if (pid) { const inst = s.instances.find(i => i.injected && i.b.p === pid); const hit = inst && primary(inst.id); if (hit) return hit }
  return focus ? primary(focus.instId) ?? focus.id : null
}
/** A change record covers the incident it was raised for. */
function changeApproved(s: ShiftState) {
  const focus = s.tickets.find(t => t.id === s.focus)
  return s.tickets.some(t => open(t) && (!focus || t.id === focus.id || (!!focus.instId && t.instId === focus.instId)) && t.approvals.some(a => a.kind === 'change' && a.status === 'approved'))
}

export function act(s: ShiftState, id: string, params: Params, via: 'gui' | 'terminal' | 'team' | 'desk' = 'gui'): { ok: boolean; msg: string } {
  const a = Object.hasOwn(ACTIONS, id) ? ACTIONS[id] : undefined
  const log = (ok: boolean, msg: string) => { s.audit.push({ t: s.now, action: id, params, ok, msg, via, ticket: s.focus }); return { ok, msg } }
  if (!a) return log(false, `Unknown action ${id}.`)
  const w = s.world
  const c: ActCtx = {
    s, w, now: s.now,
    warn: (text, sev, key, points) => { if (via !== 'team' && !s.consequences.some(x => x.key === key)) s.consequences.push({ t: s.now, text, sev, key, ticket: affectedTicket(s, params), points }) },
  }
  try {
    const need = typeof a.tier === 'function' ? a.tier(w, params) : a.tier
    if (via !== 'team' && s.tier < need) return log(false, `Access is denied. "${a.label}" needs Tier ${need} rights; you have Tier ${s.tier}.`)
    if (via !== 'team' && a.on) {
      const d = dev(w, { device: a.on(params) })
      if (!mayReach(s, d)) return log(false, `Cannot reach ${d.name} over the network. Guide the user, go deskside, or fix its connection.`)
    }
    if (via !== 'team' && a.change?.(w, params) && !changeApproved(s)) c.warn(`${a.label} on shared infrastructure without an approved change.`, 'major', `change:${s.focus ?? 'none'}`, 12)
    return log(true, a.run(c, params))
  } catch (e) {
    if (e instanceof ActError) return log(false, e.message)
    throw e
  }
}

/** Short list used by the UI to grey out actions above the player's tier. */
export function tierNeeded(w: World, id: string, p: Params): number {
  const a = ACTIONS[id]
  if (!a) return 1
  try { return typeof a.tier === 'function' ? a.tier(w, p) : a.tier } catch { return 1 }
}
