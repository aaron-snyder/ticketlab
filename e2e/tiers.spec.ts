import type { ShiftConfig } from '../shared/schemas'
import { templateById } from '../engine/templates'
import { Driver, isEscalation, planOf } from './driver'
import { expect, test } from './server'

const cfg = (tier: '1' | '2' | '3', seed: string): ShiftConfig => ({ jobType: tier === '1' ? 'corporate' : tier === '2' ? 'hospital' : 'city', tier, lengthMin: 120, speed: 4, volume: 6, difficulty: 'normal', interruptions: 'some', focus: [], mode: 'practice', seed, site: 'HQ1', useAi: false, aiCap: 40 })

/** First seed whose plan has both a social engineering / refusal case and an escalation. */
function seedFor(tier: '1' | '2' | '3', must: string[]): ShiftConfig {
  for (let n = 0; n < 4000; n++) {
    const c = cfg(tier, `shift ${n}`)
    const p = planOf(c)
    const ids = p.instances.map(i => i.tpl)
    if (p.instances.length === 6 && must.some(m => ids.includes(m)) && p.instances.some(i => isEscalation(i))) return c
  }
  throw new Error('no seed')
}
const JOB: Record<string, string> = { corporate: 'Corporate help desk', hospital: 'Hospital', city: 'City government' }

for (const [tier, must] of [['1', ['t1-impersonation']], ['2', ['t1-impersonation']], ['3', ['t3-domain-admin-request']]] as const) {
  test(`Tier ${tier} shift, offline, with escalation and social engineering`, async ({ page, app, baseURL }) => {
    void baseURL
    const config = seedFor(tier, [...must])
    const plan = planOf(config)
    console.log(`tier ${tier}`, config.seed, plan.instances.map(i => i.tpl).join(' '))
    const errors: string[] = []
    page.on('pageerror', e => errors.push(e.message))
    await page.goto(app.url)
    await page.getByTestId('tut-skip').click()
    await page.getByTestId('nav-setup').click()
    await page.getByRole('radio', { name: JOB[config.jobType] }).check()
    await page.getByTestId(`tier-${tier}`).check()
    await page.getByTestId('seed').fill(config.seed)
    await page.getByTestId('start-shift').click()
    await expect(page.getByTestId('ai-chip')).toHaveText('Offline')
    await page.getByTestId('playpause').click()
    const d = new Driver(page, plan)
    await d.play()
    await page.getByTestId('end-shift').click()
    await page.getByTestId('confirm-end').click()
    await expect(page.getByTestId('debrief')).toBeVisible()
    const { debrief } = await (await page.request.get(`${app.url}/api/debrief`)).json()
    const rows = debrief.tickets.map((t: { templateId: string; technical: number; outcome: string; missed: string[] }) => `${t.templateId} ${t.technical} ${t.outcome} ${t.missed.join('; ')}`)
    console.log(rows.join('\n'))
    expect(debrief.total).toBe(6)
    expect(debrief.correct, rows.join('\n')).toBe(6)
    expect(debrief.technical).toBeGreaterThanOrEqual(80)
    expect(debrief.tickets.some((t: { templateId: string }) => must.includes(t.templateId as never))).toBe(true)
    expect(plan.instances.some(i => isEscalation(i) && (templateById(i.tpl).escalate || i.aboveTier))).toBe(true)
    expect(errors).toEqual([])
    // saved and visible in Learn, and the portfolio is labelled
    await page.getByRole('button', { name: 'Trends and review' }).click()
    await expect(page.locator('.learn')).toContainText('6 of 6 tickets')
    const html = await (await page.request.get(`${app.url}/api/portfolio`)).text()
    expect(html).toContain('SIMULATED PRACTICE')
  })
}
