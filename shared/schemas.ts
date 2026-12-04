import { z } from 'zod'

// No runtime code generation, so the page can keep a strict content security policy.
z.config({ jitless: true })

// ---------- enums ----------
export const JOB_TYPES = ['corporate', 'msp', 'hospital', 'school', 'city', 'police', 'hotel', 'custom'] as const
export const FOCUS = ['accounts', 'printing', 'network', 'endpoint', 'software', 'email', 'security', 'servers', 'backup', 'requests'] as const
export const CHANNELS = ['ticket', 'chat', 'phone', 'walkup'] as const
export const TICKET_STATES = ['new', 'in_progress', 'pending', 'resolved', 'closed', 'escalated'] as const
export const CATEGORIES = ['Accounts & Access', 'Hardware', 'Printing', 'Network', 'Software', 'Email & Collaboration', 'Security', 'Servers & Infrastructure', 'Backup & Recovery', 'Mobile'] as const
export const TEAMS = ['Tier 2 Support', 'Infrastructure', 'Network Operations', 'Security Operations', 'Identity & HR', 'Vendor / ISP', 'Field Hardware'] as const
export const RESOLUTION_CODES = ['Fixed', 'Request fulfilled', 'Denied per policy', 'User education', 'Duplicate', 'Workaround'] as const

export type JobType = (typeof JOB_TYPES)[number]
export type Focus = (typeof FOCUS)[number]
export type Channel = (typeof CHANNELS)[number]
export type TicketState = (typeof TICKET_STATES)[number]
export type Category = (typeof CATEGORIES)[number]
export type Team = (typeof TEAMS)[number]
export type Tier = 1 | 2 | 3

// ---------- shift configuration ----------
export const CustomOrg = z.object({
  orgName: z.string().trim().min(2).max(60),
  departments: z.array(z.string().trim().min(2).max(40)).min(3).max(8),
  lobApp: z.string().trim().min(2).max(40),
  critical: z.string().trim().max(40).default(''),
})
export type CustomOrg = z.infer<typeof CustomOrg>

export const ShiftConfig = z.object({
  jobType: z.enum(JOB_TYPES),
  custom: CustomOrg.optional(),
  tier: z.enum(['1', '2', '3', 'mixed']),
  lengthMin: z.number().int().min(30).max(540),
  speed: z.number().min(0.5).max(60),
  volume: z.number().int().min(1).max(20),
  difficulty: z.enum(['easy', 'normal', 'hard']),
  interruptions: z.enum(['none', 'some', 'many']),
  focus: z.array(z.enum(FOCUS)).max(FOCUS.length),
  mode: z.enum(['practice', 'assessment']),
  seed: z.string().trim().min(1).max(40).regex(/^[\w .-]+$/, 'Letters, numbers, spaces, dot, dash and underscore only'),
  site: z.string().trim().min(1).max(20).regex(/^[\w-]+$/).default('HQ1'),
  useAi: z.boolean().default(false),
  aiCap: z.number().int().min(0).max(500).default(40),
  demo: z.boolean().optional(),
  only: z.array(z.string().max(60)).max(20).optional(),
})
export type ShiftConfig = z.infer<typeof ShiftConfig>

// ---------- settings ----------
export const Settings = z.object({
  theme: z.enum(['system', 'light', 'dark']).default('system'),
  aiEnabled: z.boolean().default(false),
  aiModel: z.string().trim().max(60).regex(/^[A-Za-z0-9._-]*$/).default('gpt-6-luna'),
  aiCap: z.number().int().min(0).max(500).default(40),
  tutorialDone: z.boolean().default(false),
})
export type Settings = z.infer<typeof Settings>

// ---------- AI outputs ----------
// Codex requires every property to be listed in `required`, so nothing is optional here.
export const AiWording = z.object({
  tickets: z.array(z.object({
    ref: z.string().max(40),
    voice: z.string().min(3).max(240),
    shortDescription: z.string().min(4).max(110),
    body: z.string().min(10).max(900),
  })).min(1).max(6),
})
export type AiWording = z.infer<typeof AiWording>

export const AiReply = z.object({
  reply: z.string().min(1).max(700),
  saysWorking: z.enum(['yes', 'no', 'not_mentioned']),
  mood: z.enum(['calmer', 'same', 'more_upset']),
})
export type AiReply = z.infer<typeof AiReply>

export const COMM_CRITERIA = ['Courtesy and empathy', 'Plain language', 'Sets expectations', 'Useful questions', 'Confirms outcome'] as const
export const DOC_CRITERIA = ['Problem stated', 'Steps taken', 'Cause recorded', 'Fix recorded', 'Verification recorded'] as const
const Criterion = z.object({ criterion: z.string().max(60), score: z.number().int().min(0).max(4), quote: z.string().max(400), comment: z.string().max(300) })
export const AiGrade = z.object({ communication: z.array(Criterion).length(5), documentation: z.array(Criterion).length(5) })
export type AiGrade = z.infer<typeof AiGrade>
export type GradedCriterion = z.infer<typeof Criterion>

export const AiPing = z.object({ ok: z.boolean(), message: z.string().max(200) })
export type AiPing = z.infer<typeof AiPing>

// ---------- client commands ----------
const id = z.string().min(1).max(60)
const text = z.string().trim().min(1).max(4000)
const params = z.record(z.string().max(40), z.union([z.string().max(400), z.number(), z.boolean()]))

export const Cmd = z.discriminatedUnion('type', [
  z.object({ type: z.literal('clock'), running: z.boolean().optional(), speed: z.number().min(0.5).max(60).optional() }),
  z.object({ type: z.literal('clock.skip'), minutes: z.number().min(1).max(30) }),
  z.object({ type: z.literal('shift.end') }),
  z.object({ type: z.literal('shift.abandon') }),
  z.object({ type: z.literal('focus'), ticket: id.nullable() }),
  z.object({
    type: z.literal('ticket.update'), ticket: id,
    patch: z.object({
      category: z.enum(CATEGORIES).optional(), kind: z.enum(['incident', 'request']).optional(),
      impact: z.number().int().min(1).max(3).optional(), urgency: z.number().int().min(1).max(3).optional(),
      state: z.enum(['in_progress', 'pending']).optional(), assigned: z.boolean().optional(), device: z.string().max(40).optional(),
    }),
  }),
  z.object({ type: z.literal('ticket.note'), ticket: id, text, kind: z.enum(['work', 'customer']) }),
  z.object({ type: z.literal('ticket.resolve'), ticket: id, code: z.enum(RESOLUTION_CODES), cause: z.string().max(60), notes: text }),
  z.object({ type: z.literal('ticket.escalate'), ticket: id, team: z.enum(TEAMS), cause: z.string().max(60), notes: text }),
  z.object({ type: z.literal('ticket.reopen'), ticket: id }),
  z.object({ type: z.literal('ticket.close'), ticket: id }),
  z.object({ type: z.literal('ticket.link'), ticket: id, to: id, rel: z.enum(['duplicate', 'problem']) }),
  z.object({ type: z.literal('ticket.unlink'), ticket: id }),
  z.object({ type: z.literal('ticket.kb'), ticket: id, kb: id }),
  z.object({ type: z.literal('problem.create'), ticket: id, title: z.string().trim().min(3).max(120) }),
  z.object({ type: z.literal('verify'), ticket: id, method: z.enum(['callback', 'badge', 'manager']) }),
  z.object({ type: z.literal('approval'), ticket: id, kind: z.enum(['manager', 'data_owner', 'hr', 'change']), reason: z.string().trim().max(400).default('') }),
  z.object({ type: z.literal('security.report'), ticket: id, notes: text }),
  z.object({ type: z.literal('hardware.dispatch'), ticket: id, device: id, part: z.enum(['drive', 'memory', 'dock', 'cable', 'battery', 'printer']) }),
  z.object({ type: z.literal('say'), ticket: id, text }),
  z.object({ type: z.literal('call'), call: id, action: z.enum(['answer', 'decline', 'hangup']) }),
  z.object({ type: z.literal('ping.reply'), ping: id, text }),
  z.object({ type: z.literal('hint'), ticket: id }),
  z.object({ type: z.literal('tool.view'), tool: id, sel: z.string().max(80).optional(), tab: z.string().max(40).optional() }),
  z.object({ type: z.literal('tool.act'), action: id, params }),
  z.object({ type: z.literal('term'), line: z.string().max(500), on: z.string().max(40) }),
  z.object({ type: z.literal('kb.read'), kb: id }),
  z.object({ type: z.literal('pin'), ticket: id, text: z.string().max(3000) }),
])
export type Cmd = z.infer<typeof Cmd>

/** Priority matrix: impact x urgency (1 = high). */
export function priorityOf(impact: number, urgency: number): 1 | 2 | 3 | 4 {
  const s = impact + urgency
  return s <= 2 ? 1 : s === 3 ? 2 : s === 4 ? 3 : 4
}
