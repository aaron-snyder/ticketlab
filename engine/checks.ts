import type { Device, Person, Share, World } from './types'
import { activeAdapter, activeIp, IP } from './world'

/** Derived behaviour. Nothing here is stored; every tool and every user reply reads the same answers. */

export const isServer = (d: Device) => d.kind === 'server'
export const apipa = (ip: string) => ip.startsWith('169.254.')

export function portFor(w: World, d: Device) { return w.ports.find(p => p.device === d.name) ?? null }

export function netUp(w: World, d: Device): boolean { return !d.security.isolated && linkUp(w, d) }
/** Ignores isolation, which keeps its management channel. */
function linkUp(w: World, d: Device): boolean {
  if (!d.power) return false
  const a = activeAdapter(d)
  if (!a || !a.ip || apipa(a.ip)) return false
  if (a.ip !== IP.gw && isServer(d)) return true
  if (a.kind === 'ethernet') { const port = portFor(w, d); if (port && (!port.up || port.vlan !== 30)) return false }
  if (a.kind === 'wifi' && d.wifi.certDays <= 0) return false
  if (w.printers.some(p => p.ip === a.ip)) return false
  if (duplicateIp(w, d)) return false
  return a.gateway === IP.gw
}

export function duplicateIp(w: World, d: Device): string | null {
  const ip = activeIp(d)
  if (!ip || apipa(ip)) return null
  const other = Object.values(w.devices).find(x => x !== d && x.power && activeIp(x) === ip)
  return other?.name ?? null
}

/** Remote management needs network to the device and a running OS. */
export function manageable(w: World, d: Device): boolean { return isServer(d) ? d.power : linkUp(w, d) && !d.security.recoveryMode }

export function dnsServerUp(w: World, ip: string): boolean {
  const host = ip === IP.dc01 ? 'DC01' : ip === IP.dc02 ? 'DC02' : null
  if (!host) return ['1.1.1.1', '8.8.8.8', '9.9.9.9'].includes(ip)
  const d = w.devices[host]
  return d.power && d.services.DNS.status === 'Running'
}

export const EXTERNAL: Record<string, string> = { 'www.example.com': '203.0.113.10', 'example.com': '203.0.113.10', 'cirrus365.example': '203.0.113.40', 'mail.cirrus365.example': '203.0.113.41', 'vendor-portal.example': '203.0.113.77' }

export type Lookup = { ok: true; ip: string; via: string; name: string } | { ok: false; reason: 'timeout' | 'nxdomain' | 'nonet'; via: string }

export function lookupVia(w: World, server: string, name: string): Lookup {
  if (!dnsServerUp(w, server)) return { ok: false, reason: 'timeout', via: server }
  const short = name.toLowerCase().replace(new RegExp(`\\.${w.org.domain.replace(/\./g, '\\.')}$`), '')
  if (server === IP.dc01 || server === IP.dc02) {
    let rec = w.dns.find(r => r.name === short)
    if (rec?.type === 'CNAME') rec = w.dns.find(r => r.name === rec!.data)
    if (rec) return { ok: true, ip: rec.data, via: server, name: `${short}.${w.org.domain}` }
  }
  // External names are answered from cache even while the circuit is down; reaching them is a separate question.
  if (Object.hasOwn(EXTERNAL, name.toLowerCase())) return { ok: true, ip: EXTERNAL[name.toLowerCase()], via: server, name }
  return { ok: false, reason: 'nxdomain', via: server }
}

export function resolve(w: World, d: Device, name: string): Lookup {
  const h = d.hosts.find(x => x.name === name.toLowerCase())
  if (h) return { ok: true, ip: h.ip, via: 'hosts file', name }
  if (/^\d+\.\d+\.\d+\.\d+$/.test(name)) return { ok: true, ip: name, via: 'literal', name }
  const a = activeAdapter(d)
  if (!a || !netUp(w, d)) return { ok: false, reason: 'nonet', via: '' }
  let last: Lookup = { ok: false, reason: 'timeout', via: a.dns[0] ?? '' }
  for (const s of a.dns) {
    const r = lookupVia(w, s, name)
    if (r.ok || r.reason === 'nxdomain') return r
    last = r
  }
  return last
}

export function hostByIp(w: World, ip: string): { kind: 'device'; d: Device } | { kind: 'printer'; name: string; up: boolean } | { kind: 'external' } | { kind: 'gateway' } | null {
  const d = Object.values(w.devices).find(x => activeIp(x) === ip)
  if (d) return { kind: 'device', d }
  const p = w.printers.find(x => x.ip === ip)
  if (p) return { kind: 'printer', name: p.name, up: p.online }
  if (ip === IP.gw || ip === '10.20.10.1' || ip === '10.20.40.1') return { kind: 'gateway' }
  if (Object.values(EXTERNAL).includes(ip) || ['1.1.1.1', '8.8.8.8', '9.9.9.9'].includes(ip)) return { kind: 'external' }
  return null
}

export function reachIp(w: World, d: Device | null, ip: string): boolean {
  if (d && !netUp(w, d)) return false
  const h = hostByIp(w, ip)
  if (!h) return false
  if (h.kind === 'external') return w.wan.up
  if (h.kind === 'printer') return h.up
  if (h.kind === 'gateway') return true
  return isServer(h.d) ? h.d.power : netUp(w, h.d)
}

export function webOk(w: World, d: Device): boolean { return netUp(w, d) && d.proxy === '' && resolve(w, d, 'www.example.com').ok && w.wan.up }

export function canLogon(w: World, sam: string, d: Device | null): { ok: boolean; why: string } {
  const u = w.ad.users[sam]
  if (!u) return { ok: false, why: 'unknown' }
  if (!u.enabled) return { ok: false, why: 'Your account has been disabled. Please see your system administrator.' }
  if (u.locked) return { ok: false, why: 'The referenced account is currently locked out and may not be logged on to.' }
  if (u.pwdExpired) return { ok: false, why: 'Your password has expired and must be changed.' }
  if (d) {
    if (!d.secureChannel || !w.ad.computers[d.name]?.enabled) return { ok: false, why: 'The trust relationship between this workstation and the primary domain failed.' }
    if (Math.abs(d.timeOffsetMin) > 5) return { ok: false, why: 'There is a time and/or date difference between the client and server.' }
  }
  return { ok: true, why: '' }
}

export function shareByPath(w: World, path: string): Share | undefined { return w.shares.find(s => s.path.toLowerCase() === path.toLowerCase()) }

export function canOpenShare(w: World, p: Person, d: Device, share: Share): { ok: boolean; why: string } {
  const r = resolve(w, d, share.server.toLowerCase())
  if (!r.ok || r.ip !== activeIp(w.devices[share.server])) return { ok: false, why: 'The network path was not found.' }
  const fs = w.devices[share.server]
  if (!fs.power || fs.services.LanmanServer?.status !== 'Running') return { ok: false, why: 'The network path was not found.' }
  if (!p.token.includes(share.rw) && !p.token.includes(share.ro)) return { ok: false, why: 'Access is denied.' }
  return { ok: true, why: '' }
}

export function shareDisk(w: World, s: Share) { const d = w.devices[s.server]; return d.disks.find(x => x.letter === 'D:') ?? d.disks[0] }
export function canSaveShare(w: World, p: Person, d: Device, s: Share) {
  const o = canOpenShare(w, p, d, s)
  if (!o.ok) return o
  if (shareDisk(w, s).freeGb < 5) return { ok: false, why: 'There is not enough space on the disk.' }
  if (!p.token.includes(s.rw)) return { ok: false, why: 'You need permission to perform this action.' }
  return { ok: true, why: '' }
}

export function canPrint(w: World, d: Device, printerName?: string): { ok: boolean; why: string } {
  const dp = printerName ? d.printers.find(x => x.name === printerName) : d.printers.find(x => x.isDefault)
  if (!dp) return { ok: false, why: 'No printer installed.' }
  const p = w.printers.find(x => x.name === dp.name)
  if (!p) return { ok: false, why: 'That is a virtual printer.' }
  if (d.services.Spooler.status !== 'Running') return { ok: false, why: 'The local print spooler service is not running.' }
  if (dp.offlineMode) return { ok: false, why: 'Printer shows offline.' }
  if (!dp.driverOk) return { ok: false, why: 'Driver is unavailable.' }
  if (dp.port !== p.ip) return { ok: false, why: 'Printer not responding.' }
  if (w.devices[p.server].services.Spooler.status !== 'Running') return { ok: false, why: 'The print server is not available.' }
  if (!p.online) return { ok: false, why: 'Printer offline.' }
  if (p.paused) return { ok: false, why: 'The queue is paused.' }
  if (p.paper !== 'OK') return { ok: false, why: p.paper === 'Jam' ? 'Paper jam.' : 'Out of paper.' }
  if (p.jobs.some(j => j.status === 'Error')) return { ok: false, why: 'The document is stuck in the queue.' }
  return { ok: true, why: '' }
}

export function mailOk(w: World, sam: string): { ok: boolean; why: string } {
  const b = w.mail.boxes[sam]
  if (!b) return { ok: false, why: 'No mailbox.' }
  if (b.license !== 'Cirrus Business') return { ok: false, why: 'This account does not have a mail licence.' }
  if (b.blocked) return { ok: false, why: 'Sign-in is blocked.' }
  if (b.usedGb >= b.quotaGb && !b.archive) return { ok: false, why: 'Mailbox full.' }
  return { ok: true, why: '' }
}

export function lobHost(w: World) { return w.org.lob.name.toLowerCase().replace(/\s+/g, '') }
export function lobApp(w: World, d: Device) { return d.apps.find(a => a.name === `${w.org.lob.name} Client`) }
export function lobOk(w: World, d: Device): { ok: boolean; why: string } {
  const a = lobApp(w, d)
  if (!a || a.state === 'missing') return { ok: false, why: 'The app is not installed.' }
  if (a.state !== 'ok') return { ok: false, why: 'The app will not open.' }
  const r = resolve(w, d, lobHost(w))
  if (!r.ok || r.ip !== IP.app01) return { ok: false, why: 'Cannot reach server.' }
  const s = w.devices.APP01
  if (!s.power || s.services.LobService.status !== 'Running') return { ok: false, why: 'Cannot connect to application server.' }
  return { ok: true, why: '' }
}

export function vpnOk(w: World, p: Person, d: Device) {
  if (!w.ad.users[p.sam]?.groups.includes('VPN Users')) return { ok: false, why: 'Access denied by policy.' }
  if (!d.vpn.profile) return { ok: false, why: 'No VPN profile.' }
  if (d.vpn.certDays <= 0) return { ok: false, why: 'Certificate expired.' }
  return { ok: true, why: '' }
}

export function dhcpFree(w: World) { const s = w.scopes[0]; return s.total - s.used }

/** What address a DHCP client would get right now. */
export function leaseFor(w: World, d: Device): { ip: string; gateway: string; dns: string[] } {
  const fail = { ip: `169.254.${(d.name.charCodeAt(d.name.length - 1) * 7) % 250}.${(d.name.length * 31) % 250}`, gateway: '', dns: [] as string[] }
  const a = activeAdapter(d)
  if (!a) return fail
  if (d.services.Dhcp.status !== 'Running') return fail
  if (a.kind === 'ethernet') { const port = portFor(w, d); if (port && (!port.up || port.vlan !== 30)) return fail }
  if (a.kind === 'wifi' && d.wifi.certDays <= 0) return fail
  const rogue = w.ports.find(p => p.desc.includes('Unknown device') && p.up)
  if (rogue && !isServer(d)) return { ip: `192.168.1.${20 + (d.name.charCodeAt(d.name.length - 1) % 60)}`, gateway: '192.168.1.1', dns: ['192.168.1.1'] }
  if (w.devices.DC01.services.DHCPServer.status !== 'Running' || !w.devices.DC01.power || !w.scopes[0].active) return fail
  if (dhcpFree(w) <= 0) return fail
  const n = Number(d.name.replace(/\D/g, '')) - 1001
  let ip = `10.20.30.${21 + n}`
  if (Object.values(w.devices).some(x => x !== d && activeIp(x) === ip)) ip = `10.20.30.${150 + n}`
  return { ip, gateway: w.scopes[0].gateway, dns: [...w.scopes[0].dns] }
}
