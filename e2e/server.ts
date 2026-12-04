import { test as base, expect } from '@playwright/test'
import { fork, type ChildProcess } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export interface App { url: string; stop: () => Promise<void>; restart: () => Promise<void> }
let next = 8900

/** Runs the production server on a private port and database. */
export async function launch(env: Record<string, string> = {}): Promise<App> {
  const dir = mkdtempSync(join(tmpdir(), 'ticketlab-e2e-'))
  const port = next++
  let child: ChildProcess
  const up = () => new Promise<void>((ok, no) => {
    child = fork('dist/server.mjs', [], { env: { ...process.env, TICKETLAB_PORT: String(port), TICKETLAB_DB: join(dir, 't.db'), TICKETLAB_NO_OPEN: '1', ...env }, silent: true })
    child.on('message', m => { if (m === 'ready') ok() })
    child.stderr?.on('data', d => console.error(String(d)))
    child.on('exit', c => { if (c) no(new Error(`server exited ${c}`)) })
  })
  const down = () => new Promise<void>(ok => { if (child.exitCode !== null) return ok(); child.on('exit', () => ok()); child.send('stop') })
  await up()
  return { url: `http://127.0.0.1:${port}`, stop: async () => { await down(); rmSync(dir, { recursive: true, force: true }) }, restart: async () => { await down(); await up() } }
}

export const test = base.extend<{ app: App }>({
  baseURL: async ({ app }, use) => { await use(app.url) },
  app: async ({ }, use) => { const a = await launch(); await use(a); await a.stop() }, // eslint-disable-line no-empty-pattern
})
export { expect }
