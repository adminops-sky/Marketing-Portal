import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { test } from 'node:test'

const origin = new URL(process.env.PORTAL_TEST_URL ?? 'http://127.0.0.1:3207')
assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(origin.hostname), 'Use a loopback test server')
const playwrightEntry = process.env.PLAYWRIGHT_MODULE
const { chromium } = await import(playwrightEntry ? pathToFileURL(resolve(playwrightEntry)).href : 'playwright')

test('a signed-out invitation retains the code and offers setup and sign-in without account disclosure', async () => {
  const browser = await chromium.launch({ channel:'chromium' })
  try {
    const code = '1'.repeat(64)
    const page = await browser.newPage({ viewport:{ width:375,height:700 } })
    await page.goto(new URL('/join?invite=' + code,origin).href)
    await page.getByRole('heading',{ name:'Join a workspace' }).waitFor({ timeout:4000 })
    assert.equal(new URL(page.url()).pathname,'/join')
    assert.equal(await page.getByRole('link',{ name:'Create account' }).getAttribute('href'),'/register?invite=' + code)
    assert.equal(await page.getByRole('link',{ name:'Sign in' }).getAttribute('href'),'/login?invite=' + code)
  } finally {
    await browser.close()
  }
})

test('public setup resend shows administrator instructions and no delivery form', async () => {
  const browser = await chromium.launch({ channel:'chromium' })
  try {
    const page = await browser.newPage()
    await page.goto(new URL('/auth/staff-invitation?resend=1',origin).href)
    await page.getByRole('heading',{name:'Setup link unavailable'}).waitFor({timeout:4000})
    assert.equal(await page.locator('form').count(),0)
    assert.equal(await page.getByRole('link',{name:'Back to sign in'}).getAttribute('href'),'/login')
  } finally {
    await browser.close()
  }
})

test('default recovery email session stays private and can reset via the isolated client',async()=>{
  const browser=await chromium.launch({channel:'chromium'})
  try {
    const page=await browser.newPage()
    page.setDefaultTimeout(5000)
    const path='/auth/reset-password'
    await page.goto(new URL(path+'#type=invite&refresh_token=fixture-recovery-only',origin).href)
    assert.equal(await page.locator('form').count(),0)
    await page.goto('about:blank')
    await page.goto(new URL(path+'#type=recovery&refresh_token=fixture-recovery-only',origin).href)
    await page.locator('#reset-email').fill('portal-search@fixture.test')
    await page.locator('#new-password').fill('fixture-new-password')
    await page.locator('#confirm-password').fill('fixture-new-password')
    assert.equal(new URL(page.url()).hash,'')
    await page.getByRole('button',{name:'Set new password'}).click()
    await page.waitForURL(url=>url.search==='?notice=updated')
    assert.ok(!(await page.context().cookies()).some(c=>c.name.startsWith('sb-')))
  } finally {await browser.close()}
})
