import Database from 'better-sqlite3'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { Settings } from '../shared/schemas'
import type { Review } from '../engine/score'
import type { ShiftState } from '../engine/types'

export interface ShiftRow { id: string; created: number; updated: number; status: 'active' | 'ended' | 'abandoned'; config: string; state: string; summary: string | null }
export interface ResultRow { shift_id: string; template: string; title: string; tier: number; technical: number; communication: number | null; documentation: number | null; outcome: string; skills: string; aplus: string; grade_source: string | null; ts: number }
export interface ReviewRow { template: string; ease: number; interval_days: number; due: number; reps: number; lapses: number; last_score: number }

const DAY = 86_400_000

export class Db {
  readonly raw: Database.Database
  constructor(file: string) {
    if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true })
    this.raw = new Database(file)
    this.raw.pragma('journal_mode = WAL')
    this.raw.pragma('foreign_keys = ON')
    const v = this.raw.pragma('user_version', { simple: true }) as number
    if (v < 1) {
      this.raw.exec(`
        CREATE TABLE settings (k TEXT PRIMARY KEY, v TEXT NOT NULL);
        CREATE TABLE shifts (id TEXT PRIMARY KEY, created INTEGER NOT NULL, updated INTEGER NOT NULL, status TEXT NOT NULL, config TEXT NOT NULL, state TEXT NOT NULL, summary TEXT);
        CREATE TABLE results (id INTEGER PRIMARY KEY, shift_id TEXT NOT NULL REFERENCES shifts(id) ON DELETE CASCADE, template TEXT NOT NULL, title TEXT NOT NULL, tier INTEGER NOT NULL, technical INTEGER NOT NULL, communication INTEGER, documentation INTEGER, outcome TEXT NOT NULL, skills TEXT NOT NULL, aplus TEXT NOT NULL, grade_source TEXT, ts INTEGER NOT NULL);
        CREATE TABLE memory (site TEXT PRIMARY KEY, data TEXT NOT NULL);
        CREATE TABLE reviews (template TEXT PRIMARY KEY, ease REAL NOT NULL, interval_days REAL NOT NULL, due INTEGER NOT NULL, reps INTEGER NOT NULL, lapses INTEGER NOT NULL, last_score INTEGER NOT NULL);
        CREATE INDEX results_shift ON results(shift_id);`)
      this.raw.pragma('user_version = 1')
    }
  }
  close() { this.raw.close() }

  settings(): Settings {
    const row = this.raw.prepare('SELECT v FROM settings WHERE k = ?').get('app') as { v: string } | undefined
    let saved: unknown = {}
    try { saved = row ? JSON.parse(row.v) : {} } catch { /* corrupted row falls back to defaults */ }
    const p = Settings.safeParse(saved)
    return p.success ? p.data : Settings.parse({})
  }
  saveSettings(s: Settings) { this.raw.prepare('INSERT INTO settings (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v').run('app', JSON.stringify(s)) }

  saveShift(s: ShiftState, status: ShiftRow['status'], summary: string | null = null) {
    const now = Date.now()
    this.raw.prepare(`INSERT INTO shifts (id, created, updated, status, config, state, summary) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET updated = excluded.updated, status = excluded.status, state = excluded.state, summary = COALESCE(excluded.summary, shifts.summary)`)
      .run(s.id, now, now, status, JSON.stringify(s.config), JSON.stringify(s), summary)
  }
  activeShift(): ShiftState | null {
    const row = this.raw.prepare("SELECT state FROM shifts WHERE status = 'active' ORDER BY updated DESC LIMIT 1").get() as { state: string } | undefined
    if (!row) return null
    try { return JSON.parse(row.state) as ShiftState } catch { return null }
  }
  shift(id: string): ShiftState | null {
    const row = this.raw.prepare('SELECT state FROM shifts WHERE id = ?').get(id) as { state: string } | undefined
    return row ? (JSON.parse(row.state) as ShiftState) : null
  }
  shifts() { return this.raw.prepare("SELECT id, created, updated, status, config, summary FROM shifts WHERE status != 'abandoned' ORDER BY created DESC LIMIT 100").all() as Omit<ShiftRow, 'state'>[] }
  anyShift() { return !!this.raw.prepare('SELECT 1 FROM shifts LIMIT 1').get() }

  addResults(shiftId: string, rs: Review[], schedule = true) {
    const ins = this.raw.prepare('INSERT INTO results (shift_id, template, title, tier, technical, communication, documentation, outcome, skills, aplus, grade_source, ts) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    this.raw.transaction(() => {
      this.raw.prepare('DELETE FROM results WHERE shift_id = ?').run(shiftId)
      for (const r of rs) { ins.run(shiftId, r.templateId, r.title, r.tier, r.technical, r.communication, r.documentation, r.outcome, JSON.stringify(r.skills), JSON.stringify(r.aplus), r.gradeSource, Date.now()); if (schedule) this.review(r.templateId, r.technical) }
    })()
  }
  results() { return this.raw.prepare('SELECT shift_id, template, title, tier, technical, communication, documentation, outcome, skills, aplus, grade_source, ts FROM results ORDER BY ts').all() as ResultRow[] }

  memory(site: string): ShiftState['memory'] {
    const row = this.raw.prepare('SELECT data FROM memory WHERE site = ?').get(site) as { data: string } | undefined
    try { return row ? (JSON.parse(row.data) as ShiftState['memory']) : {} } catch { return {} }
  }
  saveMemory(site: string, m: ShiftState['memory']) { this.raw.prepare('INSERT INTO memory (site, data) VALUES (?, ?) ON CONFLICT(site) DO UPDATE SET data = excluded.data').run(site, JSON.stringify(m)) }

  // ---- spaced repetition (SM-2 style) ----
  review(template: string, score: number, now = Date.now()) {
    const row = this.raw.prepare('SELECT * FROM reviews WHERE template = ?').get(template) as ReviewRow | undefined
    const n = nextReview(row ?? null, score, now)
    this.raw.prepare('INSERT INTO reviews (template, ease, interval_days, due, reps, lapses, last_score) VALUES (@template, @ease, @interval_days, @due, @reps, @lapses, @last_score) ON CONFLICT(template) DO UPDATE SET ease = excluded.ease, interval_days = excluded.interval_days, due = excluded.due, reps = excluded.reps, lapses = excluded.lapses, last_score = excluded.last_score').run({ template, ...n })
  }
  reviews() { return this.raw.prepare('SELECT * FROM reviews ORDER BY due').all() as ReviewRow[] }
}

export function nextReview(prev: Omit<ReviewRow, 'template'> | null, score: number, now: number): Omit<ReviewRow, 'template'> {
  const q = score >= 90 ? 5 : score >= 80 ? 4 : score >= 70 ? 3 : score >= 50 ? 2 : 1
  const ease = Math.max(1.3, (prev?.ease ?? 2.5) + (0.1 - (5 - q) * (0.08 + (5 - q) * 0.02)))
  const reps = q < 3 ? 0 : (prev?.reps ?? 0) + 1
  const interval_days = q < 3 ? 1 : reps === 1 ? 2 : reps === 2 ? 6 : Math.round((prev?.interval_days ?? 6) * ease)
  return { ease, reps, interval_days, due: now + interval_days * DAY, lapses: (prev?.lapses ?? 0) + (q < 3 ? 1 : 0), last_score: score }
}
