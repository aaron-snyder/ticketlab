// Stand-in for the Codex CLI. Behaviour comes from FAKE_* variables; every run is logged.
import { appendFileSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'

const argv = process.argv.slice(2)
let stdin = ''
for await (const c of process.stdin) stdin += c
const file = process.env.FAKE_STATE
const state = file ? JSON.parse(readFileSync(file, 'utf8')) : {}
const env = Object.keys(process.env).filter(k => /^(OPENAI|CODEX)_/i.test(k))
appendFileSync(process.env.FAKE_LOG, JSON.stringify({ argv, env, cwd: process.cwd(), files: readdirSync(process.cwd()), stdin: stdin.slice(0, 4000) }) + '\n')
if (argv[0] === 'login') { process.stderr.write((state.login ?? 'Logged in using ChatGPT') + '\n'); process.exit(state.loginCode ?? 0) }
if (argv[0] === 'debug') { process.stdout.write(JSON.stringify({ models: [{ slug: 'm-big', description: 'Most capable', visibility: 'list' }, { slug: 'm-small', description: 'Fast and affordable', visibility: 'list' }, { slug: 'm-hidden', visibility: 'hide' }] })); process.exit(0) }
const out = argv[argv.indexOf('-o') + 1]
if (state.unknownFeature && argv.includes('--disable')) { process.stderr.write('Error: Unknown feature flag: x\n'); process.exit(1) }
if (state.hang) setTimeout(() => undefined, 60000)
else if (state.error) { process.stdout.write(JSON.stringify({ type: 'turn.failed', error: { message: state.error } }) + '\n'); process.exit(1) }
else { const list = state.replies ?? [{ ok: true, message: 'hi' }]; const n = state.n ?? 0; const r = list[Math.min(n, list.length - 1)]; if (file) writeFileSync(file, JSON.stringify({ ...state, n: n + 1 })); writeFileSync(out, typeof r === 'string' ? r : JSON.stringify(r)); process.stdout.write(JSON.stringify({ type: 'turn.completed' }) + '\n') }
