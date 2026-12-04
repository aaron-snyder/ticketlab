import { act, findUser, ActError, mayReach } from './actions'
import { activeAdapter, activeIp, IP, person } from './world'
import { apipa, hostByIp, isServer, lookupVia, reachIp, resolve, shareByPath, type Lookup } from './checks'
import type { Device, ShiftState, World } from './types'
import { clock, see, type ViewCtx } from './views'

/**
 * The simulated shell. It is a table of pure functions over World. Nothing here can start a process: this folder is lint-banned from Node APIs.
 */
export interface TermResult { out: string; ok: boolean; facts: string[]; on: string; clear?: boolean }
export const ADMIN = 'ADMIN-WS'

interface T { s: ShiftState; w: World; v: ViewCtx; on: string; dev: Device | null; args: string[]; opt: Record<string, string>; raw: string; setOn: (n: string) => void }
type Cmd = { help: string; run: (t: T) => string; group: string }

// ---------- parsing ----------
export function tokenize(line: string): string[] {
  const out: string[] = []
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g
  let m: RegExpExecArray | null
  while ((m = re.exec(line))) out.push(m[1] ?? m[2] ?? m[3])
  return out
}
function parse(tokens: string[]) {
  const args: string[] = [], opt: Record<string, string> = {}
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]
    if (/^-[A-Za-z]/.test(t)) {
      const key = t.slice(1).toLowerCase()
      const next = tokens[i + 1]
      if (next !== undefined && !/^-[A-Za-z]/.test(next) && !['lockedout', 'force', 'reset', 'recurse', 'repair', 'all', 'a', 't', 'online', 'forcediscover', 'verbose', 'sync'].includes(key)) { opt[key] = next; i++ } else opt[key] = 'true'
    } else args.push(t)
  }
  return { args, opt }
}
const col = (rows: string[][], head?: string[]) => {
  const all = head ? [head, head.map(h => '-'.repeat(h.length)), ...rows] : rows
  const w = all[0].map((_, i) => Math.max(...all.map(r => (r[i] ?? '').length)))
  return all.map(r => r.map((c, i) => (i === r.length - 1 ? c : c.padEnd(w[i]))).join('  ')).join('\n')
}
const fail = (m: string): never => { throw new ActError(m) }

function target(t: T, name?: string): Device {
  const n = (name ?? t.opt.computername ?? t.opt.server ?? t.opt.s ?? '').replace(/^\\\\/, '').toUpperCase()
  if (n && n !== 'LOCALHOST' && n !== '.') {
    if (!Object.hasOwn(t.w.devices, n)) return fail(`Cannot find the computer '${n}'. Verify that the name is correct.`)
    const d = t.w.devices[n]
    if (!mayReach(t.s, d)) return fail(`Connecting to remote server ${n} failed: the WinRM client cannot complete the operation. Verify that the machine is online.`)
    if (isServer(d) && t.s.tier < 2) return fail(`Connecting to remote server ${n} failed: Access is denied.`)
    return d
  }
  return t.dev ?? fail('This is your admin workstation. Connect first with Enter-PSSession <computer>, or add -ComputerName <computer>.')
}
const act1 = (t: T, id: string, p: Record<string, string | number | boolean>) => {
  const r = act(t.s, id, p, 'terminal')
  if (!r.ok) return fail(r.msg)
  return r.msg
}
/** Network vantage point: the remote machine, or the admin workstation (always healthy, uses DC01). */
function lookup(t: T, name: string, server?: string): Lookup {
  if (server) return lookupVia(t.w, server, name)
  if (t.dev) return resolve(t.w, t.dev, name)
  const a = lookupVia(t.w, IP.dc01, name)
  return a.ok || a.reason === 'nxdomain' ? a : lookupVia(t.w, IP.dc02, name)
}
const domainTest = (t: T) => new RegExp(`\\.${t.w.org.domain.replace(/\./g, '\\.')}$`)

function pingLines(t: T, host: string) {
  const r = lookup(t, host)
  const short = host.toLowerCase().replace(domainTest(t), '')
  if (!r.ok) { t.v.emit(`ping|${t.on}|${short}|noname`); return `Ping request could not find host ${host}. Please check the name and try again.` }
  const ok = reachIp(t.w, t.dev, r.ip)
  t.v.emit(`ping|${t.on}|${short}|${ok ? 'ok' : 'fail'}`)
  t.v.emit(`pingip|${t.on}|${short}|${r.ip}`)
  const name = r.ip === host ? host : `${host} [${r.ip}]`
  const ext = hostByIp(t.w, r.ip)?.kind === 'external'
  const line = ok ? `Reply from ${r.ip}: bytes=32 time=${ext ? 14 : 1}ms TTL=${ext ? 54 : 127}` : 'Request timed out.'
  return `Pinging ${name} with 32 bytes of data:\n${[line, line, line, line].join('\n')}\n\nPing statistics for ${r.ip}:\n    Packets: Sent = 4, Received = ${ok ? 4 : 0}, Lost = ${ok ? 0 : 4} (${ok ? 0 : 100}% loss)`
}

function ipconfigText(t: T, d: Device, all: boolean) {
  see.net(t.v, d)
  const dom = t.w.org.domain
  const parts = d.adapters.map(a => {
    const head = `${a.kind === 'wifi' ? 'Wireless LAN' : 'Ethernet'} adapter ${a.name}:\n`
    if (!a.enabled) return `${head}\n   Media State . . . . . . . . . . . : Media disconnected (adapter disabled)`
    if (!a.link) return `${head}\n   Media State . . . . . . . . . . . : Media disconnected`
    const rows = [...(all ? [`   Physical Address. . . . . . . . . : ${a.mac}`, `   DHCP Enabled. . . . . . . . . . . : ${a.dhcp ? 'Yes' : 'No'}`] : [`   Connection-specific DNS Suffix  . : ${dom}`]), `   ${apipa(a.ip) ? 'Autoconfiguration IPv4 Address. . ' : 'IPv4 Address. . . . . . . . . . . '}: ${a.ip}`, `   Subnet Mask . . . . . . . . . . . : ${apipa(a.ip) ? '255.255.0.0' : a.mask}`, `   Default Gateway . . . . . . . . . : ${a.gateway}`]
    if (all) rows.push(`   DNS Servers . . . . . . . . . . . : ${a.dns.join('\n                                       ') || '(none)'}`)
    return `${head}\n${rows.join('\n')}`
  })
  return `Windows IP Configuration\n\n   Host Name . . . . . . . . . . . . : ${d.name}\n\n${parts.join('\n\n')}`
}

/** Linear wildcard match. */
export function glob(pattern: string, name: string): boolean {
  const parts = pattern.toLowerCase().split('*'), n = name.toLowerCase()
  if (!n.startsWith(parts[0])) return false
  let at = parts[0].length
  for (const p of parts.slice(1, -1)) { const i = n.indexOf(p, at); if (i < 0) return false; at = i + p.length }
  const last = parts[parts.length - 1]
  return n.length - last.length >= at && n.endsWith(last)
}

function services(t: T, d: Device, filter?: string) {
  const names = Object.keys(d.services).filter(n => !filter || n.toLowerCase() === filter.toLowerCase() || (filter.includes('*') && glob(filter, n)))
  if (!names.length) return fail(`Get-Service : Cannot find any service with service name '${filter}'.`)
  for (const n of names) see.svc(t.v, d, n)
  return col(names.map(n => [d.services[n].status, n, d.services[n].display, d.services[n].startup]), ['Status', 'Name', 'DisplayName', 'StartType'])
}
const ident = (t: T) => t.opt.identity ?? t.args[0] ?? fail('Cannot process command: missing mandatory parameter Identity.')
const svcName = (t: T) => t.opt.name ?? t.args[0] ?? fail('Missing mandatory parameter Name.')
const onServerOrRead = (t: T) => { if (t.s.tier < 2) fail('Access is denied.') }

const CMDS: Record<string, Cmd> = {
  help: { group: 'Shell', help: 'List commands', run: () => { const g: Record<string, string[]> = {}; for (const [k, c] of Object.entries(CMDS)) (g[c.group] ??= []).push(`  ${DISPLAY[k] ?? k}`.padEnd(38) + c.help); return Object.entries(g).map(([k, v]) => `${k}\n${v.join('\n')}`).join('\n\n') } },
  cls: { group: 'Shell', help: 'Clear the screen', run: () => '' },
  'enter-pssession': { group: 'Shell', help: 'Open a session on a computer', run: t => { const d = target(t, t.opt.computername ?? t.args[0] ?? fail('Which computer?')); if (isServer(d) && t.s.tier < 3) fail(`Access is denied. Server sessions need Tier 3 rights.`); t.setOn(d.name); return `Connected to ${d.name}. Type exit to return.` } },
  exit: { group: 'Shell', help: 'Leave the remote session', run: t => { t.setOn(ADMIN); return 'Back on your admin workstation.' } },
  hostname: { group: 'System', help: 'Computer name', run: t => t.on },
  whoami: { group: 'System', help: 'Current user (/groups)', run: t => { const me = `${t.w.org.netbios.toLowerCase()}\\tech.tier${t.s.tier}`; if (!t.args.includes('/groups')) return me; if (!t.dev?.ownerId) return `${me}\nGROUP: Support-Tier${t.s.tier}`; const p = person(t.w, t.dev.ownerId); see.groups(t.v, p.sam); for (const g of t.w.ad.users[p.sam].groups) if (!p.token.includes(g)) { t.v.emit(`token|${p.sam}|stale|true`) } return `Signed-in user token (${p.sam}):\n${p.token.map(g => `  ${t.w.org.netbios}\\${g}`).join('\n')}` } },
  systeminfo: { group: 'System', help: 'OS, model, memory, boot time', run: t => { const d = target(t); see.disk(t.v, d); t.v.emit(`reboot|${d.name}|${d.pendingReboot}`); return col([['Host Name:', d.name], ['OS Name:', d.os], ['OS Version:', `10.0.${d.build}`], ['System Model:', d.model], ['System Boot Time:', clock(d.bootedAt)], ['Total Physical Memory:', `${d.memGb * 1024} MB`], ['Domain:', t.w.org.domain], ['Restart pending:', d.pendingReboot ? 'Yes' : 'No']]) } },
  date: { group: 'System', help: 'Clock on this machine', run: t => { const d = t.dev; const off = d?.timeOffsetMin ?? 0; if (d) t.v.emit(`clock|${d.name}|${Math.abs(off) > 5 ? 'wrong' : 'ok'}`); return `Current time on ${t.on}: ${clock(t.s.now + off)}   (domain time ${clock(t.s.now)})` } },
  tasklist: { group: 'System', help: 'Running processes', run: t => { const d = target(t); for (const x of d.processes) t.v.emit(`proc|${d.name}|${x.name}|${x.cpu > 60 ? 'high' : 'normal'}`); return col(d.processes.map(x => [x.name, String(x.pid), `${x.cpu}%`, `${x.mem} MB`]), ['Image Name', 'PID', 'CPU', 'Mem Usage']) } },
  taskkill: { group: 'System', help: 'taskkill /im name.exe /f', run: t => { const i = t.args.findIndex(a => /^\/(im|pid)$/i.test(a)); const n = i >= 0 ? t.args[i + 1] : undefined; if (!n) fail('ERROR: Invalid syntax. Use /IM or /PID.'); return act1(t, 'dev.proc.kill', { device: target(t).name, name: n! }) } },
  shutdown: { group: 'System', help: 'shutdown /r', run: t => { if (!t.args.some(a => a.toLowerCase() === '/r')) fail('Only restart (/r) is allowed here.'); const i = t.args.findIndex(a => a.toLowerCase() === '/m'); return act1(t, 'dev.reboot', { device: target(t, i >= 0 ? t.args[i + 1] : undefined).name }) } },
  chkdsk: { group: 'System', help: 'Read-only disk check', run: t => { const d = target(t); see.disk(t.v, d); const k = d.disks[0]; return k.health === 'Healthy' ? 'Windows has scanned the file system and found no problems.\n0 KB in bad sectors.' : `Windows found problems with the disk.\n${4096} KB in bad sectors.\nDrive self-test reports: ${k.health}.` } },
  sfc: { group: 'System', help: 'sfc /scannow', run: t => { target(t); return 'Verification 100% complete.\nWindows Resource Protection did not find any integrity violations.' } },
  dism: { group: 'System', help: 'Component store health', run: t => { const d = target(t); t.v.emit(`upd|${d.name}|corrupt|${d.updates.cacheCorrupt}`); return d.updates.cacheCorrupt ? 'The component store is repairable.\nSoftwareDistribution download cache: hash mismatch on 3 payloads.' : 'No component store corruption detected.' } },
  wmic: { group: 'System', help: 'wmic diskdrive get status', run: t => { const d = target(t); see.disk(t.v, d); return `Status\n${d.disks[0].health === 'Healthy' ? 'OK' : 'Pred Fail'}` } },
  ipconfig: {
    group: 'Network', help: '/all /release /renew /flushdns', run: t => {
      const f = (t.args[0] ?? '').toLowerCase()
      const d = target(t)
      if (f === '/flushdns') return act1(t, 'dev.dns.flush', { device: d.name })
      if (f === '/renew') return `${act1(t, 'dev.ip.renew', { device: d.name })}\n\n${ipconfigText(t, d, false)}`
      if (f === '/release') { const a = activeAdapter(d); if (a?.dhcp) { if (!t.s.hands.includes(d.name)) fail(`Releasing the address would cut your own session to ${d.name}. Use /renew.`); a.ip = '0.0.0.0' } return ipconfigText(t, d, false) }
      return ipconfigText(t, d, f === '/all')
    },
  },
  ping: { group: 'Network', help: 'Test reachability', run: t => pingLines(t, t.args.find(a => !a.startsWith('/')) ?? fail('Usage: ping <host>')) },
  tracert: { group: 'Network', help: 'Trace the path', run: t => { const h = t.args[0] ?? fail('Usage: tracert <host>'); const r = lookup(t, h); if (!r.ok) return `Unable to resolve target system name ${h}.`; const ok = reachIp(t.w, t.dev, r.ip), ext = hostByIp(t.w, r.ip)?.kind === 'external'; const hops = ['  1    <1 ms    <1 ms    <1 ms  10.20.30.1']; if (ext) { t.v.emit(`tracert|${t.on}|${t.w.wan.up ? 'ok' : 'stops at carrier'}`); hops.push('  2     1 ms     1 ms     1 ms  edge-router (203.0.113.1)'); hops.push(t.w.wan.up ? '  3     9 ms     9 ms     8 ms  carrier gateway' : `  3     *        *        *     Request timed out. (${t.w.wan.provider})`); if (t.w.wan.up) hops.push(`  4    14 ms    14 ms    13 ms  ${r.ip}`) } else hops.push(ok ? `  2     1 ms     1 ms     1 ms  ${r.ip}` : '  2     *        *        *     Request timed out.'); return `Tracing route to ${h} [${r.ip}]\n\n${hops.join('\n')}` } },
  nslookup: {
    group: 'Network', help: 'nslookup <name> [server]', run: t => {
      const n = t.args[0] ?? fail('Usage: nslookup <name> [server]')
      let sv = t.args[1]
      if (sv && t.w.devices[sv.toUpperCase()]) sv = activeIp(t.w.devices[sv.toUpperCase()])
      const used = sv ?? (t.dev ? activeAdapter(t.dev)?.dns[0] ?? '(none)' : IP.dc01)
      const r = lookup(t, n, sv)
      const short = n.toLowerCase().replace(domainTest(t), '')
      const first = sv || !t.dev ? used : r.via || used
      const head = `Server:  ${used === IP.dc01 ? `dc01.${t.w.org.domain}` : used === IP.dc02 ? `dc02.${t.w.org.domain}` : 'UnKnown'}\nAddress:  ${used}\n`
      // nslookup asks the first configured server; show its timeout even when a secondary would answer.
      if (!sv && !lookupOk(t, used)) { t.v.emit(`dnsq|${t.on}|${short}|timeout`); t.v.emit(`dnsserver|${used}|down`); return `DNS request timed out.\n    timeout was 2 seconds.\nServer:  UnKnown\nAddress:  ${used}\n\n*** Request to UnKnown timed-out` }
      if (!r.ok) { t.v.emit(`dnsq|${t.on}|${short}|${r.reason}`); if (r.reason === 'timeout') t.v.emit(`dnsserver|${first}|down`); return `${head}\n*** ${r.reason === 'nxdomain' ? `can't find ${n}: Non-existent domain` : 'Request timed-out'}` }
      t.v.emit(`dnsq|${t.on}|${short}|${r.ip}`)
      return `${head}\nName:    ${r.name}\nAddress:  ${r.ip}`
    },
  },
  netstat: { group: 'Network', help: 'Active connections', run: t => { const d = target(t); const bad = d.security.threats.some(x => x.state === 'Active'); if (bad) t.v.emit(`netstat|${d.name}|suspicious`); return col([['TCP', `${activeIp(d)}:49701`, `${IP.fs01}:445`, 'ESTABLISHED'], ['TCP', `${activeIp(d)}:49712`, '203.0.113.40:443', 'ESTABLISHED'], ...(bad ? [['TCP', `${activeIp(d)}:49833`, '198.51.100.66:8443', 'ESTABLISHED  updtr32.exe']] : [])], ['Proto', 'Local Address', 'Foreign Address', 'State']) } },
  arp: { group: 'Network', help: 'arp -a', run: t => { const d = target(t); const rows = [[IP.gw, '3c-52-aa-00-00-01'], ...Object.values(t.w.devices).filter(x => !isServer(x) && activeIp(x) && !apipa(activeIp(x))).slice(0, 6).map(x => [activeIp(x), activeAdapter(x)!.mac.toLowerCase()])]; const dups = Object.values(t.w.devices).filter(x => x !== d && activeIp(x) === activeIp(d)); if (dups.length) { t.v.emit(`dup|${d.name}|${dups[0].name}`); rows.push([activeIp(d), `${activeAdapter(dups[0])!.mac.toLowerCase()}  <-- same address as this computer`]) } const p = t.w.printers.find(x => x.ip === activeIp(d)); if (p) { t.v.emit(`dup|${d.name}|${p.name}`) } return col(rows, ['Internet Address', 'Physical Address']) } },
  netsh: { group: 'Network', help: 'netsh wlan show interfaces | winhttp show proxy', run: t => { const d = target(t); if (/proxy/i.test(t.raw)) { t.v.emit(`proxy|${d.name}|${d.proxy || 'none'}`); return d.proxy ? `Current WinHTTP proxy settings:\n    Proxy Server(s) :  ${d.proxy}` : 'Direct access (no proxy server).' } const a = d.adapters.find(x => x.kind === 'wifi'); if (!a) return 'There is no wireless interface on the system.'; t.v.emit(`wificert|${d.name}|${d.wifi.certDays <= 0 ? 'expired' : 'valid'}`); return col([['Name', a.name], ['State', a.enabled && a.link ? 'connected' : 'disconnected'], ['SSID', a.ssid ?? ''], ['Authentication', 'WPA3-Enterprise'], ['Client certificate', d.wifi.certDays <= 0 ? `EXPIRED ${-d.wifi.certDays} days ago` : `valid, ${d.wifi.certDays} days`]]) } },
  'test-netconnection': { group: 'Network', help: 'Test-NetConnection <host> -Port n', run: t => { const h = t.opt.computername ?? t.args[0] ?? fail('Missing host'); const r = lookup(t, h); if (!r.ok) { t.v.emit(`ping|${t.on}|${h.toLowerCase()}|noname`); return `WARNING: Name resolution of ${h} failed` } const h2 = hostByIp(t.w, r.ip); let ok = reachIp(t.w, t.dev, r.ip); const port = t.opt.port; if (ok && port && h2?.kind === 'device') { const sv = h2.d.services; if (port === '445') ok = sv.LanmanServer?.status === 'Running'; if (port === '53') ok = sv.DNS?.status === 'Running'; if (port === '443' && sv.W3SVC) ok = sv.W3SVC.status === 'Running'; if (port === '8200') ok = sv.LobService?.status === 'Running' } t.v.emit(`tnc|${t.on}|${h.toLowerCase()}|${port ?? 'icmp'}|${ok}`); return col([['ComputerName', ': ' + h], ['RemoteAddress', ': ' + r.ip], ...(port ? [['RemotePort', ': ' + port], ['TcpTestSucceeded', `: ${ok ? 'True' : 'False'}`]] : [['PingSucceeded', `: ${ok ? 'True' : 'False'}`]])]) } },
  'resolve-dnsname': { group: 'Network', help: 'Resolve-DnsName <name> [-Server ip]', run: t => { const n = t.opt.name ?? t.args[0] ?? fail('Missing name'); let sv = t.opt.server; if (sv && t.w.devices[sv.toUpperCase()]) sv = activeIp(t.w.devices[sv.toUpperCase()]); const r = lookup(t, n, sv); const short = n.toLowerCase().replace(domainTest(t), ''); t.v.emit(`dnsq|${t.on}|${short}|${r.ok ? r.ip : r.reason}`); if (!r.ok && r.reason === 'timeout' && r.via) t.v.emit(`dnsserver|${r.via}|down`); if (!r.ok) return fail(`Resolve-DnsName : ${n} : ${r.reason === 'nxdomain' ? 'DNS name does not exist' : 'This operation returned because the timeout period expired'}`); return col([[n, 'A', r.ip, r.via]], ['Name', 'Type', 'IPAddress', 'AnsweredBy']) } },
  'clear-dnsclientcache': { group: 'Network', help: 'Flush resolver cache', run: t => act1(t, 'dev.dns.flush', { device: target(t).name }) || '' },
  'get-netadapter': { group: 'Network', help: 'Adapters', run: t => { const d = target(t); see.net(t.v, d); return col(d.adapters.map(a => [a.name, a.enabled ? (a.link ? 'Up' : 'Disconnected') : 'Disabled', a.mac]), ['Name', 'Status', 'MacAddress']) } },
  'enable-netadapter': { group: 'Network', help: 'Enable-NetAdapter -Name x', run: t => act1(t, 'dev.adapter', { device: target(t).name, adapter: t.opt.name ?? t.args[0] ?? '', enabled: true }) },
  'disable-netadapter': { group: 'Network', help: 'Disable-NetAdapter -Name x', run: t => act1(t, 'dev.adapter', { device: target(t).name, adapter: t.opt.name ?? t.args[0] ?? '', enabled: false }) },
  'get-dnsclientserveraddress': { group: 'Network', help: 'Client DNS servers', run: t => { const d = target(t); see.net(t.v, d); return col(d.adapters.map(a => [a.name, a.dns.join(', ') || '(none)']), ['InterfaceAlias', 'ServerAddresses']) } },
  'set-dnsclientserveraddress': { group: 'Network', help: '-ServerAddresses ip | -ResetServerAddresses', run: t => { const d = target(t); if ('resetserveraddresses' in t.opt) return act1(t, 'dev.dns.auto', { device: d.name }); return act1(t, 'dev.dns.set', { device: d.name, dns: (t.opt.serveraddresses ?? '').split(',')[0] }) } },
  'get-service': { group: 'Services', help: 'Get-Service [name] [-ComputerName pc]', run: t => services(t, target(t), t.opt.name ?? t.args[0]) },
  'start-service': { group: 'Services', help: 'Start a service', run: t => act1(t, 'svc.start', { device: target(t).name, name: svcName(t) }) },
  'stop-service': { group: 'Services', help: 'Stop a service', run: t => act1(t, 'svc.stop', { device: target(t).name, name: svcName(t) }) },
  'restart-service': { group: 'Services', help: 'Restart a service', run: t => act1(t, 'svc.restart', { device: target(t).name, name: svcName(t) }) },
  'set-service': { group: 'Services', help: 'Set-Service name -StartupType Automatic', run: t => act1(t, 'svc.startup', { device: target(t).name, name: svcName(t), startup: t.opt.startuptype ?? '' }) },
  sc: { group: 'Services', help: 'sc [\\\\pc] query|start|stop <name>', run: t => { const a = [...t.args]; const m = a[0]?.startsWith('\\\\') ? a.shift() : undefined; const d = target(t, m); const [verb, name] = a; if (verb === 'query') return services(t, d, name); if (verb === 'start' || verb === 'stop') return act1(t, `svc.${verb}`, { device: d.name, name: name ?? '' }); return fail('Usage: sc [\\\\pc] query|start|stop <name>') } },
  'get-process': { group: 'System', help: 'Processes', run: t => CMDS.tasklist.run(t) },
  'stop-process': { group: 'System', help: 'Stop-Process -Name x', run: t => act1(t, 'dev.proc.kill', { device: target(t).name, name: t.opt.name ?? t.opt.id ?? t.args[0] ?? '' }) },
  'restart-computer': { group: 'System', help: 'Restart a computer', run: t => act1(t, 'dev.reboot', { device: target(t).name }) },
  'get-volume': { group: 'System', help: 'Free space', run: t => { const d = target(t); see.disk(t.v, d); return col(d.disks.map(k => [k.letter, `${k.freeGb.toFixed(1)} GB`, `${k.sizeGb} GB`, k.health]), ['Drive', 'SizeRemaining', 'Size', 'Health']) } },
  'get-physicaldisk': { group: 'System', help: 'Drive health', run: t => { const d = target(t); see.disk(t.v, d); return col(d.disks.map(k => [k.letter, k.health]), ['Drive', 'HealthStatus']) } },
  'get-winevent': { group: 'System', help: 'Get-WinEvent -LogName System', run: t => { const d = target(t); const log = t.opt.logname ?? t.args[0] ?? 'System'; see.evt(t.v, d, ['System', 'Application', 'Security'].find(x => x.toLowerCase() === log.toLowerCase())); const ev = d.events.filter(e => e.log.toLowerCase() === log.toLowerCase()).sort((a, b) => b.t - a.t); return ev.length ? col(ev.map(e => [clock(e.t), String(e.id), e.level, `${e.source}: ${e.msg}`]), ['TimeCreated', 'Id', 'Level', 'Message']) : `No events were found in ${log}.` } },
  'get-eventlog': { group: 'System', help: 'Same as Get-WinEvent', run: t => CMDS['get-winevent'].run(t) },
  gpupdate: { group: 'Directory & policy', help: 'gpupdate /force', run: t => act1(t, 'dev.gpupdate', { device: target(t).name }) },
  gpresult: { group: 'Directory & policy', help: 'gpresult /r', run: t => { const d = target(t); t.v.emit(`adc|${d.name}|ou|${t.w.ad.computers[d.name].ou}`); for (const g of d.gpo.applied) t.v.emit(`gpr|${d.name}|${g}`); return `RSoP data for ${d.name}\n  OU: ${t.w.ad.computers[d.name].ou}\n  Last refresh: ${clock(d.gpo.lastRefresh)}\n  Applied Group Policy Objects\n${d.gpo.applied.map(g => `    ${g}`).join('\n')}` } },
  w32tm: { group: 'Directory & policy', help: 'w32tm /query /status | /resync', run: t => { const d = target(t); if (/resync/i.test(t.raw)) return act1(t, 'dev.time.sync', { device: d.name }); t.v.emit(`clock|${d.name}|${Math.abs(d.timeOffsetMin) > 5 ? 'wrong' : 'ok'}`); see.svc(t.v, d, 'W32Time'); return d.services.W32Time.status === 'Running' ? `Source: DC01\nPhase Offset: ${d.timeOffsetMin * 60}s` : 'The following error occurred: The service has not been started. (0x80070426)' } },
  'test-computersecurechannel': { group: 'Directory & policy', help: 'Test or -Repair domain trust', run: t => { const d = target(t); if (t.opt.repair) return act1(t, 'dev.trust.repair', { device: d.name }); t.v.emit(`trust|${d.name}|${d.secureChannel}`); return d.secureChannel ? 'True' : 'False' } },
  klist: { group: 'Directory & policy', help: 'klist purge', run: t => { target(t); return /purge/i.test(t.raw) ? 'Ticket(s) purged! Group membership still comes from the sign-in token.' : 'Cached Tickets: (3)' } },
  net: { group: 'Directory & policy', help: 'net user <name> /domain | net use', run: t => { const [a, b, c] = t.args; if (a === 'user' && b) { const u = findUser(t.w, b); see.ad(t.v, u.sam); see.groups(t.v, u.sam); return col([['User name', u.sam], ['Full Name', u.name], ['Account active', u.enabled ? (u.locked ? 'Locked' : 'Yes') : 'No'], ['Password expired', u.pwdExpired ? 'Yes' : 'No'], ['Comment', u.description], ['Global Group memberships', u.groups.map(g => `*${g}`).join(' ')]]) } if (a === 'use') { const d = target(t); if (b && c === '/delete') return act1(t, 'dev.drive.unmap', { device: d.name, letter: b }); if (b && c) return act1(t, 'dev.drive.map', { device: d.name, letter: b, path: c }); for (const x of d.drives) t.v.emit(`drive|${d.name}|${x.letter}|${x.connected ? x.path : 'disconnected'}`); if (!d.drives.some(x => x.letter === 'S:')) t.v.emit(`drive|${d.name}|S:|missing`); return d.drives.length ? col(d.drives.map(x => [x.connected ? 'OK' : 'Disconnected', x.letter, x.path]), ['Status', 'Local', 'Remote']) : 'There are no entries in the list.' } if (a === 'view') { const s = shareByPath(t.w, b ?? ''); return s ? s.folders.filter(f => f.present).map(f => f.name).join('\n') : 'System error 53: The network path was not found.' } return fail('Usage: net user <name> | net use [letter path]') } },
  dir: { group: 'System', help: 'dir \\\\FS01\\Share', run: t => { const p = (t.args[0] ?? '').replace(/\\$/, ''); const s = shareByPath(t.w, p); if (!s) { for (const x of t.w.shares) if (p.toLowerCase().startsWith(x.path.toLowerCase())) return 'File Not Found'; return 'The network path was not found.' } const via = t.dev ? resolve(t.w, t.dev, 'fs01') : lookup(t, 'fs01'); if (!via.ok || via.ip !== IP.fs01) return 'The network path was not found.'; for (const f of s.folders) t.v.emit(`folder|${s.name}/${f.name}|${f.present ? 'present' : 'missing'}`); if (t.dev?.ownerId) { const q = person(t.w, t.dev.ownerId); const ok = q.token.includes(s.rw) || q.token.includes(s.ro); t.v.emit(`access|${q.sam}|${s.name}|${ok}`); if (!ok) return 'Access is denied.' } return s.folders.filter(f => f.present).map(f => `<DIR>  ${f.name}`).join('\n') } },
  'get-aduser': { group: 'Directory & policy', help: 'Get-ADUser <name>', run: t => { const u = findUser(t.w, ident(t)); see.ad(t.v, u.sam); return col([['Name', ': ' + u.name], ['SamAccountName', ': ' + u.sam], ['Enabled', ': ' + (u.enabled ? 'True' : 'False')], ['LockedOut', ': ' + (u.locked ? 'True' : 'False')], ['BadLogonCount', ': ' + u.badPwd], ['LastBadPasswordFrom', ': ' + u.badPwdFrom], ['PasswordExpired', ': ' + (u.pwdExpired ? 'True' : 'False')], ['PasswordLastSet', `: ${u.pwdAgeDays} days ago`], ['DistinguishedName', `: CN=${u.name},${u.ou}`], ['Description', ': ' + u.description]]) } },
  'search-adaccount': { group: 'Directory & policy', help: 'Search-ADAccount -LockedOut', run: t => { const l = Object.values(t.w.ad.users).filter(u => (t.opt.lockedout ? u.locked : t.opt.accountdisabled ? !u.enabled : t.opt.passwordexpired ? u.pwdExpired : false)); for (const u of l) see.ad(t.v, u.sam); return l.length ? col(l.map(u => [u.sam, u.name, u.badPwdFrom]), ['SamAccountName', 'Name', 'From']) : '(no matching accounts)' } },
  'unlock-adaccount': { group: 'Directory & policy', help: 'Unlock-ADAccount <name>', run: t => act1(t, 'ad.unlock', { sam: ident(t) }) },
  'set-adaccountpassword': { group: 'Directory & policy', help: 'Set-ADAccountPassword <name> -Reset', run: t => act1(t, 'ad.reset', { sam: ident(t) }) },
  'enable-adaccount': { group: 'Directory & policy', help: 'Enable an account', run: t => act1(t, 'ad.enable', { sam: ident(t) }) },
  'disable-adaccount': { group: 'Directory & policy', help: 'Disable an account', run: t => act1(t, 'ad.disable', { sam: ident(t) }) },
  'get-adprincipalgroupmembership': { group: 'Directory & policy', help: 'Groups of a user', run: t => { const u = findUser(t.w, ident(t)); see.groups(t.v, u.sam); return u.groups.join('\n') } },
  'get-adgroupmember': { group: 'Directory & policy', help: 'Members of a group', run: t => { const g = Object.values(t.w.ad.groups).find(x => x.name.toLowerCase() === ident(t).toLowerCase()); if (!g) return fail('Cannot find that group.'); for (const u of Object.values(t.w.ad.users)) t.v.emit(`adgroup|${u.sam}|${g.name}|${u.groups.includes(g.name)}`); return Object.values(t.w.ad.users).filter(u => u.groups.includes(g.name)).map(u => u.sam).join('\n') || '(no members)' } },
  'add-adgroupmember': { group: 'Directory & policy', help: 'Add-ADGroupMember <group> -Members <user>', run: t => act1(t, 'ad.group.add', { group: ident(t), sam: t.opt.members ?? t.args[1] ?? '' }) },
  'remove-adgroupmember': { group: 'Directory & policy', help: 'Remove-ADGroupMember <group> -Members <user>', run: t => act1(t, 'ad.group.remove', { group: ident(t), sam: t.opt.members ?? t.args[1] ?? '' }) },
  'get-adcomputer': { group: 'Directory & policy', help: 'Computer account', run: t => { const n = ident(t).toUpperCase(); const c = Object.hasOwn(t.w.ad.computers, n) ? t.w.ad.computers[n] : undefined; if (!c) return fail('Cannot find that computer.'); t.v.emit(`adc|${c.name}|ou|${c.ou}`); t.v.emit(`adc|${c.name}|enabled|${c.enabled}`); return col([['Name', ': ' + c.name], ['Enabled', ': ' + (c.enabled ? 'True' : 'False')], ['DistinguishedName', `: CN=${c.name},${c.ou}`]]) } },
  'move-adobject': { group: 'Directory & policy', help: 'Move-ADObject <pc> -TargetPath OU=Workstations', run: t => act1(t, 'ad.computer.move', { device: ident(t), ou: t.opt.targetpath ?? '' }) },
  'get-printer': { group: 'Printing', help: 'Queues', run: t => { for (const p of t.w.printers) see.printer(t.v, p.name); if (t.dev) see.devPrinters(t.v, t.dev); return t.dev ? col(t.dev.printers.map(x => [x.name, x.port, x.isDefault ? 'default' : '', x.offlineMode ? 'Offline' : 'Normal']), ['Name', 'PortName', 'Default', 'Status']) : col(t.w.printers.map(p => [p.name, p.ip, p.location, p.paused ? 'Paused' : p.online ? (p.jobs.some(j => j.status === 'Error') ? 'Error' : 'Normal') : 'Offline', p.driver]), ['Name', 'Address', 'Location', 'Status', 'Driver']) } },
  'get-printjob': { group: 'Printing', help: 'Get-PrintJob -PrinterName x', run: t => { const p = t.w.printers.find(x => x.name.toLowerCase() === (t.opt.printername ?? t.args[0] ?? '').toLowerCase()); if (!p) return fail('The specified printer was not found.'); see.printer(t.v, p.name); return p.jobs.length ? col(p.jobs.map(j => [String(j.id), j.owner, j.doc, j.status]), ['Id', 'UserName', 'Document', 'JobStatus']) : '(no jobs)' } },
  'remove-printjob': { group: 'Printing', help: 'Remove-PrintJob -PrinterName x -ID n', run: t => act1(t, 'prn.job.delete', { printer: t.opt.printername ?? '', id: Number(t.opt.id ?? t.args[0] ?? -1) }) },
  'get-smbshare': { group: 'Servers', help: 'Shares', run: t => col(t.w.shares.map(s => [s.name, s.path, s.rw, s.ro]), ['Name', 'Path', 'ReadWrite', 'ReadOnly']) },
  'get-dhcpserverv4scopestatistics': { group: 'Servers', help: 'Scope usage', run: t => { onServerOrRead(t); for (const s of t.w.scopes) t.v.emit(`scope|${s.id}|${s.total - s.used <= 0 ? 'full' : 'ok'}`); return col(t.w.scopes.map(s => [s.id, String(s.total - s.used), String(s.used), `${Math.round((s.used / s.total) * 100)}%`, String(s.stale)]), ['ScopeId', 'Free', 'InUse', 'PercentageInUse', 'Expired']) } },
  'get-dnsserverresourcerecord': { group: 'Servers', help: 'DNS records', run: t => { onServerOrRead(t); const n = (t.opt.name ?? t.args[0] ?? '').toLowerCase(); const l = t.w.dns.filter(r => !n || r.name === n); for (const r of l) t.v.emit(`dns|${r.name}|${r.data}`); return l.length ? col(l.map(r => [r.name, r.type, r.ts, r.data]), ['HostName', 'RecordType', 'Timestamp', 'RecordData']) : fail('Failed to get record.') } },
  'set-dnsserverresourcerecord': { group: 'Servers', help: '-Name x -IPv4Address ip', run: t => act1(t, 'dns.set', { name: t.opt.name ?? '', data: t.opt.ipv4address ?? '' }) },
  repadmin: { group: 'Servers', help: 'repadmin /replsummary', run: t => { onServerOrRead(t); for (const r of t.w.ad.replication) t.v.emit(`repl|${r.from}|${r.to}|${r.ok ? 'ok' : 'failing'}`); if (/syncall/i.test(t.raw)) return act1(t, 'repl.sync', {}); return col(t.w.ad.replication.map(r => [r.from, r.to, r.ok ? '0 / 5' : '5 / 5', r.ok ? '' : r.error]), ['Source', 'Dest', 'fails/total', 'error']) } },
  'get-gpo': { group: 'Servers', help: 'Get-GPO -All', run: t => { onServerOrRead(t); for (const g of t.w.ad.gpos) { t.v.emit(`gpo|${g.name}|links|${g.links.join(',')}`); t.v.emit(`gpo|${g.name}|effect|${g.effect ?? 'none'}`) } return col(t.w.ad.gpos.map(g => [g.name, g.links.join(', '), clock(g.modified), g.modifiedBy, g.effect ?? g.summary]), ['DisplayName', 'Links', 'ModificationTime', 'By', 'Settings']) } },
  'get-mailbox': { group: 'Cirrus 365', help: 'Mailbox size and licence', run: t => { const u = findUser(t.w, ident(t)); const b = t.w.mail.boxes[u.sam]; if (!b) return fail('No mailbox.'); t.v.emit(`mail|${u.sam}|license|${b.license}`); t.v.emit(`mail|${u.sam}|full|${b.usedGb >= b.quotaGb && !b.archive}`); return col([['Identity', ': ' + u.sam], ['Licence', ': ' + b.license], ['Size', `: ${b.usedGb} GB`], ['Quota', `: ${b.quotaGb} GB`], ['Archive', ': ' + (b.archive ? 'Enabled' : 'Disabled')]]) } },
  'get-inboxrule': { group: 'Cirrus 365', help: 'Inbox rules', run: t => { const u = findUser(t.w, ident(t)); const b = t.w.mail.boxes[u.sam]; if (!b) return fail('No mailbox.'); for (const r of b.rules) t.v.emit(`rule|${u.sam}|${r.name}`); return b.rules.length ? col(b.rules.map(r => [r.name, r.action]), ['Name', 'Action']) : '(no rules)' } },
  'get-messagetrace': { group: 'Cirrus 365', help: 'Recent messages', run: t => { for (const m of t.w.mail.messages) if (m.bad) t.v.emit(`msg|${m.id}|${m.status}`); return col(t.w.mail.messages.map(m => [m.id, m.from, `${m.to.length} rcpt`, m.subject, m.status]), ['Id', 'Sender', 'To', 'Subject', 'Status']) } },
}
function lookupOk(t: T, server: string) { const r = lookupVia(t.w, server, 'dc01'); return r.ok || r.reason === 'nxdomain' }

const DISPLAY: Record<string, string> = Object.fromEntries(['Enter-PSSession', 'Test-NetConnection', 'Resolve-DnsName', 'Clear-DnsClientCache', 'Get-NetAdapter', 'Enable-NetAdapter', 'Disable-NetAdapter', 'Get-DnsClientServerAddress', 'Set-DnsClientServerAddress', 'Get-Service', 'Start-Service', 'Stop-Service', 'Restart-Service', 'Set-Service', 'Get-Process', 'Stop-Process', 'Restart-Computer', 'Get-Volume', 'Get-PhysicalDisk', 'Get-WinEvent', 'Get-EventLog', 'Test-ComputerSecureChannel', 'Get-ADUser', 'Search-ADAccount', 'Unlock-ADAccount', 'Set-ADAccountPassword', 'Enable-ADAccount', 'Disable-ADAccount', 'Get-ADPrincipalGroupMembership', 'Get-ADGroupMember', 'Add-ADGroupMember', 'Remove-ADGroupMember', 'Get-ADComputer', 'Move-ADObject', 'Get-Printer', 'Get-PrintJob', 'Remove-PrintJob', 'Get-SmbShare', 'Get-DhcpServerv4ScopeStatistics', 'Get-DnsServerResourceRecord', 'Set-DnsServerResourceRecord', 'Get-GPO', 'Get-Mailbox', 'Get-InboxRule', 'Get-MessageTrace'].map(n => [n.toLowerCase(), n]))
const ALIAS: Record<string, string> = { clear: 'cls', '?': 'help', 'exit-pssession': 'exit', 'ipconfig.exe': 'ipconfig', gsv: 'get-service', tnc: 'test-netconnection', ls: 'dir', ps: 'get-process' }
export const COMMANDS = Object.keys(CMDS).map(k => DISPLAY[k] ?? k).sort()

export function runTerminal(s: ShiftState, line: string, on: string): TermResult {
  const facts: string[] = []
  const w = s.world
  let cur = Object.hasOwn(w.devices, on) ? on : ADMIN
  const res = (out: string, ok: boolean, clear = false): TermResult => ({ out, ok, facts, on: cur, clear })
  const text = line.trim().slice(0, 500)
  if (!text) return res('', true)
  if (/[|;&><`]|\$\(/.test(text)) return res('This lab shell runs one simulated command at a time. Pipes, redirection and chaining are not supported.', false)
  if (cur !== ADMIN && !mayReach(s, w.devices[cur])) { const n = cur; cur = ADMIN; return res(`The session to ${n} was lost because the computer stopped responding.`, false) }
  const tokens = tokenize(text)
  const name = ALIAS[tokens[0].toLowerCase()] ?? tokens[0].toLowerCase()
  if (!Object.hasOwn(CMDS, name)) return res(`${tokens[0]} : The term '${tokens[0]}' is not recognized as the name of a cmdlet or program. Type help for the list.`, false)
  if (tokens[1] === '/?' || tokens[1]?.toLowerCase() === '-help') return res(`${DISPLAY[name] ?? name}: ${CMDS[name].help}`, true)
  const { args, opt } = parse(tokens.slice(1))
  const v: ViewCtx = { s, w, emit: f => facts.push(f), screens: () => [] }
  const t: T = { s, w, v, on: cur, dev: cur === ADMIN ? null : w.devices[cur], args, opt, raw: text, setOn: n => { cur = n } }
  try {
    const out = CMDS[name].run(t)
    return res(out, true, name === 'cls')
  } catch (e) {
    if (e instanceof ActError) return res(e.message, false)
    throw e
  }
}
