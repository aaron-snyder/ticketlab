import { createContext, useContext } from 'react'
import type { Cmd, Settings, ShiftConfig } from '../../shared/schemas'
import type { Meta, ShiftView } from '../../server/session'
import type { AiStatus } from '../../server/ai/service'
import type { ToolView } from '../../engine/types'

export type { Meta, ShiftView, AiStatus, Settings, ShiftConfig, ToolView }
export type TicketView = ShiftView['tickets'][number]
export interface Snapshot { rev: number; shift: ShiftView | null; ai: AiStatus; settings: Settings }

export class ApiError extends Error { constructor(readonly status: number, m: string) { super(m) } }
export async function get<T>(path: string): Promise<T> {
  const r = await fetch(path, { cache: 'no-store' })
  const j = await r.json().catch(() => ({})) as T & { error?: string }
  if (!r.ok) throw new ApiError(r.status, j.error ?? 'Request failed.')
  return j
}
export async function post<T>(path: string, body: unknown): Promise<T> {
  const r = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  const j = await r.json().catch(() => ({})) as T & { error?: string }
  if (!r.ok) throw new ApiError(r.status, j.error ?? 'Request failed.')
  return j
}
export async function cmd<T = unknown>(c: Cmd): Promise<T> { return (await post<{ result: T }>('/api/cmd', c)).result }

export type Page = 'desk' | 'kb' | 'learn' | 'ai' | 'setup'
export interface Store {
  snap: Snapshot; meta: Meta; now: number; page: Page; go: (p: Page) => void
  /** Runs a command, refreshes, and shows errors as a toast. Null means it failed; a command with no result gives true. */
  run: <T = unknown>(c: Cmd, quiet?: boolean) => Promise<T | null>
  refresh: () => Promise<void>; say: (text: string, tone?: 'info' | 'good' | 'warn' | 'bad') => void
  tool: { id: string; sel?: string; tab?: string }; openTool: (id: string, sel?: string, tab?: string) => void
  ticket: TicketView | null; pick: (id: string | null) => void
  modal: Modal | null; setModal: (m: Modal | null) => void
  ask: (q: Ask) => Promise<string | null>
  /** True when starting another shift is fine. Asks first if one is in progress. */
  mayReplace: () => Promise<boolean>
}
export interface Ask { title: string; text?: string; input?: string; ok?: string; danger?: boolean }
export type Modal = { kind: 'review'; ticket: string } | { kind: 'debrief' } | { kind: 'help' } | { kind: 'palette' } | { kind: 'end' } | { kind: 'tutorial' }
/** Unsent text per ticket, kept while the player moves around. */
export const drafts: Record<string, { talk?: string; resolve?: { kind: 'resolve' | 'escalate'; code: string; team: string; cause: string; notes: string } }> = {}
export const Ctx = createContext<Store | null>(null)
export const useStore = () => useContext(Ctx)!
export const hm = (m: number) => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(Math.floor(m) % 60).padStart(2, '0')}`
export const mins = (m: number) => { const a = Math.abs(Math.round(m)); return `${m < 0 ? '-' : ''}${a >= 60 ? `${Math.floor(a / 60)}h ${a % 60}m` : `${a}m`}` }
