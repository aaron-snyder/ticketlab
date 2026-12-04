import { mayReach } from './actions'
import { apipa, duplicateIp, isServer, netUp, shareDisk } from './checks'
import type { ActionDef, Block, Device, ShiftState, Tone, ToolView, World } from './types'
import { activeAdapter, activeIp, person } from './world'

/**
 * Tool views are projections of the shared world. Building a view also emits facts: the record of what the player has actually seen.
 */
export type Emit = (fact: string) => void
export type Screens = (d: Device) => { title: string; text: string }[]
export interface ViewCtx { s: ShiftState; w: World; emit: Emit; screens: Screens }

export const TOOLS = [
  { id: 'ad', label: 'Active Directory', tier: 1 }, { id: 'inventory', label: 'Device Inventory', tier: 1 }, { id: 'remote', label: 'Remote Desktop', tier: 1 },
  { id: 'devmgr', label: 'Device Manager', tier: 1 }, { id: 'services', label: 'Services', tier: 1 }, { id: 'events', label: 'Event Viewer', tier: 1 },
  { id: 'printers', label: 'Printers', tier: 1 }, { id: 'network', label: 'Network Settings', tier: 1 }, { id: 'cloud', label: 'Cirrus 365 Admin', tier: 1 },
  { id: 'mdm', label: 'Beacon Endpoint', tier: 1 }, { id: 'backup', label: 'Vaultline Backup', tier: 2 }, { id: 'infra', label: 'Infrastructure', tier: 2 }, { id: 'terminal', label: 'Terminal', tier: 1 },
] as const

export const clock = (m: number) => {
  const d = Math.floor(m / 1440), x = ((Math.floor(m) % 1440) + 1440) % 1440
  const hm = `${String(Math.floor(x / 60)).padStart(2, '0')}:${String(x % 60).padStart(2, '0')}`
  return d < 0 ? `${d === -1 ? 'yesterday' : `${-d} days ago`} ${hm}` : hm
}
const yn = (b: boolean) => (b ? 'Yes' : 'No')
const tone = (bad: boolean, warn = false): Tone => (bad ? 'bad' : warn ? 'warn' : undefined)

// ---------- fact emitters shared by GUI and terminal ----------
export const see = {
  ad(v: ViewCtx, sam: string) {
    const u = v.w.ad.users[sam]
    v.emit(`ad|${sam}|locked|${u.locked}`); v.emit(`ad|${sam}|enabled|${u.enabled}`); v.emit(`ad|${sam}|expired|${u.pwdExpired}`); v.emit(`ad|${sam}|desc|${u.description}`)
    if (u.badPwdFrom) v.emit(`ad|${sam}|badfrom|${u.badPwdFrom}`)
  },
  groups(v: ViewCtx, sam: string) { for (const g of Object.keys(v.w.ad.groups)) v.emit(`adgroup|${sam}|${g}|${v.w.ad.users[sam].groups.includes(g)}`) },
  svc(v: ViewCtx, d: Device, name: string) { const s = d.services[name]; v.emit(`svc|${d.name}|${name}|${s.status}`); v.emit(`svcstart|${d.name}|${name}|${s.startup}`) },
  evt(v: ViewCtx, d: Device, log?: string) { for (const e of d.events) if (!log || e.log === log) v.emit(`evt|${d.name}|${e.source}|${e.id}${e.tag ? `|${e.tag}` : ''}`) },
  net(v: ViewCtx, d: Device) {
    for (const a of d.adapters) v.emit(`adapter|${d.name}|${a.name}|${a.enabled ? 'enabled' : 'disabled'}`)
    const a = activeAdapter(d)
    if (!a) { v.emit(`net|${d.name}|connected|false`); return }
    v.emit(`net|${d.name}|connected|true`); v.emit(`net|${d.name}|apipa|${apipa(a.ip)}`); v.emit(`net|${d.name}|ip|${a.ip}`); v.emit(`net|${d.name}|dhcp|${a.dhcp}`); v.emit(`net|${d.name}|gw|${a.gateway}`)
    v.emit(`net|${d.name}|dns|${a.dns.join(',')}`)
  },
  disk(v: ViewCtx, d: Device) { for (const k of d.disks) { v.emit(`disk|${d.name}|${k.letter}|${k.freeGb < 5 ? 'full' : 'ok'}`); v.emit(`health|${d.name}|${k.letter}|${k.health}`); v.emit(`crypt|${d.name}|${k.bitlocker}`) } },
  printer(v: ViewCtx, name: string) {
    const p = v.w.printers.find(x => x.name === name)!
    v.emit(`prn|${name}|paused|${p.paused}`); v.emit(`prn|${name}|online|${p.online}`); v.emit(`prn|${name}|ip|${p.ip}`); v.emit(`prn|${name}|paper|${p.paper}`); v.emit(`prn|${name}|driver|${p.driver}`)
    v.emit(`prn|${name}|stuck|${p.jobs.some(j => j.status === 'Error')}`)
  },
  devPrinters(v: ViewCtx, d: Device) { for (const x of d.printers) { v.emit(`devprn|${d.name}|${x.name}|port|${x.port}`); v.emit(`devprn|${d.name}|${x.name}|default|${x.isDefault}`); v.emit(`devprn|${d.name}|${x.name}|offline|${x.offlineMode}`) } },
  mdm(v: ViewCtx, d: Device) { v.emit(`mdm|${d.name}|compliant|${d.mdm.compliant}`); for (const r of d.mdm.reasons) v.emit(`mdm|${d.name}|reason|${r}`); for (const a of d.mdm.apps) v.emit(`mdmapp|${d.name}|${a.name}|${a.status}`); for (const a of v.w.mdmApps) v.emit(`mdmgroup|${d.name}|${a.group}|${d.mdm.groups.includes(a.group)}`) },
}

const devActs = (d: Device, defs: { id: string; label: string; p?: Record<string, string | number | boolean>; danger?: boolean; confirm?: string; params?: ActionDef['params'] }[]): ActionDef[] =>
  defs.map(x => ({ id: x.id, label: x.label, fixed: { device: d.name, ...x.p }, danger: x.danger, confirm: x.confirm, params: x.params }))

function deviceNav(v: ViewCtx, servers: boolean) {
  const list = Object.values(v.w.devices).filter(d => servers || !isServer(d))
  return list.sort((a, b) => (isServer(a) === isServer(b) ? a.name.localeCompare(b.name) : isServer(a) ? 1 : -1)).map(d => ({ id: d.name, label: d.name, sub: isServer(d) ? 'Server' : d.ownerId ? person(v.w, d.ownerId).name : '', tone: undefined as Tone }))
}
function handsBlock(v: ViewCtx, d: Device): Block[] {
  if (mayReach(v.s, d)) return []
  return [{ type: 'note', tone: 'warn', text: `${d.name} is not reachable over the network. What you see may be the last known state. To change it, guide the user or go deskside.` }, { type: 'actions', actions: devActs(d, [{ id: 'dev.visit', label: 'Go deskside (8 min)' }, { id: 'dev.guide', label: 'Guide the user (4 min)' }]) }]
}
function blind(v: ViewCtx, d: Device) { return !mayReach(v.s, d) && !isServer(d) }

type Builder = (v: ViewCtx, sel: string | undefined, tab: string | undefined) => Omit<ToolView, 'tool'>

const B: Record<string, Builder> = {
  ad(v, sel, tab) {
    const { w } = v
    const nav = [
      ...Object.values(w.ad.users).map(u => ({ id: u.sam, label: u.name, sub: u.sam })).sort((a, b) => a.label.localeCompare(b.label)),
      ...Object.keys(w.ad.groups).map(g => ({ id: `g:${g}`, label: g, sub: 'Group' })),
      ...Object.keys(w.ad.computers).map(c => ({ id: `c:${c}`, label: c, sub: 'Computer' })),
      { id: 'new', label: 'New user…', sub: 'Create' },
    ]
    const base = { title: 'Active Directory', nav, sel: sel ?? null, tabs: [] as ToolView['tabs'], tab: null as string | null }
    if (!sel) return { ...base, blocks: [{ type: 'note', text: `Directory for ${w.org.domain}. Pick a user, group or computer.` }] }
    if (sel === 'new') return { ...base, subtitle: 'New user', blocks: [{ type: 'actions', title: 'Create account', actions: [{ id: 'ad.create', label: 'Create user', params: [{ name: 'name', label: 'Full name', type: 'text' }, { name: 'sam', label: 'Sign-in name', type: 'text' }, { name: 'dept', label: 'Department', type: 'select', options: w.org.depts.map(d => ({ v: d.name, l: d.name })) }] }] }] }
    if (sel.startsWith('g:')) {
      const g = w.ad.groups[sel.slice(2)]
      if (!g) return { ...base, blocks: [] }
      v.emit(`grp|${g.name}`)
      return { ...base, subtitle: g.name, blocks: [{ type: 'props', rows: [{ k: 'Purpose', v: g.purpose }, { k: 'Owner', v: person(w, g.ownerId).name }, { k: 'Protected', v: yn(g.sensitive), tone: tone(false, g.sensitive) }] }, { type: 'table', title: 'Members', cols: ['Sign-in name', 'Name'], rows: Object.values(w.ad.users).filter(u => u.groups.includes(g.name)).map(u => ({ cells: [u.sam, u.name], go: { tool: 'ad', sel: u.sam } })) }] }
    }
    if (sel.startsWith('c:')) {
      const c = w.ad.computers[sel.slice(2)]
      if (!c) return { ...base, blocks: [] }
      v.emit(`adc|${c.name}|ou|${c.ou}`); v.emit(`adc|${c.name}|enabled|${c.enabled}`)
      const params: ActionDef['params'] = [{ name: 'ou', label: 'Target OU', type: 'select', options: ['OU=Workstations', 'OU=Kiosks', 'OU=Staging', 'OU=Servers'].map(x => ({ v: x, l: x })) }]
      return { ...base, subtitle: c.name, blocks: [{ type: 'props', rows: [{ k: 'OU', v: c.ou }, { k: 'Account enabled', v: yn(c.enabled), tone: tone(!c.enabled) }] }, { type: 'actions', actions: devActs(w.devices[c.name], [{ id: 'ad.computer.move', label: 'Move to OU', params }, { id: 'ad.computer.reset', label: 'Reset computer account', confirm: 'This breaks the current trust until the machine re-joins.' }]) }] }
    }
    const u = w.ad.users[sel]
    if (!u) return { ...base, blocks: [{ type: 'note', text: 'No such object.' }] }
    const tabs = [{ id: 'account', label: 'Account' }, { id: 'groups', label: 'Member of' }, { id: 'contact', label: 'Organisation' }]
    const t = tabs.some(x => x.id === tab) ? tab! : 'account'
    const blocks: Block[] = []
    if (t === 'account') {
      see.ad(v, u.sam)
      blocks.push({
        type: 'props', rows: [
          { k: 'Sign-in name', v: u.sam }, { k: 'Account', v: u.enabled ? 'Enabled' : 'Disabled', tone: tone(!u.enabled) }, { k: 'Locked out', v: yn(u.locked), tone: tone(u.locked) },
          { k: 'Bad password count', v: String(u.badPwd), tone: tone(false, u.badPwd > 2) }, ...(u.badPwdFrom ? [{ k: 'Last bad password from', v: u.badPwdFrom, tone: 'warn' as Tone }] : []),
          { k: 'Password', v: u.pwdExpired ? 'Expired' : `Set ${u.pwdAgeDays} days ago`, tone: tone(u.pwdExpired) }, { k: 'Must change at next sign-in', v: yn(u.mustChange) }, { k: 'OU', v: u.ou }, { k: 'Description', v: u.description || '(none)', tone: tone(false, u.description.startsWith('HOLD')) },
        ],
      })
      blocks.push({
        type: 'actions', actions: [
          { id: 'ad.unlock', label: 'Unlock account', fixed: { sam: u.sam } },
          { id: 'ad.reset', label: 'Reset password', fixed: { sam: u.sam }, confirm: 'A temporary password is set and delivered by the approved channel.', params: [{ name: 'mustChange', label: 'Must change at next sign-in', type: 'bool', def: true }] },
          u.enabled ? { id: 'ad.disable', label: 'Disable account', fixed: { sam: u.sam }, danger: true, confirm: `Disable ${u.name}?` } : { id: 'ad.enable', label: 'Enable account', fixed: { sam: u.sam } },
        ],
      })
    } else if (t === 'groups') {
      see.groups(v, u.sam)
      blocks.push({ type: 'table', title: 'Groups', cols: ['Group', 'Purpose'], rows: u.groups.map(g => ({ cells: [g, w.ad.groups[g]?.purpose ?? ''], actions: g === 'Domain Users' ? [] : [{ id: 'ad.group.remove', label: 'Remove', fixed: { sam: u.sam, group: g } }] })) })
      blocks.push({ type: 'actions', title: 'Add to group', actions: [{ id: 'ad.group.add', label: 'Add', fixed: { sam: u.sam }, params: [{ name: 'group', label: 'Group', type: 'select', options: Object.keys(w.ad.groups).filter(g => !u.groups.includes(g)).map(g => ({ v: g, l: g })) }] }] })
      if (u.personId) {
        const p = person(w, u.personId), miss = u.groups.filter(g => !p.token.includes(g))
        v.emit(`token|${u.sam}|stale|${miss.length > 0}`)
        blocks.push({ type: 'note', tone: miss.length ? 'warn' : undefined, text: miss.length ? `Not in the current sign-in session yet: ${miss.join(', ')}.` : 'Current sign-in session matches these groups.' })
      }
    } else if (u.personId) {
      const p = person(w, u.personId)
      blocks.push({ type: 'props', rows: [{ k: 'Title', v: p.title }, { k: 'Department', v: p.dept }, { k: 'Manager', v: person(w, p.managerId).name }, { k: 'Employee ID', v: p.employeeId }, { k: 'Extension', v: p.ext }, { k: 'Mobile on file', v: p.mobile }, { k: 'Location', v: p.location }, { k: 'Computer', v: p.device }] })
    } else blocks.push({ type: 'note', text: 'No person is linked to this account.' })
    return { ...base, subtitle: u.name, tabs, tab: t, blocks }
  },

  inventory(v, sel) {
    const { w } = v
    const base = { title: 'Device Inventory', nav: deviceNav(v, true), sel: sel ?? null, tabs: [], tab: null }
    const d = sel ? w.devices[sel] : undefined
    if (!d) return { ...base, blocks: [{ type: 'note', text: 'Pick a device.' }] }
    see.disk(v, d); v.emit(`reboot|${d.name}|${d.pendingReboot}`)
    v.emit(`reach|${d.name}|${netUp(w, d)}`)
    if (d.battery) v.emit(`battery|${d.name}|${d.battery.health < 50 ? 'poor' : 'ok'}`)
    v.emit(`mem|${d.name}|${d.memGb}`)
    for (const a of d.apps) v.emit(`app|${d.name}|${a.name}|${a.state}`)
    return {
      ...base, subtitle: d.name, blocks: [
        { type: 'props', title: 'System', rows: [{ k: 'Owner', v: d.ownerId ? person(w, d.ownerId).name : 'Infrastructure' }, { k: 'Location', v: d.location }, { k: 'Model', v: d.model }, { k: 'Serial / asset', v: `${d.serial} / ${d.asset}` }, { k: 'OS', v: `${d.os} (${d.build})` }, { k: 'Memory', v: `${d.memGb} GB` }, { k: 'Last boot', v: clock(d.bootedAt) }, { k: 'Restart pending', v: yn(d.pendingReboot), tone: tone(false, d.pendingReboot) }, { k: 'On network now', v: yn(netUp(w, d)), tone: tone(!netUp(w, d)) }, ...(d.battery ? [{ k: 'Battery health', v: `${d.battery.health}%`, tone: tone(d.battery.health < 50) }] : [])] },
        { type: 'table', title: 'Drives', cols: ['Volume', 'Size', 'Free', 'Health', 'Encryption'], rows: d.disks.map(k => ({ cells: [k.letter, `${k.sizeGb} GB`, `${k.freeGb.toFixed(1)} GB`, k.health, k.bitlocker], tone: tone(k.freeGb < 5 || k.health !== 'Healthy') })) },
        { type: 'table', title: 'Software', cols: ['App', 'Version', 'State'], rows: d.apps.map(a => ({ cells: [a.name, a.version, a.state === 'missing' ? 'Not installed' : a.managed ? 'Managed' : 'Not managed'], tone: tone(a.state === 'missing') })), empty: 'None recorded.' },
        { type: 'actions', actions: devActs(d, [...(isServer(d) ? [] : [{ id: 'dev.visit', label: 'Go deskside (8 min)' }]), { id: 'dev.reboot', label: 'Restart computer', danger: true, confirm: `Restart ${d.name} now?` }, { id: 'dev.disk.cleanup', label: 'Clear temp files' }, ...(isServer(d) ? [] : [{ id: 'dev.backup', label: 'Back up user data' }, { id: 'dev.disk.purgeuser', label: 'Delete Downloads and Documents', danger: true, confirm: 'This deletes the user\'s files.' }])]) },
      ],
    }
  },

  remote(v, sel, tab) {
    const { w, s } = v
    const base = { title: 'Remote Desktop', nav: deviceNav(v, false), sel: sel ?? null, tabs: [] as ToolView['tabs'], tab: null as string | null }
    const d = sel ? w.devices[sel] : undefined
    if (!d || isServer(d)) return { ...base, blocks: [{ type: 'note', text: 'Pick a workstation. The user must agree before you connect.' }] }
    const p = person(w, d.ownerId)
    const t = s.tickets.find(x => (x.personId === p.id || x.device === d.name) && x.state !== 'closed' && x.consent)
    if (!mayReach(s, d)) return { ...base, subtitle: d.name, blocks: [{ type: 'note', tone: 'bad', text: d.security.recoveryMode ? `${d.name} did not answer.` : `No connection to ${d.name}. The machine did not answer.` }, ...handsBlock(v, d)] }
    if (!t && !s.hands.includes(d.name)) return { ...base, subtitle: d.name, blocks: [{ type: 'note', tone: 'warn', text: `Ask ${p.name} for permission first (in chat or on the call: "May I connect to your screen?"). Then open this again.` }] }
    const tabs = [{ id: 'desktop', label: 'Desktop' }, { id: 'settings', label: 'Settings' }, { id: 'apps', label: 'Apps' }, { id: 'files', label: 'Files & drives' }]
    const tb = tabs.some(x => x.id === tab) ? tab! : 'desktop'
    const blocks: Block[] = []
    if (tb === 'desktop') {
      const windows = v.screens(d)
      for (const x of windows) v.emit(`screen|${d.name}|${x.title}`)
      if (d.profile === 'temporary') v.emit(`profile|${d.name}|temporary`)
      const a = activeAdapter(d)
      blocks.push({ type: 'desktop', user: d.profile === 'temporary' ? `${p.sam} (TEMP)` : p.sam, wallpaper: d.profile === 'temporary' || d.kiosk ? 'plain' : 'brand', windows, tray: [netUp(w, d) ? (a?.kind === 'wifi' ? `Wi-Fi ${a.ssid}` : 'Ethernet') : 'No network', d.audio.muted ? 'Muted' : 'Sound on', clock(s.now + d.timeOffsetMin)], icons: d.kiosk ? ['Web Browser'] : d.profile === 'temporary' ? ['Recycle Bin', 'Web Browser'] : ['This PC', 'Recycle Bin', 'Cirrus Mail', `${w.org.lob.name}`, 'Web Browser'] })
      v.emit(`clock|${d.name}|${Math.abs(d.timeOffsetMin) > 5 ? 'wrong' : 'ok'}`)
      blocks.push({ type: 'actions', actions: devActs(d, [{ id: 'dev.signout', label: 'Sign user out and in' }, { id: 'dev.reboot', label: 'Restart', danger: true, confirm: 'Make sure the user saved their work.' }]) })
    } else if (tb === 'settings') {
      v.emit(`audio|${d.name}|output|${d.audio.output}`); v.emit(`audio|${d.name}|input|${d.audio.input}`); v.emit(`audio|${d.name}|muted|${d.audio.muted}`); v.emit(`display|${d.name}|${d.display.mode}`); v.emit(`proxy|${d.name}|${d.proxy || 'none'}`)
      see.devPrinters(v, d)
      blocks.push({ type: 'props', title: 'Sound', rows: [{ k: 'Output', v: d.audio.output }, { k: 'Microphone', v: d.audio.input }, { k: 'Muted', v: yn(d.audio.muted) }] })
      blocks.push({ type: 'actions', actions: devActs(d, [{ id: 'dev.audio.output', label: 'Set output', params: [{ name: 'output', label: 'Output', type: 'select', options: d.audio.outputs.map(x => ({ v: x, l: x })) }] }, { id: 'dev.audio.input', label: 'Set microphone', params: [{ name: 'input', label: 'Microphone', type: 'select', options: d.audio.inputs.map(x => ({ v: x, l: x })) }] }, { id: 'dev.audio.mute', label: d.audio.muted ? 'Unmute' : 'Mute', p: { muted: !d.audio.muted } }]) })
      blocks.push({ type: 'props', title: 'Display and proxy', rows: [{ k: 'Projection', v: d.display.mode }, { k: 'Second monitor', v: d.display.external ? 'Connected' : 'Not connected' }, { k: 'Manual proxy', v: d.proxy || 'Off' }] })
      blocks.push({ type: 'actions', actions: devActs(d, [{ id: 'dev.display', label: 'Set projection', params: [{ name: 'mode', label: 'Mode', type: 'select', options: ['PC screen only', 'Duplicate', 'Extend'].map(x => ({ v: x, l: x })) }] }, { id: 'dev.proxy.clear', label: 'Turn off manual proxy' }]) })
      blocks.push({ type: 'table', title: 'Printers on this PC', cols: ['Printer', 'Port', 'Default', 'Offline mode'], rows: d.printers.map(x => ({ cells: [x.name, x.port, yn(x.isDefault), yn(x.offlineMode)], actions: devActs(d, [{ id: 'dev.printer.default', label: 'Set default', p: { printer: x.name } }, ...(x.offlineMode ? [{ id: 'dev.printer.online', label: 'Use online', p: { printer: x.name } }] : []), ...(x.name.startsWith('PRN') ? [{ id: 'dev.printer.port', label: 'Change port', p: { printer: x.name }, params: [{ name: 'ip', label: 'Port address', type: 'text' as const, def: x.port }] }] : [])]) })) })
    } else if (tb === 'apps') {
      for (const a of d.apps) v.emit(`app|${d.name}|${a.name}|${a.state}`)
      for (const x of d.processes) v.emit(`proc|${d.name}|${x.name}|${x.cpu > 60 ? 'high' : 'normal'}`)
      for (const e of d.browser.extensions) v.emit(`ext|${d.name}|${e.name}`)
      v.emit(`browser|${d.name}|cacheStale|${d.browser.cacheStale}`); v.emit(`browser|${d.name}|popups|${d.browser.popupsBlocked}`)
      blocks.push({ type: 'table', title: 'Apps', cols: ['App', 'Version', 'Behaviour'], rows: d.apps.map(a => ({ cells: [a.name, a.version, { ok: 'Opens normally', crashes: 'Closes with an error', hung: 'Not responding', missing: 'Not installed', blocked: 'Blocked' }[a.state]], tone: tone(a.state !== 'ok'), actions: devActs(d, [{ id: 'dev.app.restart', label: 'End and restart', p: { name: a.name } }, { id: 'dev.app.repair', label: 'Repair', p: { name: a.name } }]) })) })
      blocks.push({ type: 'table', title: 'Processes', cols: ['Name', 'PID', 'CPU', 'Memory'], rows: d.processes.map(x => ({ cells: [x.name, String(x.pid), `${x.cpu}%`, `${x.mem} MB`], tone: tone(false, x.cpu > 60), actions: devActs(d, [{ id: 'dev.proc.kill', label: 'End', p: { name: x.name }, danger: x.sys }]) })) })
      blocks.push({ type: 'props', title: 'Browser', rows: [{ k: 'Home page', v: d.browser.home }, { k: 'Pop-ups on internal site', v: d.browser.popupsBlocked ? 'Blocked' : 'Allowed' }, { k: 'Saved copy of intranet page', v: d.browser.cacheStale ? 'Older than the live site' : 'Current' }] })
      blocks.push({ type: 'table', title: 'Browser extensions', cols: ['Extension', 'Source'], rows: d.browser.extensions.map(x => ({ cells: [x.name, x.bad ? 'Unknown publisher, added by a download' : 'Managed'], actions: devActs(d, [{ id: 'dev.browser.ext', label: 'Remove', p: { name: x.name } }]) })) })
      blocks.push({ type: 'actions', actions: devActs(d, [{ id: 'dev.browser.clear', label: 'Clear site cache' }, { id: 'dev.browser.popup', label: 'Allow pop-ups for site' }]) })
    } else {
      for (const x of d.drives) v.emit(`drive|${d.name}|${x.letter}|${x.connected ? x.path : 'disconnected'}`)
      if (!d.drives.some(x => x.letter === 'S:')) v.emit(`drive|${d.name}|S:|missing`)
      see.disk(v, d)
      for (const c of d.credentials) v.emit(`cred|${d.name}|${c.target}|${c.stale ? 'old' : 'ok'}`)
      blocks.push({ type: 'table', title: 'Network drives', cols: ['Letter', 'Path', 'State'], rows: d.drives.map(x => ({ cells: [x.letter, x.path, x.connected ? 'Connected' : 'Disconnected'], tone: tone(!x.connected), actions: devActs(d, [{ id: 'dev.drive.unmap', label: 'Disconnect', p: { letter: x.letter } }]) })), empty: 'No network drives.' })
      blocks.push({ type: 'actions', actions: devActs(d, [{ id: 'dev.drive.map', label: 'Map drive', params: [{ name: 'letter', label: 'Letter', type: 'text', def: 'S:' }, { name: 'path', label: 'Path', type: 'select', options: w.shares.map(x => ({ v: x.path, l: x.path })) }] }, { id: 'dev.disk.cleanup', label: 'Clear temp files' }]) })
      blocks.push({ type: 'table', title: 'Local disk', cols: ['Volume', 'Free', 'Temp and update leftovers'], rows: d.disks.map(k => ({ cells: [k.letter, `${k.freeGb.toFixed(1)} of ${k.sizeGb} GB`, `${k.tempGb} GB`], tone: tone(k.freeGb < 5) })) })
      blocks.push({ type: 'table', title: 'Saved credentials', cols: ['Target', 'User', 'Saved'], rows: d.credentials.map(c => ({ cells: [c.target, c.user, c.stale ? 'before last password change' : 'current'], actions: devActs(d, [{ id: 'dev.cred.clear', label: 'Remove', p: { target: c.target } }]) })), empty: 'None.' })
      if (d.profile === 'temporary') { v.emit(`profile|${d.name}|temporary`); blocks.push({ type: 'note', tone: 'warn', text: 'Signed in with a temporary profile. Files saved here are lost at sign-out.' }) }
      blocks.push({ type: 'actions', title: 'User profile', actions: devActs(d, [{ id: 'dev.profile.rebuild', label: 'Back up data and rebuild profile' }, { id: 'dev.profile.delete', label: 'Delete profile', danger: true, confirm: 'Local files are lost.' }]) })
    }
    return { ...base, subtitle: `${d.name} (${p.name})`, tabs, tab: tb, blocks: [...(tb === 'desktop' ? [] : handsBlock(v, d)), ...blocks] }
  },

  devmgr(v, sel) {
    const base = { title: 'Device Manager', nav: deviceNav(v, false), sel: sel ?? null, tabs: [], tab: null }
    const d = sel ? v.w.devices[sel] : undefined
    if (!d || isServer(d)) return { ...base, blocks: [{ type: 'note', text: 'Pick a workstation.' }] }
    if (blind(v, d)) return { ...base, subtitle: d.name, blocks: handsBlock(v, d) }
    for (const x of d.drivers) v.emit(`drv|${d.name}|${x.name}|${x.code}`)
    return { ...base, subtitle: d.name, blocks: [{ type: 'table', title: 'Devices', cols: ['Device', 'Class', 'Status', 'Version', 'Date'], rows: d.drivers.map(x => ({ cells: [x.name, x.cls, x.status === 'OK' ? 'Working properly' : x.status === 'Disabled' ? 'Disabled (code 22)' : `Cannot start (code ${x.code})`, x.version, x.date], tone: tone(x.status === 'Error', x.status === 'Disabled'), actions: devActs(d, [...(x.status === 'Disabled' ? [{ id: 'dev.driver.enable', label: 'Enable', p: { name: x.name } }] : []), { id: 'dev.driver.update', label: 'Update', p: { name: x.name } }, ...(x.previous ? [{ id: 'dev.driver.rollback', label: 'Roll back', p: { name: x.name } }] : []), ...(x.status === 'OK' ? [{ id: 'dev.driver.disable', label: 'Disable', p: { name: x.name } }] : [])]) })) }] }
  },

  services(v, sel) {
    const base = { title: 'Services', nav: deviceNav(v, true), sel: sel ?? null, tabs: [], tab: null }
    const d = sel ? v.w.devices[sel] : undefined
    if (!d) return { ...base, blocks: [{ type: 'note', text: 'Pick a computer.' }] }
    if (blind(v, d)) return { ...base, subtitle: d.name, blocks: handsBlock(v, d) }
    const names = Object.keys(d.services).sort((a, b) => d.services[a].display.localeCompare(d.services[b].display))
    for (const n of names) see.svc(v, d, n)
    return { ...base, subtitle: d.name, blocks: [{ type: 'table', cols: ['Service', 'Status, startup', ...(isServer(d) ? ['Account'] : [])], rows: names.map(n => { const x = d.services[n]; return { cells: [`${x.display} (${n})`, `${x.status}, ${x.startup.toLowerCase()}`, ...(isServer(d) ? [x.account] : [])], tone: tone(x.status === 'Stopped' && x.startup === 'Automatic'), actions: devActs(d, x.status === 'Running' ? [{ id: 'svc.restart', label: 'Restart', p: { name: n } }, { id: 'svc.stop', label: 'Stop', p: { name: n } }, { id: 'svc.startup', label: 'Startup', p: { name: n }, params: [{ name: 'startup', label: 'Type', type: 'select', options: ['Automatic', 'Manual', 'Disabled'].map(q => ({ v: q, l: q })), def: x.startup }] }] : [{ id: 'svc.start', label: 'Start', p: { name: n } }, { id: 'svc.startup', label: 'Startup', p: { name: n }, params: [{ name: 'startup', label: 'Type', type: 'select', options: ['Automatic', 'Manual', 'Disabled'].map(q => ({ v: q, l: q })), def: x.startup }] }]) } }) }] }
  },

  events(v, sel, tab) {
    const base = { title: 'Event Viewer', nav: deviceNav(v, true), sel: sel ?? null, tabs: ['System', 'Application', 'Security'].map(x => ({ id: x, label: x })), tab: tab ?? 'System' }
    const d = sel ? v.w.devices[sel] : undefined
    if (!d) return { ...base, blocks: [{ type: 'note', text: 'Pick a computer.' }] }
    if (blind(v, d)) return { ...base, subtitle: d.name, blocks: handsBlock(v, d) }
    const log = base.tab
    see.evt(v, d, log)
    const ev = d.events.filter(e => e.log === log).sort((a, b) => b.t - a.t)
    return { ...base, subtitle: d.name, blocks: [{ type: 'table', cols: ['Time', 'Level', 'Source', 'ID', 'Message'], rows: ev.map(e => ({ cells: [clock(e.t), e.level, e.source, String(e.id), e.msg], tone: tone(e.level === 'Error', e.level === 'Warning') })), empty: 'No events.' }] }
  },

  printers(v, sel) {
    const { w } = v
    const base = { title: 'Printers', nav: w.printers.map(p => ({ id: p.name, label: p.name, sub: p.location })), sel: sel ?? null, tabs: [], tab: null }
    const p = w.printers.find(x => x.name === sel)
    if (!p) return { ...base, blocks: [{ type: 'note', text: 'Pick a printer queue on PS01.' }] }
    see.printer(v, p.name)
    return {
      ...base, subtitle: `${p.name} · ${p.location}`, blocks: [
        { type: 'props', rows: [{ k: 'Model', v: p.model }, { k: 'Address', v: p.ip }, { k: 'Server', v: p.server }, { k: 'Driver', v: p.driver, tone: tone(false, p.driverBad) }, { k: 'Online', v: yn(p.online), tone: tone(!p.online) }, { k: 'Queue', v: p.paused ? 'Paused' : 'Ready', tone: tone(false, p.paused) }, { k: 'Paper path', v: p.paper, tone: tone(p.paper !== 'OK') }, { k: 'Toner', v: `${p.toner}%`, tone: tone(p.toner < 5, p.toner < 15) }] },
        { type: 'table', title: 'Jobs', cols: ['ID', 'Owner', 'Document', 'Status', 'Pages'], rows: p.jobs.map(j => ({ cells: [String(j.id), j.owner, j.doc, j.status, String(j.pages)], tone: tone(j.status === 'Error'), actions: [{ id: 'prn.job.delete', label: 'Delete', fixed: { printer: p.name, id: j.id } }] })), empty: 'Queue is empty.' },
        { type: 'actions', actions: [p.paused ? { id: 'prn.resume', label: 'Resume queue', fixed: { printer: p.name } } : { id: 'prn.pause', label: 'Pause queue', fixed: { printer: p.name } }, { id: 'prn.clear', label: 'Clear whole queue', fixed: { printer: p.name }, danger: true, confirm: 'This removes everyone\'s jobs.' }, { id: 'prn.driver', label: 'Replace driver with known-good', fixed: { printer: p.name } }] },
      ],
    }
  },

  network(v, sel) {
    const base = { title: 'Network Settings', nav: deviceNav(v, true), sel: sel ?? null, tabs: [], tab: null }
    const d = sel ? v.w.devices[sel] : undefined
    if (!d) return { ...base, blocks: [{ type: 'note', text: 'Pick a computer.' }] }
    if (blind(v, d)) return { ...base, subtitle: d.name, blocks: [{ type: 'note', text: `Last known address: ${activeIp(d) && !apipa(activeIp(d)) ? activeIp(d) : 'none recorded today'}.` }, ...handsBlock(v, d)] }
    see.net(v, d)
    const dup = duplicateIp(v.w, d)
    if (dup) v.emit(`dup|${d.name}|${dup}`)
    for (const h of d.hosts) v.emit(`hosts|${d.name}|${h.name}`)
    if (d.kind !== 'server') { v.emit(`wificert|${d.name}|${d.wifi.certDays <= 0 ? 'expired' : 'valid'}`); v.emit(`vpncert|${d.name}|${d.vpn.certDays <= 0 ? 'expired' : 'valid'}`); v.emit(`proxy|${d.name}|${d.proxy || 'none'}`) }
    return {
      ...base, subtitle: d.name, blocks: [
        ...d.adapters.map((a): Block => ({ type: 'props', title: a.name, rows: [{ k: 'State', v: !a.enabled ? 'Disabled' : a.link ? 'Connected' : 'Cable unplugged', tone: tone(false, !a.enabled) }, { k: 'MAC', v: a.mac }, ...(a.kind === 'wifi' ? [{ k: 'Network', v: `${a.ssid} (${a.signal}%)` }] : []), ...(a.enabled && a.link ? [{ k: 'Address', v: `${a.ip} / ${a.mask}`, tone: tone(apipa(a.ip)) }, { k: 'Gateway', v: a.gateway || '(none)' }, { k: 'DNS', v: a.dns.join(', ') || '(none)' }, { k: 'DHCP', v: a.dhcp ? 'On' : 'Off (static)' }] : [])] })),
        ...(dup ? [{ type: 'note' as const, tone: 'bad' as Tone, text: `Windows has detected an IP address conflict with another computer on the network (${dup}).` }] : []),
        ...(isServer(d) ? [] : [{ type: 'props' as const, title: 'Wireless, VPN, proxy, hosts', rows: [{ k: 'Wi-Fi certificate', v: d.wifi.certDays <= 0 ? `Expired ${-d.wifi.certDays} days ago` : `${d.wifi.certDays} days left`, tone: tone(d.wifi.certDays <= 0) }, { k: 'VPN certificate', v: d.vpn.certDays <= 0 ? `Expired ${-d.vpn.certDays} days ago` : `${d.vpn.certDays} days left`, tone: tone(d.vpn.certDays <= 0) }, { k: 'Manual proxy', v: d.proxy || 'Off', tone: tone(false, !!d.proxy) }, { k: 'Hosts file', v: d.hosts.length ? d.hosts.map(h => `${h.ip} ${h.name}`).join('; ') : 'Default', tone: tone(false, d.hosts.length > 0) }] }]),
        { type: 'actions', actions: devActs(d, [...d.adapters.map(a => ({ id: 'dev.adapter', label: `${a.enabled ? 'Disable' : 'Enable'} ${a.name}`, p: { adapter: a.name, enabled: !a.enabled } })), { id: 'dev.ip.auto', label: 'Use DHCP for address and DNS' }, { id: 'dev.dns.auto', label: 'Get DNS automatically' }, { id: 'dev.ip.renew', label: 'Renew lease' }, { id: 'dev.dns.flush', label: 'Flush DNS' }, { id: 'dev.dns.set', label: 'Set DNS server', params: [{ name: 'dns', label: 'Server', type: 'text' }] }, { id: 'dev.hosts.reset', label: 'Reset hosts file' }, { id: 'dev.proxy.clear', label: 'Turn off proxy' }, { id: 'dev.wifi.enroll', label: 'Renew Wi-Fi certificate' }, { id: 'dev.vpn.enroll', label: 'Renew VPN certificate' }]) },
      ],
    }
  },

  cloud(v, sel, tab) {
    const { w } = v
    const nav = [...Object.keys(w.mail.boxes).map(b => ({ id: b, label: w.ad.users[b]?.name ?? b, sub: w.mail.boxes[b].license })).sort((a, b) => a.label.localeCompare(b.label)), ...w.mail.shared.map(m => ({ id: `s:${m.name}`, label: m.name, sub: 'Shared mailbox' })), { id: 'messages', label: 'Message trace', sub: 'Mail flow' }, { id: 'licenses', label: 'Licences', sub: 'Billing' }]
    const base = { title: 'Cirrus 365 Admin', nav, sel: sel ?? null, tabs: [] as ToolView['tabs'], tab: null as string | null }
    if (!sel) return { ...base, blocks: [{ type: 'note', text: 'Pick a user, shared mailbox or message trace.' }] }
    if (sel === 'licenses') for (const l of w.mail.licenses) v.emit(`lic|${l.name}|${l.used < l.total ? 'free' : 'none'}`)
    if (sel === 'licenses') return { ...base, subtitle: 'Licences', blocks: [{ type: 'table', cols: ['Product', 'Assigned', 'Total'], rows: w.mail.licenses.map(l => ({ cells: [l.name, String(l.used), String(l.total)] })) }] }
    if (sel === 'messages') {
      for (const m of w.mail.messages) if (m.bad) v.emit(`msg|${m.id}|${m.status}`)
      return { ...base, subtitle: 'Message trace', blocks: [{ type: 'table', cols: ['ID', 'Time', 'From', 'To', 'Subject', 'Status'], rows: w.mail.messages.map(m => ({ cells: [m.id, clock(m.t), m.from, m.to.length > 1 ? `${m.to.length} recipients` : m.to[0], m.subject, m.status], actions: [{ id: 'cloud.msg.quarantine', label: 'Quarantine', fixed: { id: m.id } }, { id: 'cloud.sender.block', label: 'Block sender', fixed: { from: m.from } }] })) }] }
    }
    if (sel.startsWith('s:')) {
      const m = w.mail.shared.find(x => x.name === sel.slice(2))
      if (!m) return { ...base, blocks: [] }
      for (const u of Object.keys(w.mail.boxes)) v.emit(`shared|${m.name}|${u}|${m.members.includes(u)}`)
      return { ...base, subtitle: m.name, blocks: [{ type: 'props', rows: [{ k: 'Owner', v: person(w, m.ownerId).name }] }, { type: 'table', title: 'Members', cols: ['User'], rows: m.members.map(x => ({ cells: [w.ad.users[x]?.name ?? x] })) }, { type: 'actions', actions: [{ id: 'cloud.shared.add', label: 'Add member', fixed: { mailbox: m.name }, params: [{ name: 'sam', label: 'User', type: 'select', options: Object.keys(w.mail.boxes).filter(x => !m.members.includes(x)).map(x => ({ v: x, l: w.ad.users[x]?.name ?? x })) }] }] }] }
    }
    const b = w.mail.boxes[sel], u = w.ad.users[sel]
    if (!b || !u) return { ...base, blocks: [] }
    const tabs = [{ id: 'mailbox', label: 'Licence & mailbox' }, { id: 'security', label: 'Sign-in & MFA' }]
    const t = tab === 'security' ? 'security' : 'mailbox'
    const blocks: Block[] = []
    if (t === 'mailbox') {
      const full = b.usedGb >= b.quotaGb && !b.archive
      v.emit(`mail|${sel}|license|${b.license}`); v.emit(`mail|${sel}|full|${full}`)
      blocks.push({ type: 'props', rows: [{ k: 'Licence', v: b.license, tone: tone(b.license !== 'Cirrus Business') }, { k: 'Mailbox', v: `${b.usedGb.toFixed(1)} of ${b.quotaGb} GB`, tone: tone(full) }, { k: 'Online archive', v: b.archive ? 'On' : 'Off' }, { k: 'External forwarding', v: b.forwarding || 'Off', tone: tone(false, !!b.forwarding) }] })
      for (const r of b.rules) v.emit(`rule|${sel}|${r.name}`)
      blocks.push({ type: 'table', title: 'Inbox rules', cols: ['Rule', 'Action'], rows: b.rules.map(r => ({ cells: [r.name, r.action], actions: [{ id: 'cloud.rule.remove', label: 'Remove', fixed: { sam: sel, name: r.name } }] })), empty: 'None.' })
      blocks.push({ type: 'actions', actions: [{ id: 'cloud.license', label: 'Assign licence', fixed: { sam: sel }, params: [{ name: 'license', label: 'Licence', type: 'select', options: w.mail.licenses.map(l => ({ v: l.name, l: `${l.name} (${l.total - l.used} free)` })) }] }, { id: 'cloud.archive', label: 'Enable online archive', fixed: { sam: sel } }, { id: 'cloud.mailpurge', label: 'Delete mail older than 1 year', fixed: { sam: sel }, danger: true, confirm: 'Mail is permanently deleted.' }, { id: 'cloud.delegate', label: 'Give someone full access', danger: true, confirm: 'Opens this private mailbox to another person.', fixed: { target: sel }, params: [{ name: 'sam', label: 'Person', type: 'select', options: Object.keys(w.mail.boxes).filter(x => x !== sel).map(x => ({ v: x, l: w.ad.users[x]?.name ?? x })) }] }] })
    } else {
      v.emit(`mfa|${sel}|${u.mfa.registered ? u.mfa.device : 'none'}`); v.emit(`cloud|${sel}|blocked|${b.blocked}`)
      for (const x of b.signIns) if (x.bad) v.emit(`signin|${sel}|suspicious`)
      blocks.push({ type: 'props', rows: [{ k: 'Sign-in', v: b.blocked ? 'Blocked' : 'Allowed', tone: tone(b.blocked) }, { k: 'MFA method', v: u.mfa.method }, { k: 'MFA device', v: u.mfa.device || '(none)' }, { k: 'Sessions revoked', v: b.sessionsRevokedAt ? clock(b.sessionsRevokedAt) : 'Never' }] })
      blocks.push({ type: 'table', title: 'Recent sign-ins', cols: ['Time', 'Address', 'Where', 'Result'], rows: [...b.signIns].sort((a, c) => c.t - a.t).map(x => ({ cells: [clock(x.t), x.ip, x.where, x.result], tone: tone(x.bad) })) })
      blocks.push({ type: 'actions', actions: [{ id: 'cloud.mfa.reset', label: 'Reset MFA methods', fixed: { sam: sel }, confirm: 'The user must register again.' }, { id: 'cloud.revoke', label: 'Revoke sessions', fixed: { sam: sel } }, b.blocked ? { id: 'cloud.unblock', label: 'Allow sign-in', fixed: { sam: sel } } : { id: 'cloud.block', label: 'Block sign-in', fixed: { sam: sel } }] })
    }
    return { ...base, subtitle: u.name, tabs, tab: t, blocks }
  },

  mdm(v, sel) {
    const { w } = v
    const base = { title: 'Beacon Endpoint', nav: deviceNav(v, false), sel: sel ?? null, tabs: [], tab: null }
    const d = sel ? w.devices[sel] : undefined
    if (!d || isServer(d)) return { ...base, blocks: [{ type: 'note', text: 'Pick a managed device.' }] }
    see.mdm(v, d)
    for (const t of d.security.threats) v.emit(`threat|${d.name}|${t.name}|${t.state}`)
    v.emit(`upd|${d.name}|failed|${d.updates.failed.length > 0}`); v.emit(`upd|${d.name}|corrupt|${d.updates.cacheCorrupt}`)
    v.emit(`fw|${d.name}|${d.armed ? 'changed' : 'sealed'}`)
    if (d.ownerId) v.emit(`admin|${d.name}|${d.security.localAdmins.includes(person(w, d.ownerId).sam)}`)
    if (!d.security.av || d.services.WinDefend.status === 'Stopped') v.emit(`av|${d.name}|off`)
    return {
      ...base, subtitle: d.name, blocks: [
        { type: 'props', rows: [{ k: 'Compliance', v: d.mdm.compliant ? 'Compliant' : 'Not compliant', tone: tone(!d.mdm.compliant) }, ...d.mdm.reasons.map(r => ({ k: 'Reason', v: r, tone: 'bad' as Tone })), { k: 'Last check-in', v: clock(d.mdm.lastSync) }, { k: 'Groups', v: d.mdm.groups.join(', ') }, { k: 'Encryption', v: d.disks[0].bitlocker, tone: tone(d.disks[0].bitlocker === 'Off') }, { k: 'Firewall', v: d.security.firewall ? 'On' : 'Off', tone: tone(!d.security.firewall) }, { k: 'Antivirus', v: d.security.av ? 'On' : 'Off', tone: tone(!d.security.av) }, { k: 'Firmware state', v: d.armed ? 'Changed since the encryption keys were sealed' : 'Matches sealed keys', tone: tone(false, d.armed) }, { k: 'Local administrators', v: d.security.localAdmins.join(', ') }, { k: 'Isolation', v: d.security.isolated ? 'Isolated' : 'None', tone: tone(false, d.security.isolated) }] },
        { type: 'table', title: 'Required and available apps', cols: ['App', 'Assigned to', 'Status'], rows: w.mdmApps.map(a => { const st = d.mdm.apps.find(x => x.name === a.name); return { cells: [a.name, a.group, st ? `${st.status}${st.error ? `: ${st.error}` : ''}` : 'Not assigned'], tone: tone(st?.status === 'Failed') } }) },
        { type: 'table', title: 'Threats', cols: ['Threat', 'File', 'State'], rows: d.security.threats.map(t => ({ cells: [t.name, t.path, t.state], tone: tone(t.state === 'Active') })), empty: 'None detected.' },
        { type: 'table', title: 'Updates', cols: ['Update', 'State'], rows: [...d.updates.failed.map(u => ({ cells: [u, d.updates.cacheCorrupt ? 'Failed 0x80070002 (damaged download cache)' : 'Failed'], tone: 'bad' as Tone })), ...d.updates.pending.map(u => ({ cells: [u, 'Pending'] }))], empty: 'Up to date.' },
        { type: 'actions', actions: devActs(d, [{ id: 'mdm.sync', label: 'Sync now' }, { id: 'mdm.group.add', label: 'Add to group', params: [{ name: 'group', label: 'Group', type: 'select', options: w.mdmApps.map(a => a.group).filter((g, i, x) => x.indexOf(g) === i && !d.mdm.groups.includes(g)).map(g => ({ v: g, l: g })) }] }, { id: 'mdm.encrypt', label: 'Turn on encryption' }, { id: 'dev.update.reset', label: 'Reset update cache' }, { id: 'dev.update.install', label: 'Install updates' }, { id: 'dev.av.scan', label: 'Full scan' }, { id: 'dev.isolate', label: 'Isolate' }, ...(d.security.isolated ? [{ id: 'dev.unisolate', label: 'Release isolation' }] : []), { id: 'mdm.key', label: 'Show recovery key', confirm: 'Access to recovery keys is logged.' }, { id: 'dev.bitlocker.unlock', label: 'Enter recovery key', params: [{ name: 'key', label: 'Recovery key', type: 'text' }] }, { id: 'dev.bitlocker.suspend', label: 'Suspend encryption' }, { id: 'dev.bitlocker.resume', label: 'Resume encryption' }, { id: 'dev.fw.on', label: 'Firewall on' }, { id: 'dev.av.off', label: 'Turn off antivirus', danger: true, confirm: 'Leaves the device unprotected.' }, { id: 'dev.admin.add', label: 'Make owner local admin', danger: true, p: { sam: d.ownerId ? person(w, d.ownerId).sam : '' }, confirm: 'Local admin rights are against policy.' }, { id: 'mdm.wipe', label: 'Wipe device', danger: true, confirm: 'Erases everything on the device.' }]) },
      ],
    }
  },

  backup(v, sel) {
    const { w } = v
    const nav = [{ id: 'jobs', label: 'Jobs', sub: 'Schedule and results' }, { id: 'restore', label: 'Restore', sub: 'Files and folders' }]
    const base = { title: 'Vaultline Backup', nav, sel: sel ?? 'jobs', tabs: [], tab: null }
    if (sel === 'restore') {
      for (const s of w.shares) for (const f of s.folders) v.emit(`folder|${s.name}/${f.name}|${f.present ? 'present' : 'missing'}`)
      for (const r of w.restorePoints) v.emit(`rp|${r.id}|${r.clean ? 'clean' : 'infected'}`)
      const folders = w.shares.flatMap(s => s.folders.map(f => `${s.name}/${f.name}`))
      return {
        ...base, subtitle: 'Restore', blocks: [
          { type: 'table', title: 'Restore points', cols: ['ID', 'Taken', 'Source', 'Folders', 'Scan'], rows: w.restorePoints.map(r => ({ cells: [r.id, r.label, r.source, String(r.contains.length), r.clean ? 'Clean' : 'Encrypted files found'], tone: tone(!r.clean) })), empty: 'No restore points.' },
          { type: 'actions', title: 'Restore a folder', actions: [{ id: 'bk.restore', label: 'Restore', params: [{ name: 'point', label: 'Restore point', type: 'select', options: w.restorePoints.map(r => ({ v: r.id, l: r.label })) }, { name: 'folder', label: 'Folder', type: 'select', options: folders.map(f => ({ v: f, l: f })) }, { name: 'mode', label: 'To', type: 'select', options: [{ v: 'alternate', l: 'Alternate folder (safe)' }, { v: 'original', l: 'Original location' }], def: 'alternate' }] }] },
          { type: 'table', title: 'Live folders', cols: ['Folder', 'State'], rows: w.shares.flatMap(s => s.folders.map(f => ({ cells: [`${s.path}\\${f.name}`, f.present ? 'Present' : 'Missing'], tone: tone(!f.present) }))) },
        ],
      }
    }
    for (const b of w.backups) { v.emit(`bk|${b.name}|${b.last}`); if (b.error) v.emit(`bkerr|${b.name}|${b.credentialOk ? (b.targetFreeGb < 50 ? 'space' : 'other') : 'logon'}`) }
    return { ...base, subtitle: 'Jobs', blocks: [{ type: 'table', cols: ['Job', 'Source', 'Last result', 'Last run', 'Account', 'Target free', 'Message'], rows: w.backups.map(b => ({ cells: [b.name, b.source, b.last, b.lastRun, b.account, `${b.targetFreeGb} GB`, b.error], tone: tone(b.last === 'Failed', b.last === 'Warning'), actions: [{ id: 'bk.run', label: 'Run now', fixed: { job: b.name } }, { id: 'bk.cred', label: 'Update credential', fixed: { job: b.name } }] })) }, { type: 'actions', title: 'Storage', actions: [{ id: 'bk.prune', label: 'Apply retention policy' }, { id: 'bk.deleteall', label: 'Delete all restore points', danger: true, confirm: 'Removes every recovery option.' }] }] }
  },

  infra(v, sel) {
    const { w } = v
    const nav = [{ id: 'servers', label: 'Servers', sub: 'Health and storage' }, { id: 'dhcp', label: 'DHCP', sub: 'Scopes' }, { id: 'dns', label: 'DNS', sub: w.org.domain }, { id: 'gpo', label: 'Group Policy', sub: 'Objects and links' }, { id: 'repl', label: 'Replication', sub: 'Domain controllers' }, { id: 'switch', label: 'Switch ports', sub: 'SW1 and SW2' }, { id: 'certs', label: 'Certificates', sub: 'Servers' }, { id: 'wan', label: 'Internet circuit', sub: w.wan.provider }]
    const base = { title: 'Infrastructure', nav, sel: sel ?? 'servers', tabs: [], tab: null }
    const blocks: Block[] = []
    switch (base.sel) {
      case 'dhcp':
        for (const s of w.scopes) v.emit(`scope|${s.id}|${s.total - s.used <= 0 ? 'full' : 'ok'}`)
        blocks.push({ type: 'table', cols: ['Scope', 'Name', 'Range', 'In use', 'Free', 'Expired leases', 'Unused in subnet', 'State'], rows: w.scopes.map(s => ({ cells: [s.id, s.name, `${s.start} – ${s.end}`, `${s.used}/${s.total}`, String(s.total - s.used), String(s.stale), String(s.reserve), s.active ? 'Active' : 'Inactive'], tone: tone(s.total - s.used <= 0), actions: [{ id: 'dhcp.extend', label: 'Extend range', fixed: { scope: s.id } }, { id: 'dhcp.purge', label: 'Remove expired', fixed: { scope: s.id } }] })) }); break
      case 'dns':
        for (const r of w.dns) v.emit(`dns|${r.name}|${r.data}`)
        blocks.push({ type: 'table', cols: ['Name', 'Type', 'Data', 'Timestamp'], rows: w.dns.map(r => ({ cells: [r.name, r.type, r.data, r.ts], actions: [{ id: 'dns.set', label: 'Change', fixed: { name: r.name }, params: [{ name: 'data', label: 'Address', type: 'text', def: r.data }] }, { id: 'dns.delete', label: 'Delete', fixed: { name: r.name }, danger: true, confirm: `Delete ${r.name}?` }] })) }); break
      case 'gpo':
        for (const g of w.ad.gpos) { v.emit(`gpo|${g.name}|links|${g.links.join(',')}`); v.emit(`gpo|${g.name}|effect|${g.effect ?? 'none'}`) }
        blocks.push({ type: 'table', cols: ['GPO', 'Linked to', 'Settings', 'Version', 'Last change'], rows: w.ad.gpos.map(g => ({ cells: [g.name, g.links.join(', ') || '(not linked)', g.effect ?? g.summary, String(g.version), `${clock(g.modified)} by ${g.modifiedBy}`], tone: tone(false, g.modified > v.s.start - 1440), actions: [...g.links.map(l => ({ id: 'gpo.unlink', label: `Unlink ${l}`, fixed: { gpo: g.name, ou: l } })), { id: 'gpo.revert', label: 'Restore previous version', fixed: { gpo: g.name } }] })) }); break
      case 'repl':
        for (const r of w.ad.replication) v.emit(`repl|${r.from}|${r.to}|${r.ok ? 'ok' : 'failing'}`)
        blocks.push({ type: 'table', cols: ['From', 'To', 'Result', 'Last success'], rows: w.ad.replication.map(r => ({ cells: [r.from, r.to, r.ok ? 'OK' : r.error, r.lastOkMin < 90 ? `${r.lastOkMin} min ago` : `${Math.round(r.lastOkMin / 60)} h ago`], tone: tone(!r.ok) })) }, { type: 'actions', actions: [{ id: 'repl.sync', label: 'Force replication' }, ...(['DC01', 'DC02'] as const).map(n => ({ id: 'dev.time.sync', label: `Resync clock on ${n}`, fixed: { device: n } }))] }); break
      case 'switch':
        for (const p of w.ports) { v.emit(`port|${p.id}|vlan|${p.vlan}`); v.emit(`port|${p.id}|${p.up ? 'up' : 'down'}`); if (p.desc.includes('Unknown')) v.emit(`port|${p.id}|unknown`) }
        blocks.push({ type: 'table', cols: ['Port', 'State', 'VLAN', 'Documented VLAN', 'Description', 'Device', 'MAC'], rows: w.ports.map(p => ({ cells: [p.id, p.up ? 'Up' : 'Down', String(p.vlan), String(p.expectedVlan), p.desc, p.device, p.mac], tone: tone(false, p.vlan !== p.expectedVlan), actions: [{ id: 'net.port.vlan', label: 'Set VLAN', fixed: { port: p.id }, params: [{ name: 'vlan', label: 'VLAN', type: 'select', options: ['10', '30', '40', '99'].map(x => ({ v: x, l: x })), def: String(p.vlan) }] }, { id: 'net.port.state', label: p.up ? 'Shut' : 'Enable', fixed: { port: p.id, up: !p.up }, danger: p.trusted }] as ActionDef[] })) }); break
      case 'certs':
        for (const c of w.certs) v.emit(`cert|${c.host}|${c.daysLeft <= 0 ? 'expired' : 'valid'}`)
        blocks.push({ type: 'table', cols: ['Host', 'Subject', 'Expires'], rows: w.certs.map(c => ({ cells: [c.host, c.subject, c.daysLeft <= 0 ? `Expired ${-c.daysLeft} days ago` : `${c.daysLeft} days`], tone: tone(c.daysLeft <= 0), actions: [{ id: 'cert.renew', label: 'Renew and bind', fixed: { host: c.host } }] })) }); break
      case 'wan':
        v.emit(`wan|${w.wan.up ? 'up' : 'down'}`)
        blocks.push({ type: 'props', rows: [{ k: 'Provider', v: w.wan.provider }, { k: 'Circuit', v: w.wan.circuit }, { k: 'Router interface', v: w.wan.up ? 'Up' : 'Up, line protocol down', tone: tone(!w.wan.up) }, { k: 'Loss to provider gateway', v: `${w.wan.up ? w.wan.loss : 100}%`, tone: tone(!w.wan.up) }, { k: 'Local equipment', v: 'Passed self-test; no alarms on our side' }] }); break
      default:
        for (const d of Object.values(w.devices)) if (isServer(d)) { see.disk(v, d); v.emit(`power|${d.name}|${d.power}`) }
        blocks.push({ type: 'table', cols: ['Server', 'Address', 'State', 'Free space', 'Boot'], rows: Object.values(w.devices).filter(isServer).map(d => ({ cells: [d.name, activeIp(d), d.power ? 'Up' : 'Down', d.disks.map(k => `${k.letter} ${k.freeGb}/${k.sizeGb} GB`).join('  '), `${Math.max(0, Math.round((v.s.now - d.bootedAt) / 1440))} d ago`], tone: tone(!d.power || d.disks.some(k => k.freeGb < 5)), go: { tool: 'services', sel: d.name } })) })
        blocks.push({ type: 'actions', title: 'File server storage (FS01 D:)', actions: [{ id: 'srv.cleanup', label: 'Remove rotated logs and temp exports', fixed: { device: 'FS01', what: 'temp', letter: 'D:' } }, { id: 'srv.cleanup', label: 'Delete old user folders', fixed: { device: 'FS01', what: 'user', letter: 'D:' }, danger: true, confirm: 'Deletes live user data.' }] })
        blocks.push({ type: 'table', title: 'Shares', cols: ['Share', 'Read/write', 'Read only', 'Owner', 'Free'], rows: w.shares.map(s => ({ cells: [s.path, s.rw, s.ro, person(w, s.ownerId).name, `${shareDisk(w, s).freeGb} GB`] })) })
    }
    return { ...base, subtitle: nav.find(n => n.id === base.sel)?.label, blocks }
  },
}

export function buildView(s: ShiftState, tool: string, sel: string | undefined, tab: string | undefined, screens: Screens): { view: ToolView; facts: string[] } | { error: string } {
  const def = TOOLS.find(t => t.id === tool)
  if (!def || !Object.hasOwn(B, tool)) return { error: 'No such tool.' }
  if (s.tier < def.tier) return { error: `${def.label} is not available to Tier ${s.tier}.` }
  const facts: string[] = []
  const built = B[tool]({ s, w: s.world, emit: f => facts.push(f), screens }, sel, tab)
  return { view: { tool, ...built }, facts }
}
