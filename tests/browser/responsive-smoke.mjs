import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { test } from 'node:test'

const origin = new URL(process.env.PORTAL_TEST_URL ?? 'http://127.0.0.1:3207')
assert.ok(['127.0.0.1','localhost','[::1]'].includes(origin.hostname),'Use a loopback test server')
const playwrightEntry = process.env.PLAYWRIGHT_MODULE
const { chromium } = await import(playwrightEntry ? pathToFileURL(resolve(playwrightEntry)).href : 'playwright')
const output = process.env.PORTAL_TEST_SCREENSHOTS

test('public entry, sign-in and not-found pages fit the supported viewport widths and themes', async () => {
  const browser = await chromium.launch({ channel:'chromium' })
  const widths = [320,375,390,768,1024,1440]
  const pages = [
    ['/join?invite='+'1'.repeat(64),'Join a workspace','join'],
    ['/login','Sign in to your workspace','login'],
    ['/missing-portal-page','Page unavailable','not-found'],
  ]
  if (output) await mkdir(output,{recursive:true})
  try {
    for (const theme of ['light','dark']) {
      const page = await browser.newPage({ colorScheme:theme,reducedMotion:'reduce' })
      for (const [path,heading,name] of pages) {
        await page.goto(new URL(path,origin).href)
        await page.getByRole('heading',{name:heading}).waitFor()
        for (const width of widths) {
          await page.setViewportSize({width,height:width<768 ? 760 : 900})
          const size = await page.evaluate(()=>({width:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth}))
          assert.ok(size.scroll<=size.width, `${name} in ${theme} exceeds ${width}px`)
          if (name==='join') assert.ok((await page.getByRole('link',{name:'Create account'}).boundingBox())?.height>=44)
          if (output && (width===390 || width===1440)) {
            await page.screenshot({path:resolve(output,`${name}-${theme}-${width}.png`),fullPage:true})
          }
        }
        await page.keyboard.press('Tab')
        assert.ok(await page.evaluate(()=>document.activeElement instanceof HTMLElement
          && document.activeElement!==document.body && document.activeElement.getClientRects().length>0))
      }
      await page.close()
    }
  } finally {
    await browser.close()
  }
})
