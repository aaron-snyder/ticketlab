import { context } from 'esbuild'
import { spawn } from 'node:child_process'

let child
const restart = { name: 'restart', setup(b) { b.onEnd(r => { if (r.errors.length) return; child?.kill(); child = spawn(process.execPath, ['dist/server.mjs'], { stdio: 'inherit' }) }) } }
const ctx = await context({ entryPoints: ['server/index.ts'], bundle: true, platform: 'node', target: 'node20', format: 'esm', outfile: 'dist/server.mjs', external: ['better-sqlite3'], plugins: [restart] })
await ctx.watch()
spawn(process.execPath, ['node_modules/vite/bin/vite.js'], { stdio: 'inherit' })
