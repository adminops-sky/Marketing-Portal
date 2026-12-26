import assert from 'node:assert/strict'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { email, password, workspace, largeWorkspace } from './supabase-fixture.mjs'

const origin = new URL(process.env.PORTAL_TEST_URL ?? 'http://localhost:3216')
assert.ok(['127.0.0.1','localhost','[::1]'].includes(origin.hostname))
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ? pathToFileURL(process.env.PLAYWRIGHT_MODULE).href : 'playwright')

test('workspace directories retain scoped selections and paginate beyond the first page', async t=>{
  const browser=await chromium.launch({channel:'chromium'})
  t.after(()=>browser.close())
  const page=await browser.newPage({baseURL:origin.href,viewport:{width:390,height:780},colorScheme:'dark',hasTouch:true})
  await page.goto('/login')
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password',{exact:true}).fill(password)
  await page.getByRole('button',{name:'Sign in',exact:true}).click()
  await page.waitForURL('/w/'+workspace)

  const root='/w/'+largeWorkspace
  for (const [path,label,last,size] of [['listening/sources','Source','101','100'],['listening/reports','Report','051','50']]) {
    await page.goto(root+'/'+path+'?size='+size)
    const heading=n=>page.getByRole('heading',{name:label+' '+n,exact:true})
    await heading('001').waitFor()
    assert.equal(await heading(last).count(),0)
    const pager=page.getByRole('navigation',{name:label+' pages'})
    await pager.getByRole('link',{name:'Next'}).tap()
    await heading(last).waitFor()
    assert.equal(await heading('001').count(),0)
    assert.equal(new URL(page.url()).search,'?size='+size+'&page=2')
    // Another page size starts again at the first page.
    await pager.getByRole('group',{name:'Rows per page'}).getByRole('link',{name:'10',exact:true}).click()
    await page.waitForURL(url=>url.search==='?size=10')
    await heading('010').waitFor()
    assert.equal(await heading('011').count(),0)
    await page.goBack()
    await heading(last).waitFor()
    await pager.getByRole('link',{name:'Previous'}).click()
    await heading('001').waitFor()
    if (label==='Source') await page.getByRole('rowheader',{name:/Source 101/}).waitFor()
  }

  await page.goto(root+'/listening/signals?source=c7800000-0000-4000-8000-000000000101')
  await page.getByRole('combobox',{name:'Source',exact:true}).filter({hasText:'Source 101'}).waitFor()

  const path=root+'/operations/projects'
  await page.goto(path+'?size=10&page=2')
  await page.getByRole('link',{name:'Project 011',exact:true}).waitFor()
  assert.equal(await page.locator('table[data-records] > :first-child').first().evaluate(row=>getComputedStyle(row).counterReset),'record 10')
  await page.goto(path+'?page=2&project=c7400000-0000-4000-8000-000000000101')
  await page.getByRole('heading',{name:'Project 101',exact:true}).waitFor()
  assert.equal(await page.getByRole('navigation',{name:'Projects pages'}).count(),0)
  for (const query of ['size=100&page=3','page=2&page=1','page=-2']) {
    await page.goto(path+'?'+query)
    await page.getByRole('link',{name:'Project 001',exact:true}).waitFor()
  }
})
