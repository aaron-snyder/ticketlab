import type { Template } from '../types'
import { TIER1A } from './tier1a'

export const TEMPLATES: Template[] = [...TIER1A]
export const templateById = (id: string): Template => {
  const t = TEMPLATES.find(x => x.id === id)
  if (!t) throw new Error(`unknown template ${id}`)
  return t
}
