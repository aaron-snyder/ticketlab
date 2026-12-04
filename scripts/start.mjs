// One command: builds when needed, serves, opens the browser.
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, readdirSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
process.chdir(root)
const newest = dir => readdirSync(dir, { withFileTypes: true }).reduce((m, e) => Math.max(m, e.isDirectory() ? newest(join(dir, e.name)) : statSync(join(dir, e.name)).mtimeMs), 0)
const built = ['dist/server.mjs', 'dist/client/index.html'].every(f => existsSync(f)) ? Math.min(statSync('dist/server.mjs').mtimeMs, statSync('dist/client/index.html').mtimeMs) : 0
const source = Math.max(...['shared', 'engine', 'server', 'client'].map(newest))
if (process.argv.includes('--build') || source > built) {
  if (!existsSync('node_modules/vite')) { console.error('Run "npm install" first.'); process.exit(1) }
  console.log('Building TicketLab...')
  for (const args of [['node_modules/vite/bin/vite.js', 'build'], ['scripts/build-server.mjs']]) {
    const r = spawnSync(process.execPath, args, { stdio: ['ignore', 'ignore', 'inherit'] })
    if (r.status !== 0) process.exit(r.status ?? 1)
  }
}
const child = spawn(process.execPath, ['dist/server.mjs', ...process.argv.slice(2).filter(a => a === '--lan')], { stdio: ['inherit', 'inherit', 'inherit', 'ipc'] })
child.on('message', m => {
  if (m !== 'ready' || process.env.TICKETLAB_NO_OPEN) return
  const url = `http://127.0.0.1:${process.env.TICKETLAB_PORT ?? 8777}`
  const [cmd, args] = process.platform === 'win32' ? ['explorer.exe', [url]] : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]]
  spawn(cmd, args, { stdio: 'ignore', detached: true }).on('error', () => undefined).unref()
})
child.on('exit', c => process.exit(c ?? 0))
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => { if (child.connected) child.send('stop') })
