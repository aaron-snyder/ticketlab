export interface KbArticle { id: string; title: string; tags: string[]; body: string }
const a = (id: string, title: string, tags: string[], body: string): KbArticle => ({ id, title, tags, body: body.trim() })
export const KB: KbArticle[] = [
  a('KB-101', 'Verifying who is calling', ['identity', 'reset', 'mfa'], 'x'),
  a('KB-102', 'Locked, expired and disabled accounts', ['account'], 'x'),
]
