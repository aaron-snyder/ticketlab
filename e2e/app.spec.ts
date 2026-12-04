import { expect, launch, test } from './server'
import { Driver, planOf } from './driver'
import { demoConfig } from '../server/demo'

test('opens on the desk with a tutorial, runs the demo, resumes mid-shift after a restart', async ({ page }) => {
  const app = await launch()
  try {
    await page.goto(app.url)
    await expect(page.getByRole('dialog', { name: /Quick start/ })).toBeVisible()
    for (let i = 0; i < 4; i++) await page.getByRole('button', { name: 'Next' }).click()
    await page.getByRole('button', { name: 'Start the clock' }).click()
    await expect(page.locator('.qitem').first()).toBeVisible({ timeout: 15000 })
    await page.locator('.qitem').first().click()
    await page.locator('[data-mode="work"]').click()
    await page.locator('#composer').fill('Remember me after the restart')
    await page.getByTestId('send').click()
    await page.locator('[data-tab="notes"]').click()
    await expect(page.locator('.note.work')).toContainText('Remember me')
    await page.keyboard.press('Escape')
    await app.restart()
    await page.reload()
    await expect(page.getByTestId('playpause')).toHaveText('Resume')
    await page.locator('[data-tab="notes"]').click()
    await expect(page.locator('.note.work')).toContainText('Remember me')
    await page.getByTestId('playpause').click()
    const before = await page.getByTestId('clock').innerText()
    await expect.poll(() => page.getByTestId('clock').innerText(), { timeout: 20000 }).not.toBe(before)
  } finally { await app.stop() }
})

test('the 10 minute demo can be completed perfectly, offline', async ({ page, app }) => {
  await page.goto(app.url)
  await page.getByTestId('tut-skip').click()
  await page.getByTestId('playpause').click()
  const d = new Driver(page, planOf(demoConfig()))
  await d.play()
  await page.getByTestId('end-shift').click()
  await page.getByTestId('confirm-end').click()
  const { debrief } = await (await page.request.get(`${app.url}/api/debrief`)).json()
  expect(debrief.correct, JSON.stringify(debrief.tickets.map((t: { templateId: string; outcomeText: string; missed: string[] }) => [t.templateId, t.outcomeText, t.missed]))).toBe(5)
  expect(debrief.children.every((c: { ok: boolean }) => c.ok)).toBe(true)
})

test('keyboard only: answer, reply, terminal, search, help', async ({ page, app }) => {
  await page.goto(app.url)
  await page.getByTestId('tut-skip').click()
  await page.locator('main').click({ position: { x: 5, y: 400 } })
  await page.keyboard.press('p')
  await expect(page.locator('.qitem').first()).toBeVisible({ timeout: 15000 })
  await page.keyboard.press('j')
  await expect(page.locator('.tid')).toBeVisible()
  await page.keyboard.press('r')
  await expect(page.locator('#composer')).toBeFocused()
  await page.keyboard.type('Hello, what does the message say?')
  await page.keyboard.press('Enter')
  await expect(page.locator('.msg.tech').first()).toContainText('what does the message say')
  await expect(page.locator('.msg.user:not(.typing)')).toHaveCount(2, { timeout: 15000 })
  await page.locator('.thead h2').click()
  await page.keyboard.press('t')
  await expect(page.locator('#term-input')).toBeFocused()
  await page.keyboard.type('hostname')
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('termout')).toContainText('ADMIN-WS')
  await page.keyboard.press('Control+k')
  await page.keyboard.type('printers')
  await page.keyboard.press('Enter')
  await expect(page.locator('.tvhead h2')).toContainText('Printers')
  await page.locator('.thead h2').click()
  await page.keyboard.press('?')
  await expect(page.getByRole('dialog', { name: 'Help' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
})

test('API-key login is refused on the AI screen', async ({ page }) => {
  // A fake codex on PATH that reports an API-key login, as the real CLI does.
  const { mkdtempSync, mkdirSync, writeFileSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join, delimiter } = await import('node:path')
  const bin = mkdtempSync(join(tmpdir(), 'fakecodex-'))
  mkdirSync(join(bin, 'node_modules', '@openai', 'codex', 'bin'), { recursive: true })
  writeFileSync(join(bin, 'codex.cmd'), '')
  writeFileSync(join(bin, 'node_modules', '@openai', 'codex', 'bin', 'codex.js'), "process.stderr.write('API key configured - sk-fake-***00000\\n')")
  const app = await launch({ PATH: `${bin}${delimiter}${process.env.PATH}`, Path: `${bin}${delimiter}${process.env.PATH}`, OPENAI_API_KEY: 'sk-fake' })
  try {
    await page.goto(app.url)
    await page.getByTestId('tut-skip').click()
    await page.getByTestId('nav-ai').click()
    await page.getByTestId('ai-enable').click()
    await expect(page.getByTestId('login')).toContainText('API key')
    await expect(page.getByTestId('aimode')).toHaveText('Offline demo')
    await expect(page.getByTestId('ai-test')).toBeDisabled()
    await expect(page.locator('.aiscreen')).toContainText('codex login')
    await expect(page.locator('input[type=password]')).toHaveCount(0)
  } finally { await app.stop() }
})

test('fits laptop widths and dark theme without sideways scrolling', async ({ page, app }) => {
  await page.goto(app.url)
  await page.getByTestId('tut-skip').click()
  for (const w of [1280, 1366, 1536, 1024]) {
    await page.setViewportSize({ width: w, height: 768 })
    for (const p of ['desk', 'kb', 'learn', 'ai', 'setup']) {
      await page.locator('.rail').getByTestId(`nav-${p}`).click()
      const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
      expect(over, `${p} at ${w}`).toBeLessThanOrEqual(0)
    }
  }
  await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'))
  expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).not.toBe('rgb(233, 237, 240)')
})
