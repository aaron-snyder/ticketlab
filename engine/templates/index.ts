import type { Template } from '../types'
import { TIER1A } from './tier1a'
import { TIER1B } from './tier1b'

export const TEMPLATES: Template[] = [...TIER1A, ...TIER1B]
export const templateById = (id: string): Template => {
  const t = TEMPLATES.find(x => x.id === id)
  if (!t) throw new Error(`unknown template ${id}`)
  return t
}
