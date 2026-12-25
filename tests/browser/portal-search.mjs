import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { test } from 'node:test'
import { email,password,project,workspace } from './supabase-fixture.mjs'

const origin = new URL(process.env.PORTAL_TEST_URL ?? 'http://127.0.0.1:3216')
assert.ok(['127.0.0.1','localhost','[::1]'].includes(origin.hostname),'Use a loopback test server')
const playwrightEntry = process.env.PLAYWRIGHT_MODULE
const { chromium } = await import(playwrightEntry ? pathToFileURL(resolve(playwrightEntry)).href : 'playwright')

test('workspace search opens on mobile, supports Escape and arrows, and opens the authorized project', async () => {
  const browser=await chromium.launch({channel:'chromium'})
  try {
    const page=await browser.newPage({viewport:{width:320,height:720},colorScheme:'dark'})
    await page.goto(new URL('/login',origin).href)
    await page.getByLabel('Email').fill(email)
    await page.getByLabel('Password',{exact:true}).fill(password)
    await page.getByRole('button',{name:'Sign in',exact:true}).click()
    await page.waitForURL(url=>url.pathname==='/w/'+workspace)
    const trigger=page.getByRole('button',{name:'Search',exact:true})
    const runtimeErrors=[]
    page.on('pageerror',error=>runtimeErrors.push(error.message))
    await page.evaluate(()=>window.dispatchEvent(new Event('keydown')))
    await trigger.focus()
    await page.keyboard.press('Control+k')
    const dialog=page.getByRole('dialog',{name:'Search Marketing Portal'})
    const input=dialog.getByRole('combobox',{name:'Search features or records'})
    await input.waitFor()
    assert.ok(!runtimeErrors.some(message=>message.includes('toLowerCase')),runtimeErrors.join(' | '))
    await page.keyboard.press('Escape')
    await dialog.waitFor({state:'hidden'})
    assert.equal(await trigger.evaluate(element=>element===document.activeElement),true)
    await trigger.click()
    await input.fill('Launch')
    await dialog.getByRole('option',{name:'Launch project Project'}).waitFor()
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth))
    if (process.env.PORTAL_TEST_SCREENSHOTS) {
      await mkdir(process.env.PORTAL_TEST_SCREENSHOTS,{recursive:true})
      await page.screenshot({path:resolve(process.env.PORTAL_TEST_SCREENSHOTS,'search-dark-320.png')})
      await page.setViewportSize({width:1440,height:900})
      await page.emulateMedia({colorScheme:'light'})
      await page.screenshot({path:resolve(process.env.PORTAL_TEST_SCREENSHOTS,'search-light-1440.png')})
    }
    await input.press('ArrowDown')
    await input.press('Enter')
    await page.waitForURL(url=>url.searchParams.get('project')===project)
    await page.getByRole('heading',{name:'Launch project'}).waitFor()
  } finally {
    await browser.close()
  }
})

test('search pages after a tied title, falls back only on missing RPC and rejects stale offsets',async()=>{
  const browser=await chromium.launch({channel:'chromium'})
  try {
    const page=await browser.newPage()
    await page.goto(new URL('/login',origin).href)
    await page.getByLabel('Email').fill(email)
    await page.getByLabel('Password',{exact:true}).fill(password)
    await page.getByRole('button',{name:'Sign in',exact:true}).click()
    await page.waitForURL(url=>url.pathname==='/w/'+workspace)
    const read=(q,cursor)=>page.request.get(new URL('/api/search',origin).href,{
      params:{workspace,q,limit:1,kind:'project',...(cursor?{cursor}:{})},
    })
    for(const q of ['Launch p','legacy']){
      const first=await (await read(q)).json()
      assert.equal(first.results[0].id,project)
      assert.ok(first.nextCursor)
      const second=await (await read(q,first.nextCursor)).json()
      assert.equal(second.results.length,1)
      assert.notEqual(second.results[0].id,project)
      assert.equal(second.nextCursor,undefined)
    }
    const legacy=Buffer.from(JSON.stringify([workspace,'Launch p','project',1,1])).toString('base64url')
    assert.equal((await read('Launch p',legacy)).status(),400)
    assert.equal((await read('denied')).status(),503)
  } finally {await browser.close()}
})
