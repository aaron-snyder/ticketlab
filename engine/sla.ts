import type { Org, Ticket } from './types'

export const TARGETS: Record<number, { response: number; resolve: number }> = { 1: { response: 10, resolve: 60 }, 2: { response: 20, resolve: 120 }, 3: { response: 45, resolve: 240 }, 4: { response: 90, resolve: 480 } }

export interface Sla { priority: number; responseDue: number; resolveDue: number; responseLeft: number; resolveLeft: number; responseMet: boolean | null; resolveMet: boolean | null; paused: boolean }

/** Pending time stops the resolution clock; the response clock never pauses. */
export function slaFor(t: Ticket, priority: number, org: Org, now: number): Sla {
  const base = TARGETS[priority]
  const f = org.slaFactor
  const pending = t.pendingTotal + (t.pendingSince !== null ? now - t.pendingSince : 0)
  const responseDue = t.opened + base.response * f
  const resolveDue = t.opened + base.resolve * f + pending
  const done = t.resolvedAt ?? t.escalation?.t ?? null
  return {
    priority, responseDue, resolveDue, responseLeft: responseDue - now, resolveLeft: resolveDue - now, paused: t.pendingSince !== null,
    responseMet: t.firstResponse !== null ? t.firstResponse <= responseDue : now > responseDue ? false : null,
    resolveMet: done !== null ? done <= resolveDue : now > resolveDue ? false : null,
  }
}
