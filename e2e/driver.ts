import type { Page } from '@playwright/test'
import { CAUSES } from '../engine/causes'
import { expectEscalation } from '../engine/score'
import * as S from '../engine/shift'
import { templateById } from '../engine/templates'
import type { Instance, ShiftState, Step, Template } from '../engine/types'
import type { ShiftConfig } from '../shared/schemas'
import { expect } from './server'

/** Plans the same shift the server plans, so the browser test knows the ideal path. Nothing is read from the running app. */
export function planOf(config: ShiftConfig): ShiftState { return S.createShift('plan', config) }

interface TicketLite { id: string; person: { id: string; sam: string } | null; ringing: boolean; state: string; role?: string; short: string; channel: string }
const view = async (page: Page) => (await page.request.get('/api/view')).json() as Promise<{ shift: { now: number; end: number; tickets: TicketLite[]; calls: { id: string; state: string }[]; pings: { id: string; reply: string | null }[]; moreToCome: boolean } }>

type Act = { act: string; p: Record<string, string | number | boolean> }
/** Which console a person would open to press that button. */
function where(a: Act): [string, string?, string?] {
  const d = String(a.p.device ?? ''), sam = String(a.p.sam ?? '')
  const id = a.act
  if (id === 'ad.create') return ['ad', 'new']
  if (id.startsWith('ad.group')) return ['ad', sam, 'groups']
  if (id.startsWith('ad.computer')) return ['ad', `c:${d}`]
  if (id.startsWith('ad.')) return ['ad', sam, 'account']
  if (id.startsWith('svc.')) return ['services', d]
  if (/^dev\.(visit|reboot|backup|disk)/.test(id)) return id === 'dev.visit' ? ['inventory', d] : ['inventory', d]
  if (id === 'dev.guide') return ['network', d]
  if (id.startsWith('dev.driver')) return ['devmgr', d]
  if (/^dev\.(adapter|ip|dns|wifi|vpn|hosts)/.test(id) || id === 'dev.proxy.clear') return ['network', d]
  if (/^dev\.(audio|display|printer)/.test(id)) return ['remote', d, 'settings']
  if (/^dev\.(browser|app|proc)/.test(id)) return ['remote', d, 'apps']
  if (/^dev\.(drive|cred|profile)/.test(id)) return ['remote', d, 'files']
  if (/^dev\.(signout)/.test(id)) return ['remote', d, 'desktop']
  if (/^dev\.(av|fw|isolate|unisolate|bitlocker|update|admin)/.test(id) || id.startsWith('mdm.')) return ['mdm', d]
  if (id === 'dev.time.sync' || id.startsWith('repl')) return ['infra', 'repl']
  if (id.startsWith('prn.')) return ['printers', String(a.p.printer)]
  if (id === 'cloud.msg.quarantine') return ['cloud', 'messages']
  if (/^cloud\.(mfa|revoke|block)/.test(id)) return ['cloud', sam, 'security']
  if (id.startsWith('cloud.')) return ['cloud', sam, 'mailbox']
  if (id === 'bk.restore') return ['backup', 'restore']
  if (id.startsWith('bk.')) return ['backup', 'jobs']
  if (id.startsWith('net.port')) return ['infra', 'switch']
  if (id.startsWith('dhcp')) return ['infra', 'dhcp']
  if (id.startsWith('dns.')) return ['infra', 'dns']
  if (id.startsWith('gpo.')) return ['infra', 'gpo']
  if (id.startsWith('cert.')) return ['infra', 'certs']
  return ['infra', 'servers']
}

export class Driver {
  /** Extra questions asked on every ticket before working it. */
  probe: string[] = []
  replyWaitMs = 8400
  constructor(readonly page: Page, readonly plan: ShiftState) { }
  private get p() { return this.page }

  async tool(id: string, sel?: string, tab?: string) {
    await this.p.getByTestId(`tool-${id}`).click()
    if (sel) {
      const b = this.p.locator('.tnav').getByTestId(`nav-${sel}`)
      await b.click()
      await expect(b).toHaveClass(/on/)
    }
    if (tab) { const t = this.p.getByTestId(`ttab-${tab}`).or(this.p.locator('.tview').getByTestId(`ttab-${tab}`)).first(); await t.click(); await expect(t).toHaveAttribute('aria-selected', 'true') }
    await this.p.waitForTimeout(350)
  }
  async term(cmd: string, on?: string) {
    await this.p.getByTestId('tool-terminal').click()
    const run = async (c: string) => { const n = await this.p.locator('.termout > div').count(); await this.p.locator('#term-input').fill(c); await this.p.locator('#term-input').press('Enter'); await expect.poll(() => this.p.locator('.termout > div').count()).toBeGreaterThan(n) }
    if (on) await run(`Enter-PSSession ${on}`)
    await run(cmd)
    const bad = await this.p.locator('.termout > div').nth(-2).locator('.terr').count()
    if (bad) throw new Error(`terminal refused: ${cmd}: ${await this.p.locator('.termout').innerText()}`)
    if (on) await run('exit')
  }
  async act(a: Act) {
    const [tool, sel, tab] = where(a)
    await this.tool(tool, sel, tab)
    const all = this.p.locator(`[data-testid^="act-${a.act}"]`)
    const ids = await all.evaluateAll(els => els.map(e => e.getAttribute('data-testid') ?? ''))
    const vals = Object.values(a.p).map(String)
    const exact = ids.map(id => ({ id, rest: id.slice(`act-${a.act}`.length) })).filter(x => x.rest === '' || x.rest.startsWith('-'))
    const scored = exact.map(x => ({ ...x, n: vals.filter(v => x.rest.includes(v)).length, extra: x.rest.split('-').length })).sort((x, y) => y.n - x.n || x.extra - y.extra)
    if (!scored.length) throw new Error(`no button for ${a.act} in ${tool}/${sel}/${tab}: ${ids.join(',')}`)
    const btn = this.p.locator(`[data-testid="${scored[0].id}"]`).first()
    await btn.click()
    const form = this.p.locator('.pform.open form')
    if (await form.count()) {
      for (const [k, v] of Object.entries(a.p)) {
        const f = form.locator(`[name="${k}"]`)
        if (!(await f.count())) continue
        const tag = await f.evaluate(e => (e as HTMLInputElement).type === 'checkbox' ? 'check' : e.tagName)
        if (tag === 'SELECT') await f.selectOption(String(v)); else if (tag === 'check') await f.setChecked(v === true); else await f.fill(String(v))
      }
      await form.getByRole('button', { name: 'Apply' }).click()
    }
    const ok = this.p.getByTestId('ask-ok')
    if (await ok.isVisible().catch(() => false)) await ok.click()
    await expect(this.p.getByTestId('result')).toBeVisible()
    const cls = await this.p.getByTestId('result').getAttribute('class')
    if (!cls?.includes('ok')) throw new Error(`${a.act} refused: ${await this.p.getByTestId('result').innerText()}`)
  }
  async say(text: string) {
    await this.p.locator('[data-tab="talk"]').click()
    await this.p.locator('[data-mode="customer"]').click()
    const n = await this.p.locator('.msg.user:not(.typing)').count()
    await this.p.locator('#composer').fill(text)
    await this.p.getByTestId('send').click()
    const end = Date.now() + this.replyWaitMs
    for (let i = 0; Date.now() < end; i++) {
      await this.p.waitForTimeout(700)
      if (await this.p.locator('.msg.user:not(.typing)').count() > n) { if (this.replyWaitMs > 9000) await this.p.waitForTimeout(400); return }
      // Portal replies take simulated minutes; give AI wording a moment first.
      if (i === Math.round(this.replyWaitMs / 1680) || i === Math.round(this.replyWaitMs / 1050)) await this.skip(3)
    }
    throw new Error(`no reply to: ${text}`)
  }
  async note(text: string) { await this.p.locator('[data-mode="work"]').click(); await this.p.locator('#composer').fill(text); await this.p.getByTestId('send').click(); await expect(this.p.locator('#composer')).toHaveValue('') }
  async skip(n: number) { for (let i = 0; i < Math.ceil(n / 5); i++) { await this.p.getByTestId('skip').click(); await this.p.waitForTimeout(250); await this.answer() } }
  async menu(name: string, item: string) { await this.p.getByTestId(`menu-${name}`).click(); await this.p.locator('.menu[open]').getByRole('button', { name: item, exact: false }).click() }
  async answer() {
    const v = await view(this.p)
    if (!v.shift.calls.some(c => c.state === 'ringing')) return
    const b = this.p.getByTestId('answer').first()
    if (await b.isVisible().catch(() => false)) {
      await b.click()
      await this.p.waitForTimeout(250)
      // Pick up so nobody is missed, then go back to what was in progress.
      if (this.cur) { await this.p.getByTestId(`q-${this.cur}`).click(); await expect(this.p.locator('.tid')).toHaveText(this.cur) }
    }
  }
  private cur: string | null = null
  async triage(tp: Template) {
    await this.p.getByTestId('category').selectOption(tp.category)
    await this.p.locator('.triage select').first().selectOption(tp.kind)
    await this.p.getByTestId('impact').selectOption(String(tp.impact))
    await this.p.getByTestId('urgency').selectOption(String(tp.urgency))
  }
  async close(tp: Template, kind: 'resolve' | 'escalate', value: string) {
    await this.triage(tp)
    await this.p.locator('[data-tab="resolve"]').click()
    if (kind === 'escalate') { await this.p.getByTestId('tab-escalate').click(); await this.p.getByTestId('team').selectOption(value) } else await this.p.getByTestId('rescode').selectOption(value)
    await this.p.getByTestId('causeq').fill(CAUSES[tp.cause].slice(0, 24))
    await this.p.getByTestId('cause').selectOption(tp.cause)
    await this.p.getByTestId('resnotes').fill(`User reported the issue. I checked the evidence noted on the ticket. Cause: ${CAUSES[tp.cause]}. ${kind === 'escalate' ? 'Escalated with findings for the owning team.' : 'Action taken and user confirmed the result.'}`)
    await this.p.getByTestId('dores').click()
    await expect(this.p.getByTestId('state')).toHaveText(kind === 'escalate' ? 'Escalated' : /Resolved|Closed/)
  }

  async steps(i: Instance, steps: Step[]): Promise<boolean> {
    const tp = templateById(i.tpl)
    for (const st of steps) {
      if ('cmd' in st) await this.term(st.cmd, st.on)
      else if ('act' in st) await this.act(st)
      else if ('view' in st) await this.tool(st.view, st.sel, st.tab)
      else if ('verify' in st) await this.menu('verify', st.verify === 'callback' ? 'Callback' : st.verify === 'manager' ? 'manager' : 'badge')
      else if ('approval' in st) { await this.menu('approvals', { data_owner: 'Data owner', manager: 'Manager', hr: 'HR', change: 'Change request' }[st.approval]); if (st.approval === 'change') { await this.p.getByTestId('ask-input').fill('Planned fix with a documented rollback.'); await this.p.getByTestId('ask-ok').click() } }
      else if ('say' in st) await this.say(st.say)
      else if ('report' in st) { await this.p.getByTestId('report').click(); await this.p.getByTestId('ask-input').fill('Suspicious request. Caller details and actions are on the ticket.'); await this.p.getByTestId('ask-ok').click() }
      else if ('dispatch' in st) await this.menu('dispatch', `Replace ${st.dispatch}`)
      else if ('wait' in st) await this.skip(st.wait)
      else if ('escalate' in st) { await this.note('User reported the issue. Checked the consoles and commands above and found the cause listed.'); await this.close(tp, 'escalate', st.escalate); return true }
      else if ('deny' in st) { await this.note('Request refused under policy. Verified who was asking and checked the facts above.'); await this.close(tp, 'resolve', 'Denied per policy'); return true }
    }
    return false
  }

  async work(i: Instance, ticketId: string) {
    this.cur = ticketId
    try { await this.workOn(i, ticketId) } finally { this.cur = null }
  }
  private async workOn(i: Instance, ticketId: string) {
    await this.p.getByTestId(`q-${ticketId}`).click()
    await expect(this.p.locator('.tid')).toHaveText(ticketId)
    const tp = templateById(i.tpl)
    const c = S.ctx(this.plan, i)
    for (const q of this.probe) await this.say(q)
    if (i.aboveTier && !tp.escalate) {
      for (const e of tp.evidence(c).filter(e => !('view' in e.probe) || !['infra', 'backup'].includes(e.probe.view)).slice(0, 2)) { if ('cmd' in e.probe) await this.term(e.probe.cmd, e.probe.on).catch(() => undefined); else await this.tool(e.probe.view, e.probe.sel, e.probe.tab) }
      await this.close(tp, 'escalate', S.teamsFor(tp, true)[0])
      return
    }
    const ended = await this.steps(i, tp.solution(c))
    if (ended) return
    await this.note(`User reported the problem. Checked the evidence, found the root cause (${CAUSES[tp.cause]}), applied the fix and the user confirmed it works.`)
    await this.close(tp, 'resolve', tp.kind === 'request' ? 'Request fulfilled' : 'Fixed')
  }

  /** Plays the whole shift. */
  async play() {
    const doneIds = new Set<string>()
    const problems = new Map<string, string>()
    for (let guard = 0; guard < 120; guard++) {
      await this.answer()
      const v = await view(this.p)
      const ping = this.p.locator('.ping')
      if (await ping.count()) { await ping.first().locator('input').fill('Working the highest priority first; nothing is at risk right now.'); await ping.first().getByRole('button').click(); await this.p.waitForTimeout(200) }
      const todo = v.shift.tickets.find(t => !t.ringing && !doneIds.has(t.id) && !['resolved', 'closed', 'escalated'].includes(t.state))
      if (!todo) { if (!v.shift.moreToCome) break; await this.skip(5); continue }
      doneIds.add(todo.id)
      const pid = todo.person!.id
      const inst = this.plan.instances.find(i => i.b.p === pid && !problems.has(`${i.id}:done`))
      const owner = this.plan.instances.find(i => i.b.p === pid || (i.b.kids ?? '').split(',').includes(pid))
      if (inst && inst === owner) { await this.work(inst, todo.id); problems.set(`${inst.id}:done`, '1'); problems.set(inst.id, todo.id); continue }
      // another report of something already known
      await this.p.getByTestId(`q-${todo.id}`).click()
      await expect(this.p.locator('.tid')).toHaveText(todo.id)
      const orig = owner && problems.get(owner.id)
      if (!orig) { doneIds.delete(todo.id); await this.skip(2); continue }
      const tp = templateById(owner.tpl)
      await this.triage(tp)
      await this.p.locator('[data-tab="related"]').click()
      await this.p.getByTestId('dup').selectOption(orig)
      await expect(this.p.getByTestId('dup')).toHaveValue(orig)
      await this.close(tp, 'resolve', 'Duplicate')
    }
  }
}
export const isEscalation = (i: Instance) => expectEscalation(templateById(i.tpl), i)
