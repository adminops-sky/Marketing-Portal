import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { test } from 'node:test'

const origin = new URL(process.env.PORTAL_TEST_URL ?? 'http://127.0.0.1:3207')
assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(origin.hostname), 'Use a loopback test server')
const themePage = new URL(process.env.PORTAL_THEME_PATH ?? '/',origin)
assert.equal(themePage.origin,origin.origin)
const playwrightEntry = process.env.PLAYWRIGHT_MODULE
const { chromium } = await import(playwrightEntry ? pathToFileURL(resolve(playwrightEntry)).href : 'playwright')

test('the saved theme applies before any framework JavaScript can execute', async () => {
  const browser = await chromium.launch({ channel: 'chromium' })
  try {
    const page = await browser.newPage({ colorScheme: 'dark' })
    const violations = []
    await page.route('**/_next/**/*.js*', route => route.abort())
    await page.exposeFunction('recordPolicyViolation', directive => violations.push(directive))
    await page.addInitScript(() => {
      localStorage.setItem('jupiter-theme', 'light')
      document.addEventListener('securitypolicyviolation', event => {
        if (event.violatedDirective.startsWith('script')) window.recordPolicyViolation(event.violatedDirective)
      })
    })
    const response = await page.goto(themePage.href)
    assert.equal(response.status(), 200)
    assert.equal(await page.locator('html').getAttribute('data-theme'), 'light')
    const nonce = response.headers()['content-security-policy'].match(/'nonce-([^']+)'/)?.[1]
    assert.ok(nonce)
    assert.equal(await page.locator('#portal-theme').count(), 1)
    assert.equal(await page.locator('#portal-theme').evaluate(element => element.nonce), nonce)
    assert.deepEqual(violations, [])
  } finally {
    await browser.close()
  }
})

test('refreshes and clean hydration respect light, dark and system preferences', async () => {
  const browser = await chromium.launch({ channel: 'chromium' })
  try {
    const page = await browser.newPage({ colorScheme: 'dark' })
    const problems = []
    page.on('pageerror', error => problems.push(error.message))
    page.on('console', message => {
      if (['warning', 'error'].includes(message.type()) &&
        /hydrat|synchronous script|content security policy/i.test(message.text())) problems.push(message.text())
    })
    const first = await page.goto(themePage.href)
    const firstPolicy = first.headers()['content-security-policy']
    await page.evaluate(() => localStorage.setItem('jupiter-theme', 'dark'))
    const refreshed = await page.reload()
    assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark')
    assert.notEqual(refreshed.headers()['content-security-policy'], firstPolicy)
    await page.evaluate(() => window.dispatchEvent(new StorageEvent('storage', { key: 'jupiter-theme', newValue: 'light' })))
    assert.equal(await page.locator('html').getAttribute('data-theme'), 'light')
    await page.evaluate(() => {
      localStorage.removeItem('jupiter-theme')
      window.dispatchEvent(new StorageEvent('storage', { key: 'jupiter-theme', newValue: null }))
    })
    assert.equal(await page.locator('html').getAttribute('data-theme'), null)
    await page.waitForLoadState('networkidle')
    assert.deepEqual(problems, [])
  } finally {
    await browser.close()
  }
})
