import type { Template } from '../types'
import { TIER1A } from './tier1a'
import { TIER1B } from './tier1b'
import { TIER2 } from './tier2'
import { TIER3 } from './tier3'

export const TEMPLATES: Template[] = [...TIER1A, ...TIER1B, ...TIER2, ...TIER3]
export const templateById = (id: string): Template => {
  const t = TEMPLATES.find(x => x.id === id)
  if (!t) throw new Error(`unknown template ${id}`)
  return t
}
