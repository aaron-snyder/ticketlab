import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { z } from 'zod'
import { AiError, type AiProvider, type AiRequest, type Login } from './provider'

/** Removed from the environment of every Codex process so no API billing path can be picked up. */
export const STRIPPED = ['OPENAI_API_KEY', 'CODEX_API_KEY', 'CODEX_ACCESS_TOKEN', 'OPENAI_BASE_URL'] as const

export function cleanEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {}
  for (const [k, v] of Object.entries(env)) if (!(STRIPPED as readonly string[]).includes(k.toUpperCase())) out[k] = v
  return out
}

/** Only the exact ChatGPT line counts. Anything else, including API-key login, keeps AI off. */
export function parseLogin(output: string): Login {
  const lines = output.split(/\r?\n/).map(l => l.trim()).filter(Boolean)
  if (lines.some(l => /api key/i.test(l))) return { state: 'apikey', text: 'Codex is signed in with an API key. TicketLab only uses a ChatGPT login.' }
  if (lines.includes('Logged in using ChatGPT')) return { state: 'chatgpt', text: 'Logged in using ChatGPT' }
  if (lines.some(l => /not logged in/i.test(l))) return { state: 'signed-out', text: 'Codex is not signed in.' }
  return { state: 'unknown', text: 'Codex did not report a ChatGPT login.' }
}

export function classify(text: string): AiError {
  const msg = text.replace(/\s+/g, ' ').trim().slice(0, 240) || 'Codex failed without a message.'
  if (/usage[ _-]?limit|rate[ _-]?limit|limit[ _](has been )?reached|hit your .*limit|quota|\b429\b|too many requests|out of credits|credits?[ _](depleted|required)|purchase (more )?credits/i.test(text)) return new AiError('limit', msg)
  if (/\b401\b|unauthori[sz]ed|not logged in|(log|sign) ?in (again|required)|please (log|sign) in|login required|refresh token|token (is )?(expired|invalid|revoked)|session (has )?expired/i.test(text)) return new AiError('auth', msg)
  if (/model\b.*\b(not supported|not found|does not exist|unavailable)/i.test(text)) return new AiError('model', msg)
  return new AiError('failed', msg)
}

export interface CodexCommand { file: string; args: string[] }
/** Finds the installed CLI and returns something that can run without a shell. */
export function findCodex(env = process.env, platform = process.platform): CodexCommand | null {
  const path = env.PATH ?? env.Path ?? ''
  for (const dir of path.split(delimiter)) {
    if (!dir) continue
    if (platform === 'win32') {
      // npm's codex.cmd needs a shell, so run the script it points at with node instead.
      const js = join(dir, 'node_modules', '@openai', 'codex', 'bin', 'codex.js')
      if (existsSync(join(dir, 'codex.cmd')) && existsSync(js)) return { file: process.execPath, args: [js] }
      if (existsSync(join(dir, 'codex.exe'))) return { file: join(dir, 'codex.exe'), args: [] }
    } else if (existsSync(join(dir, 'codex'))) return { file: join(dir, 'codex'), args: [] }
  }
  return null
}

// Codex ships an agent; TicketLab only wants text. These switches remove its tools and roughly halve the prompt.
const OFF = ['shell_tool', 'unified_exec', 'apps', 'multi_agent', 'plugins', 'image_generation', 'browser_use', 'computer_use', 'in_app_browser', 'hooks', 'goals', 'view_image', 'fast_mode', 'ultrafast_mode']
const HARDEN = [...OFF.flatMap(f => ['--disable', f]), '-c', 'web_search="disabled"', '-c', 'project_doc_max_bytes=0']

export function execArgs(schemaFile: string, outFile: string, model: string, harden = true): string[] {
  return ['exec', '--ephemeral', '--skip-git-repo-check', '--ignore-user-config', '-s', 'read-only', '--json', '--color', 'never', '-c', 'model_reasoning_effort="low"', ...(harden ? HARDEN : []), ...(model ? ['-m', model] : []), '--output-schema', schemaFile, '-o', outFile, '-']
}

function kill(child: ChildProcess) {
  if (child.exitCode !== null || child.pid === undefined) return
  if (process.platform === 'win32') spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }).on('error', () => child.kill())
  else child.kill('SIGKILL')
}

export interface CodexOptions { command?: CodexCommand | null; env?: NodeJS.ProcessEnv; loginTimeoutMs?: number }

export class CodexProvider implements AiProvider {
  readonly id = 'chatgpt' as const
  private harden = true
  constructor(private readonly opts: CodexOptions = {}) {}

  private command(): CodexCommand | null { return this.opts.command !== undefined ? this.opts.command : findCodex() }
  private env() { return cleanEnv(this.opts.env ?? process.env) }

  private run(args: string[], o: { cwd: string; stdin?: string; timeoutMs: number; signal?: AbortSignal }): Promise<{ code: number | null; stdout: string; stderr: string }> {
    const cmd = this.command()
    if (!cmd) return Promise.reject(new AiError('failed', 'The Codex CLI was not found. Install it, then run: codex login'))
    return new Promise((resolve, reject) => {
      if (o.signal?.aborted) return reject(new AiError('cancelled', 'Cancelled.'))
      const child = spawn(cmd.file, [...cmd.args, ...args], { cwd: o.cwd, env: this.env(), shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
      let stdout = '', stderr = '', done = false
      const finish = (f: () => void) => { if (done) return; done = true; clearTimeout(timer); o.signal?.removeEventListener('abort', onAbort); f() }
      const timer = setTimeout(() => { kill(child); finish(() => reject(new AiError('timeout', `No answer within ${Math.round(o.timeoutMs / 1000)} seconds.`))) }, o.timeoutMs)
      const onAbort = () => { kill(child); finish(() => reject(new AiError('cancelled', 'Cancelled.'))) }
      o.signal?.addEventListener('abort', onAbort)
      const cap = 2_000_000
      child.stdout.on('data', d => { if (stdout.length < cap) stdout += d })
      child.stderr.on('data', d => { if (stderr.length < cap) stderr += d })
      child.on('error', e => finish(() => reject(new AiError('failed', `Codex could not start: ${e.message}`))))
      child.on('close', code => finish(() => resolve({ code, stdout, stderr })))
      child.stdin.on('error', () => undefined)
      child.stdin.end(o.stdin ?? '')
    })
  }

  async login(): Promise<Login> {
    if (!this.command()) return { state: 'missing', text: 'The Codex CLI was not found on this PC.' }
    try {
      const r = await this.run(['login', 'status'], { cwd: tmpdir(), timeoutMs: this.opts.loginTimeoutMs ?? 15000 })
      const l = parseLogin(`${r.stdout}\n${r.stderr}`)
      return r.code === 0 || l.state !== 'chatgpt' ? l : { state: 'unknown', text: 'Codex could not confirm the login.' }
    } catch (e) {
      return { state: 'unknown', text: e instanceof Error ? e.message : 'Login check failed.' }
    }
  }

  async models() {
    try {
      const r = await this.run(['debug', 'models', '--bundled'], { cwd: tmpdir(), timeoutMs: 20000 })
      const list = z.object({ models: z.array(z.object({ slug: z.string(), display_name: z.string().optional(), description: z.string().optional(), visibility: z.string().optional() })) }).parse(JSON.parse(r.stdout))
      return list.models.filter(m => m.visibility !== 'hide').map(m => ({ id: m.slug, label: m.display_name ?? m.slug, light: /affordable|easier|simpler|lightweight|mini/i.test(m.description ?? '') }))
    } catch { return [] }
  }

  async generate(req: AiRequest<unknown>, o: { model: string; signal: AbortSignal; timeoutMs: number; note?: string }): Promise<string> {
    const base = await mkdtemp(join(tmpdir(), 'ticketlab-'))
    try {
      const work = join(base, 'work'), schemaFile = join(base, 'schema.json'), outFile = join(base, 'out.json')
      await mkdir(work)
      await writeFile(schemaFile, JSON.stringify(strictSchema(req.schema)))
      const stdin = o.note ? `${req.prompt}\n\nYour previous answer was rejected: ${o.note} Answer again and follow every rule.` : req.prompt
      let r = await this.run(execArgs(schemaFile, outFile, o.model, this.harden), { cwd: work, stdin, timeoutMs: o.timeoutMs, signal: o.signal })
      if (r.code !== 0 && this.harden && /unknown feature/i.test(r.stderr + r.stdout)) {
        // Older or newer CLI without one of the switches. Nothing was sent yet.
        this.harden = false
        r = await this.run(execArgs(schemaFile, outFile, o.model, false), { cwd: work, stdin, timeoutMs: o.timeoutMs, signal: o.signal })
      }
      const failure = eventError(r.stdout)
      if (r.code !== 0 || failure) throw classify(failure || r.stderr || `Codex exited with code ${r.code}.`)
      try { return await readFile(outFile, 'utf8') } catch { throw new AiError('failed', 'Codex finished without an answer.') }
    } finally {
      await rm(base, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }).catch(() => undefined)
    }
  }
}

/** Reads `--json` events and returns the failure message, if the turn failed. */
export function eventError(stdout: string): string {
  let err = ''
  for (const line of stdout.split('\n')) {
    if (!line.startsWith('{')) continue
    try {
      const e = JSON.parse(line) as { type?: string; message?: string; error?: { message?: string } }
      if (e.type === 'turn.failed') err = e.error?.message ?? err ?? 'Turn failed.'
      if (e.type === 'turn.completed') return ''
      if (e.type === 'error') err = e.message ?? err
    } catch { /* partial line */ }
  }
  return err
}

/** Codex wants closed objects with every key required and no length keywords. */
export function strictSchema(schema: z.ZodType): unknown {
  const drop = new Set(['$schema', 'minLength', 'maxLength', 'minItems', 'maxItems', 'minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'pattern', 'format', 'default'])
  const walk = (x: unknown): unknown => {
    if (Array.isArray(x)) return x.map(walk)
    if (!x || typeof x !== 'object') return x
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(x)) {
      if (k === 'properties' && v && typeof v === 'object') out[k] = Object.fromEntries(Object.entries(v).map(([n, s]) => [n, walk(s)]))
      else if (!drop.has(k)) out[k] = walk(v)
    }
    if (out.type === 'object' && out.properties) { out.required = Object.keys(out.properties as object); out.additionalProperties = false }
    return out
  }
  return walk(z.toJSONSchema(schema))
}

