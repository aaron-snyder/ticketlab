/** Plain constants, kept free of zod so the browser bundle stays small. */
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

/** Priority matrix: impact x urgency (1 = high). */
export function priorityOf(impact: number, urgency: number): 1 | 2 | 3 | 4 {
  const s = impact + urgency
  return s <= 2 ? 1 : s === 3 ? 2 : s === 4 ? 3 : 4
}
