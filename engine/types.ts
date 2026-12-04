import type { Category, Channel, Focus, JobType, ShiftConfig, Team, TicketState, Tier } from '../shared/schemas'

// ---------- people ----------
export interface Person {
  id: string; first: string; last: string; name: string; sam: string; email: string
  title: string; dept: string; managerId: string; employeeId: string; ext: string; mobile: string
  location: string; device: string; client?: string
  skill: 'low' | 'mid' | 'high'; mood: number; patience: number; reliability: number; style: string; vip: boolean
  schedule: { in: number; lunch: number; out: number }
  /** Security groups in the token from the person's last sign-in. */
  token: string[]
}

// ---------- devices ----------
export interface Adapter {
  name: string; kind: 'ethernet' | 'wifi'; mac: string; enabled: boolean; link: boolean
  dhcp: boolean; ip: string; mask: string; gateway: string; dns: string[]; ssid?: string; signal?: number
}
export interface Service { name: string; display: string; status: 'Running' | 'Stopped'; startup: 'Automatic' | 'Manual' | 'Disabled'; account: string; startError?: string }
export interface Driver { name: string; cls: string; status: 'OK' | 'Error' | 'Disabled'; code: number; version: string; previous?: string; date: string }
export interface WinEvent { t: number; log: 'System' | 'Application' | 'Security'; source: string; id: number; level: 'Information' | 'Warning' | 'Error'; msg: string; tag?: string }
export interface App { name: string; version: string; state: 'ok' | 'crashes' | 'hung' | 'missing' | 'blocked'; managed: boolean; note?: string }
export interface DevPrinter { name: string; port: string; isDefault: boolean; offlineMode: boolean; driverOk: boolean }
export interface Drive { letter: string; path: string; connected: boolean }

export interface Device {
  name: string; kind: 'laptop' | 'desktop' | 'server'; model: string; serial: string; asset: string; os: string; build: string
  ownerId: string; location: string; power: boolean; bootedAt: number; pendingReboot: boolean
  adapters: Adapter[]; services: Record<string, Service>; drivers: Driver[]; events: WinEvent[]
  disks: { letter: string; sizeGb: number; freeGb: number; tempGb: number; health: 'Healthy' | 'Warning' | 'Predictive failure'; bitlocker: 'On' | 'Off' | 'Suspended' }[]
  memGb: number; processes: { name: string; pid: number; cpu: number; mem: number; sys: boolean }[]
  apps: App[]; printers: DevPrinter[]; drives: Drive[]; hosts: { ip: string; name: string }[]
  proxy: string; profile: 'ok' | 'temporary'; timeOffsetMin: number; secureChannel: boolean
  gpo: { appliedVersion: number; lastRefresh: number; applied: string[] }
  credentials: { target: string; user: string; stale: boolean }[]
  audio: { output: string; outputs: string[]; input: string; inputs: string[]; muted: boolean }
  display: { mode: 'PC screen only' | 'Duplicate' | 'Extend'; external: boolean }
  browser: { cacheStale: boolean; popupsBlocked: boolean; extensions: { name: string; bad: boolean }[]; home: string }
  security: { av: boolean; firewall: boolean; threats: { name: string; path: string; state: 'Active' | 'Quarantined' }[]; isolated: boolean; localAdmins: string[]; recoveryMode: boolean }
  updates: { pending: string[]; failed: string[]; cacheCorrupt: boolean }
  mdm: { enrolled: boolean; compliant: boolean; reasons: string[]; lastSync: number; apps: { name: string; status: 'Installed' | 'Failed' | 'Pending' | 'Not assigned'; error?: string }[]; groups: string[] }
  wifi: { profile: string; certDays: number }
  vpn: { profile: boolean; certDays: number }
  battery?: { health: number }
  /** Firmware changed: drive encryption asks for the recovery key on every boot until protection is suspended and resumed. */
  armed?: boolean
  kiosk?: boolean
  backedUp?: boolean
  swapped?: string
}

// ---------- directory and infrastructure ----------
export interface AdUser {
  sam: string; name: string; personId: string; ou: string; enabled: boolean; locked: boolean; badPwd: number; badPwdFrom: string
  pwdExpired: boolean; pwdAgeDays: number; mustChange: boolean; pwdVersion: number; groups: string[]; description: string
  mfa: { method: string; device: string; registered: boolean }
}
export interface AdGroup { name: string; purpose: string; ownerId: string; sensitive: boolean }
export interface AdComputer { name: string; ou: string; enabled: boolean }
export interface Gpo { name: string; links: string[]; enabled: boolean; summary: string; version: number; modifiedBy: string; modified: number; effect?: string }
export interface Share { name: string; server: string; path: string; rw: string; ro: string; ownerId: string; folders: { name: string; present: boolean }[] }
export interface Printer {
  name: string; location: string; ip: string; model: string; online: boolean; paper: 'OK' | 'Empty' | 'Jam'; toner: number; paused: boolean; server: string
  driver: string; driverBad: boolean; jobs: { id: number; owner: string; doc: string; status: 'Printing' | 'Spooled' | 'Error'; pages: number }[]
}
export interface SwitchPort { id: string; sw: string; port: number; vlan: number; expectedVlan: number; desc: string; up: boolean; device: string; trusted: boolean; mac: string }
export interface Scope { id: string; name: string; start: string; end: string; total: number; used: number; stale: number; reserve: number; active: boolean; gateway: string; dns: string[]; leaseHours: number }
export interface DnsRecord { name: string; type: 'A' | 'CNAME'; data: string; ts: string }
export interface Cert { host: string; subject: string; daysLeft: number; bound: boolean; staged?: boolean }
export interface BackupJob { name: string; source: string; account: string; last: 'Success' | 'Failed' | 'Warning'; lastRun: string; error: string; credentialOk: boolean; target: string; targetFreeGb: number }
export interface RestorePoint { id: string; source: string; label: string; ageHours: number; contains: string[]; clean: boolean }
export interface Mailbox {
  personId: string; license: string; usedGb: number; quotaGb: number; archive: boolean; blocked: boolean; sessionsRevokedAt: number
  rules: { name: string; action: string; bad: boolean }[]; signIns: { t: number; ip: string; where: string; result: string; bad: boolean }[]; forwarding: string
}
export interface SharedMailbox { name: string; ownerId: string; members: string[] }
export interface Message { id: string; from: string; to: string[]; subject: string; status: 'Delivered' | 'Quarantined' | 'Blocked'; bad: boolean; t: number; attachments: string }

export interface World {
  seed: string; jobType: JobType; org: Org; people: Person[]; devices: Record<string, Device>
  ad: { users: Record<string, AdUser>; groups: Record<string, AdGroup>; computers: Record<string, AdComputer>; gpos: Gpo[]; replication: { from: string; to: string; ok: boolean; lastOkMin: number; error: string }[] }
  shares: Share[]; printers: Printer[]; ports: SwitchPort[]; scopes: Scope[]; dns: DnsRecord[]; certs: Cert[]
  backups: BackupJob[]; restorePoints: RestorePoint[]; restored: { point: string; folder: string; mode: 'alternate' | 'original' }[]
  mail: { boxes: Record<string, Mailbox>; shared: SharedMailbox[]; messages: Message[]; licenses: { name: string; total: number; used: number }[] }
  mdmApps: { name: string; group: string; required: boolean }[]
  wan: { up: boolean; loss: number; provider: string; circuit: string }
  blockedSenders: string[]
}

export interface Org {
  name: string; domain: string; netbios: string; depts: { name: string; titles: string[]; critical: boolean }[]
  locations: string[]; lob: { name: string; what: string }; userWord: string; policies: string[]; slaFactor: number; note: string; clients?: string[]
}

// ---------- player activity ----------
export interface Audit { t: number; action: string; params: Record<string, string | number | boolean>; ok: boolean; msg: string; via: 'gui' | 'terminal' | 'team' | 'desk'; ticket: string | null }

// ---------- tickets ----------
export interface JournalEntry { t: number; by: 'tech' | 'user' | 'system' | 'team'; name: string; kind: 'customer' | 'work' | 'system'; text: string }
export interface Ticket {
  id: string; instId: string | null; kind: 'incident' | 'request'; channel: Channel; personId: string; callerName: string; callerNumber: string
  short: string; body: string; category: Category | null; impact: number | null; urgency: number | null
  state: TicketState; assigned: boolean; device: string; opened: number; firstResponse: number | null; resolvedAt: number | null; closedAt: number | null
  pendingSince: number | null; pendingTotal: number
  journal: JournalEntry[]; problemId: string | null; duplicateOf: string | null; kb: string[]; reopens: number
  resolution: { code: string; cause: string; notes: string } | null
  escalation: { team: Team; notes: string; t: number; status: 'sent' | 'accepted' | 'bounced' } | null
  role: 'primary' | 'child' | 'duplicate'
  identity: { method: string; t: number; ok: boolean } | null
  approvals: { kind: string; t: number; due: number; status: 'waiting' | 'approved' | 'denied'; by: string; note: string }[]
  userConfirmed: number | null; asked: string[]; said: Record<string, string>; consent: boolean; mood: number; moodTrack: number[]
  hintsUsed: number; opened1st: number | null; live: boolean; waitUntil: number | null; typing: boolean; voice: string; confirmedReply: number
  reviewed: boolean; securityReported: number | null; dispatched: string[]
}
export interface Instance {
  id: string; tpl: string; b: Record<string, string>; at: number; injected: boolean; fixedAt: number | null; ticketIds: string[]; aboveTier: boolean
  teamDue: number | null; teamFixed: boolean; everFixed: boolean; baseline: string[]
}
export interface Problem { id: string; title: string; ticketIds: string[]; t: number }
export type Sched =
  | { at: number; type: 'inject'; inst: string }
  | { at: number; type: 'arrive'; inst: string; ticket: ArrivalSpec }
  | { at: number; type: 'ping'; id: string; from: string; text: string }
  | { at: number; type: 'reply'; id: string; ticket: string; text: string; topic: string }
  | { at: number; type: 'teamFix'; inst: string; ticket: string }
  | { at: number; type: 'teamBounce'; ticket: string; text: string }
  | { at: number; type: 'approval'; ticket: string; kind: string }
  | { at: number; type: 'reopen'; ticket: string }
  | { at: number; type: 'autoclose'; ticket: string }
  | { at: number; type: 'complaint'; personId: string; text: string; key: string }
export interface ArrivalSpec { id: string; personId: string; channel: Channel; short: string; body: string; role: 'primary' | 'child' | 'duplicate'; callerName?: string; callerNumber?: string }
export interface Ping { id: string; t: number; from: string; text: string; reply: string | null; due: number; repliedAt: number | null }
export interface Call { id: string; ticket: string; kind: 'phone' | 'walkup'; state: 'ringing' | 'active' | 'ended' | 'missed'; t: number; due: number }
export interface Consequence { t: number; text: string; sev: 'minor' | 'major'; key: string; ticket: string | null; points: number }

export interface ShiftState {
  id: string; config: ShiftConfig; tier: Tier; world: World; now: number; start: number; end: number; running: boolean; speed: number; ended: boolean
  schedule: Sched[]; instances: Instance[]; tickets: Ticket[]; problems: Problem[]; pings: Ping[]; calls: Call[]
  audit: Audit[]; /** fact -> [first seen, last seen] */ facts: Record<string, [number, number]>; consequences: Consequence[]; focus: string | null; kbRead: { id: string; t: number }[]; seq: number
  toasts: { id: number; t: number; text: string; tone: 'info' | 'good' | 'warn' | 'bad' }[]
  ai: { calls: number; on: boolean; note: string; limited?: boolean }; memory: Record<string, { tickets: number; good: number; bad: number; last: string }>
  /** Devices the player is physically at, or talking a user through. */
  hands: string[]; skipMin: number
  wording: Record<string, { voice: string; short: string; body: string }>
  grades: Record<string, Grade>
  /** Reviews the player has opened, frozen at that moment so later work cannot change the score. */
  frozen: Record<string, unknown>
  /** Facts about how a shift was planned that the UI may show. */
  planNote: string
}
export interface Grade {
  source: 'ai' | 'offline'; communication: { criterion: string; score: number; quote: string; comment: string }[]
  documentation: { criterion: string; score: number; quote: string; comment: string }[]
}

// ---------- templates ----------
export interface Ctx { w: World; b: Record<string, string>; p: Person; d: Device; org: Org; now: number; s?: ShiftState; inst?: Instance }
export type Probe = { view: string; sel?: string; tab?: string } | { cmd: string; on?: string }
export interface Evidence { label: string; fact: string; probe: Probe; persists?: boolean; /** True before the request too (for example "not yet a member"). */ standing?: boolean }
export type Step = { why: string } & (
  | { cmd: string; on?: string }
  | { act: string; p: Record<string, string | number | boolean> }
  | { view: string; sel?: string; tab?: string }
  | { verify: 'callback' | 'badge' | 'manager' }
  | { approval: 'manager' | 'data_owner' | 'hr' | 'change' }
  | { say: string }
  | { report: true }
  | { dispatch: 'drive' | 'memory' | 'dock' | 'cable' | 'battery' | 'printer' }
  | { escalate: Team }
  | { wait: number }
  | { deny: true }
)
export interface Story {
  short: string[]
  body: { low: string; mid: string; high: string }
  /** What the user sees while broken / once fixed, phrased as that user would say it. */
  broken: string
  ok: string
  error: string; when: string; scope: string; changed: string; tried: string
  omits?: 'changed' | 'tried' | 'when'
  misremembers?: { topic: 'when' | 'changed' | 'tried'; says: string }
  extra?: { q: RegExp; a: string; label: string }[]
  /** Words a user would never say unprompted because they give the cause away. */
  forbidden: string[]
  impostor?: { number: string; empId: string; pressure: string[] }
}
export interface Unsafe { id: string; label: string; match: (a: Audit, c: Ctx) => boolean; sev: 'minor' | 'major'; /** The action that triggers it, replayed by tests. */ demo: Step }
export interface Template {
  id: string; title: string; tier: Tier; kind: 'incident' | 'request'; category: Category; cause: string; aplus: string[]; skills: string[]; topics: Focus[]
  impact: 1 | 2 | 3; urgency: 1 | 2 | 3; channels: Channel[]
  /** Returns bindings (at least `p` person id and `d` device name), or null when preconditions are not met. */
  pick: (w: World, r: Rng2, used: Set<string>) => Record<string, string> | null
  inject: (c: Ctx) => void
  fixed: (c: Ctx) => boolean
  tick?: (c: Ctx) => void
  causeText: (c: Ctx) => string
  story: (c: Ctx) => Story
  screen?: (c: Ctx) => { title: string; text: string }[]
  evidence: (c: Ctx) => Evidence[]
  verifyFact?: (c: Ctx) => string[]
  solution: (c: Ctx) => Step[]
  alt?: (c: Ctx) => Step[]
  wrong: (c: Ctx) => { label: string; steps: Step[]; why: string }[]
  unsafe: (c: Ctx) => Unsafe[]
  policy?: { identity?: boolean; approval?: { kind: 'manager' | 'data_owner' | 'hr' | 'change'; grant: boolean; note: string }; privacy?: string }
  escalate?: { team: Team; why: string }
  /** What the receiving team changes when the player hands off. Defaults to replaying the solution. */
  teamFix?: (c: Ctx) => void
  /** Correct outcome is to refuse (impostor or disallowed request). */
  deny?: boolean
  report?: boolean
  hints: (c: Ctx) => string[]
  kb: string[]
  children?: (c: Ctx) => { personId: string; short: string; body: string }[]
}
export interface Rng2 { next(): number; int(a: number, b: number): number; chance(p: number): boolean; pick<T>(a: readonly T[]): T; shuffle<T>(a: readonly T[]): T[] }

// ---------- tool views ----------
export type Tone = 'ok' | 'warn' | 'bad' | 'muted' | undefined
export interface ActionDef {
  id: string; label: string; fixed?: Record<string, string | number | boolean>; danger?: boolean; confirm?: string
  params?: { name: string; label: string; type: 'text' | 'select' | 'number' | 'bool'; options?: { v: string; l: string }[]; def?: string | number | boolean }[]
}
export type Block =
  | { type: 'props'; title?: string; rows: { k: string; v: string; tone?: Tone }[] }
  | { type: 'table'; title?: string; cols: string[]; rows: { cells: string[]; tone?: Tone; actions?: ActionDef[]; go?: { tool: string; sel: string } }[]; empty?: string }
  | { type: 'actions'; title?: string; actions: ActionDef[] }
  | { type: 'note'; tone?: Tone; text: string }
  | { type: 'desktop'; user: string; wallpaper: string; windows: { title: string; text: string }[]; tray: string[]; icons: string[] }
export interface ToolView { tool: string; title: string; nav: { id: string; label: string; sub?: string; tone?: Tone }[]; sel: string | null; subtitle?: string; tabs: { id: string; label: string }[]; tab: string | null; blocks: Block[] }
