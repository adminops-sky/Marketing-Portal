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
    // The password comes after the email is confirmed, so that only the owner of the address can choose it.
    for (const path of ['/register','/register?invite=' + code]) {
      await page.goto(new URL(path,origin).href)
      await page.locator('#login-email').waitFor()
      assert.equal(await page.locator('input[type=password]').count(),0)
    }
    // The fixture knows this code as an open invitation.
    const open = 'f'.repeat(64)
    await page.goto(new URL('/auth/staff-invitation?invite=' + open,origin).href)
    assert.equal(await page.getByRole('link',{ name:'create an account' }).getAttribute('href'),'/register?invite=' + open)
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

test('sign-in checks fields, keeps the email after a refusal and never says which address exists',async()=>{
  const browser=await chromium.launch({channel:'chromium'})
  try {
    const page=await browser.newPage()
    page.setDefaultTimeout(5000)
    await page.goto(new URL('/login',origin).href)
    const submit=page.getByRole('button',{name:'Sign in',exact:true})
    await submit.click()
    await page.getByText('Enter your email address.').waitFor()
    await page.getByText('Enter your password.').waitFor()
    assert.equal(await page.evaluate(()=>document.activeElement.id),'login-email')
    const answers=[]
    for (const email of ['portal-search@fixture.test','nobody@fixture.test']) {
      await page.goto(new URL('/login',origin).href)
      await page.locator('#login-email').fill(email)
      await page.locator('#login-password').fill('not-the-password')
      await submit.click()
      answers.push(await page.locator('main [data-slot=alert]').innerText())
      assert.equal(await page.locator('#login-email').inputValue(),email)
      assert.equal(await page.locator('#login-password').inputValue(),'')
      await page.goto(new URL('/auth/forgot-password',origin).href)
      await page.locator('#recovery-email').fill(email)
      await page.getByRole('button',{name:'Send reset link'}).click()
      answers.push(await page.locator('main [data-slot=alert], [data-sonner-toast]').first().innerText())
    }
    assert.deepEqual(answers.slice(0,2),answers.slice(2))
  } finally {await browser.close()}
})

test('a dropped connection keeps the sign-in form, and signing out offline says so',async()=>{
  const browser=await chromium.launch({channel:'chromium'})
  try {
    const page=await browser.newPage()
    page.setDefaultTimeout(8000)
    await page.goto(new URL('/login',origin).href)
    const submit=page.getByRole('button',{name:'Sign in',exact:true})
    await page.locator('#login-email').fill('platform-portal@fixture.test')
    await page.locator('#login-password').fill('local-search-fixture-password')
    await page.context().setOffline(true)
    await submit.click()
    await page.locator('main [data-slot=alert]').getByText('Connection lost.').waitFor()
    assert.equal(await page.locator('#login-email').inputValue(),'platform-portal@fixture.test')
    await page.context().setOffline(false)
    await page.locator('#login-password').fill('local-search-fixture-password')
    await submit.click()
    await page.waitForURL(url=>url.pathname!=='/login')
    await page.goto(new URL('/platform',origin).href)
    await page.getByRole('button',{name:'Account menu'}).click()
    await page.context().setOffline(true)
    await page.getByRole('menuitem',{name:'Sign out'}).click()
    await page.locator('[data-sonner-toast]').getByText('Connection lost.').waitFor()
    await page.context().setOffline(false)
    await page.getByRole('button',{name:'Account menu'}).click()
    await page.getByRole('menuitem',{name:'Sign out'}).click()
    await page.waitForURL(url=>url.pathname==='/login')
  } finally {await browser.close()}
})

test('a refused new password leads back to signing in',async()=>{
  const browser=await chromium.launch({channel:'chromium'})
  try {
    const page=await browser.newPage()
    page.setDefaultTimeout(5000)
    await page.goto(new URL('/auth/reset-password?notice=password',origin).href)
    await page.getByText(/If it is your current password, sign in with it\./).waitFor()
    assert.equal(await page.getByRole('link',{name:'Back to sign in'}).getAttribute('href'),'/login')
    assert.equal(await page.getByRole('link',{name:'Request a new reset link'}).getAttribute('href'),'/auth/forgot-password')
  } finally {await browser.close()}
})

test('asking for a new confirmation link keeps the invitation',async()=>{
  const browser=await chromium.launch({channel:'chromium'})
  try {
    const code='2'.repeat(64), page=await browser.newPage()
    page.setDefaultTimeout(5000)
    await page.goto(new URL('/auth/confirm-email',origin).href)
    assert.equal(await page.getByRole('link',{name:'Send a new link'}).getAttribute('href'),'/register')
    await page.context().addCookies([{name:'jupiter-invite-callback',value:code,domain:origin.hostname,path:'/auth',httpOnly:true,sameSite:'Lax'}])
    await page.reload()
    assert.equal(await page.getByRole('link',{name:'Send a new link'}).getAttribute('href'),'/register?invite='+code)
    assert.equal(await page.getByRole('link',{name:'Go to sign in'}).getAttribute('href'),'/login?invite='+code)
    await page.goto(new URL('/login?notice=confirmation&invite='+code,origin).href)
    await page.getByText('Choose “Create an account” to get a new one.').waitFor()
    assert.equal(await page.getByRole('link',{name:'Create an account'}).getAttribute('href'),'/register?invite='+code)
  } finally {await browser.close()}
})
