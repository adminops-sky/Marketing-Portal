import {chromium} from 'playwright'
import axe from 'axe-core'
import {mkdirSync,writeFileSync} from 'node:fs'
import assert from 'node:assert/strict'

const output=process.argv[2]
const mode=process.argv[3]??'matrix'
const baseURL='http://localhost:3216'
const wid='3dd34279-7451-4bf9-80fb-04d53061d9f6'
const root='/w/'+wid
const routes=['/platform','/platform/users?workspace='+wid,'/platform/logs','/notifications','/settings/account/password','/settings/demo',
  ...['','/settings/team','/settings/roles','/operations/time','/portfolio','/listening/google','/settings/integrations',
  '/team','/operations','/operations/projects','/operations/campaigns','/operations/tasks','/operations/accounts',
  '/assets','/settings/team/departments','/profile','/listening','/listening/signals','/listening/sources',
  '/listening/competitors','/listening/watch','/listening/reports'].map(s=>root+s)]
mkdirSync(output,{recursive:true})
const browser=await chromium.launch({channel:'chromium'})
const page=await browser.newPage({baseURL,reducedMotion:'reduce'})
await page.routeWebSocket('**/realtime/v1/websocket*',()=>{})
await page.route('**/*',route=>['localhost','127.0.0.1'].includes(new URL(route.request().url()).hostname)?route.continue():route.abort())
page.setDefaultTimeout(12000)
const results=[]
let errors=[]
page.on('pageerror',e=>errors.push(e.message.slice(0,160)))
async function session(name){
  const res=await fetch('http://127.0.0.1:54328/auth/v1/token?grant_type=password',{method:'POST',
    body:JSON.stringify({email:name+'@portal.example.test',password:process.env.DEMO_PASSWORD})})
  assert.ok(res.ok)
  const session=await res.json()
  session.expires_at=Math.floor(Date.now()/1000)+3500
  const cookie={name:'sb-127-auth-token',value:'base64-'+Buffer.from(JSON.stringify(session)).toString('base64url'),url:baseURL}
  await page.context().clearCookies()
  await page.context().addCookies([cookie])
  return cookie.name+'='+cookie.value
}
async function inspect(path){
  errors=[]
  const key=path.replace(root,'workspace').replace(wid,'demo').replace(/\W/g,'-')
  const res=await page.goto(path)
  await page.evaluate(()=>document.fonts.ready)
  const heading=await page.locator('h1').first().textContent({timeout:1500}).catch(()=>null)
  const row={key,status:res.status(),heading,url:new URL(page.url()).pathname,errors,checks:0,overflow:[],violations:[]}
  console.log(key,row.status,heading,row.url)
  assert.equal(row.status,200)
  assert.equal(row.url,path.split('?')[0])
  assert.ok(heading && !/couldn’t load|Page unavailable/.test(heading))
  if(mode==='rtl')await page.evaluate(()=>{document.documentElement.dir='rtl'})
  if(mode==='probe')console.log((await page.locator('body').innerText()).slice(0,450))
  for(const theme of ['light','dark']){
    await page.emulateMedia({colorScheme:theme})
    await page.evaluate(t=>{localStorage.setItem('jupiter-theme',t);window.dispatchEvent(new StorageEvent('storage',{key:'jupiter-theme',newValue:t}))},theme)
    for(const width of [320,390,768,1024,1440]){
      await page.setViewportSize({width,height:width<768?780:900})
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
      const delta=await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)
      row.checks++
      if(delta>0)row.overflow.push([width,theme,delta])
      if(width===390 || width===1440)await page.screenshot({path:output+'/'+key+'-'+theme+'-'+width+'.png'})
      if((width===390 || width===1440) && (mode==='matrix' || mode==='rtl')){
        const v=await page.evaluate(async()=> (await window.axe.run({runOnly:['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']})).violations.map(x=>[x.id,x.impact,x.nodes.length,x.nodes[0].target,x.nodes[0].failureSummary]))
        if(v.length)row.violations.push([width,theme,v])
      }
    }
  }
  results.push(row)
  writeFileSync(output+'/results.json',JSON.stringify(results,null,2))
}
try {
  const cookie=await session('platform')
  if(mode==='connections'){
    const checkPage=async(name)=>{
      assert.doesNotMatch(await page.locator('main').innerText(),/Permission groups require|Could not load your company accounts|Permission groups could not load|Account status unavailable/i)
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth),0)
      await page.screenshot({path:output+'/'+name+'.png'})
      console.log('PASS',name)
    }
    await page.setViewportSize({width:390,height:780})
    await page.goto('/platform/invitations/new?workspace='+wid)
    await page.getByRole('checkbox',{name:/Campaign editors/}).waitFor()
    await checkPage('invitation-groups')
    for(const account of ['platform','team1.1']){
      await session(account)
      await page.goto(root+'/settings/roles')
      await page.locator('#workspace-main #permission-groups').getByText('Creative reviewers',{exact:true}).waitFor()
      await checkPage(account+'-groups')
      await page.goto(root+'/portfolio')
      await page.getByRole('navigation',{name:'Company platforms'}).waitFor()
      await checkPage(account+'-portfolio')
      await page.goto(root+'/settings/integrations')
      const settings=page.getByRole('region',{name:'Social accounts'})
      await settings.waitFor()
      assert.equal(await settings.getByText('Not connected',{exact:true}).count(),3)
      for (const [name,text] of [['meta','Scheduled sync is off'],['tiktok','TikTok API credentials']]) {
        await page.goto(root+'/settings/integrations?setup='+name)
        const drawer=page.getByRole('dialog')
        await drawer.waitFor()
        assert.equal(await drawer.getByText(text,{exact:true}).count(),account==='platform'?1:0)
      }
      await page.goto(root+'/settings/integrations')
      await checkPage(account+'-integrations')
    }
    assert.deepEqual(errors,[])
    await page.goto(root)
    assert.equal(await page.locator('details[data-dashboard-section]').count(),0)
    for (const name of ['Client task progress','Project task progress']) {
      await page.getByRole('group',{name}).locator('.recharts-surface').first().waitFor()
    }
    await checkPage('owner-progress')
    await page.goto(root+'?range-member-progress=last30')
    const due=page.getByRole('region',{name:'Due next',exact:true})
    const activity=page.locator('#dashboard-member-progress')
    const plot=activity.locator('.recharts-surface').first()
    await plot.waitFor()
    for(const width of [1440,768,390]){
      await page.setViewportSize({width,height:width===390?780:900})
      await page.waitForFunction(()=>{
        const section=document.querySelector('#dashboard-member-progress')
        const rect=section.querySelector('.recharts-surface')?.getBoundingClientRect()
        return rect && rect.width>section.clientWidth*.85 && rect.bottom<=innerHeight
      })
      const graph=await plot.boundingBox()
      assert.ok(graph.y+graph.height<=(await due.boundingBox()).y)
      await checkPage('owner-graph-'+width)
    }
    const rows=due.getByRole('listitem')
    await rows.first().waitFor()
    assert.equal(await rows.count(),5)
    assert.ok((await plot.boundingBox()).y < (await rows.first().boundingBox()).y)
    const dates=await due.locator('time').evaluateAll(items=>items.map(item=>item.dateTime))
    assert.deepEqual(dates,[...dates].sort())
    const task=rows.first().getByRole('link')
    const title=await task.locator('strong').innerText()
    await task.click()
    await page.getByRole('heading',{level:1,name:title,exact:true}).waitFor()
    await checkPage('owner-due-task')
    await page.goto(root+'/portfolio')
    await page.getByText(/days observed/).first().waitFor()
    const social=page.locator('[aria-labelledby="social-account"]')
    await social.getByText('Demo data',{exact:true}).waitFor()
    const followers=social.getByRole('region',{name:'Followers by observation day'})
    await followers.locator('.recharts-surface').waitFor()
    const labels=followers.locator('text.recharts-cartesian-axis-tick-value[orientation="left"]')
    await labels.nth(1).waitFor()
    const ticks=await labels.allTextContents()
    assert.ok(ticks.length>1)
    assert.equal(new Set(ticks).size,ticks.length)
    const socialPlot=await followers.locator('[data-slot=chart]').boundingBox()
    assert.ok(socialPlot.width>=(await social.boundingBox()).width*.9)
    assert.ok(socialPlot.y<(await social.locator('dl:visible dt').first().boundingBox()).y)
    await checkPage('owner-social-history')
    await page.goto(root+'/operations?range-mission-review=last30')
    const operations=page.locator('#dashboard-mission-review')
    await operations.locator('.recharts-bar-rectangle').first().waitFor()
    await operations.locator('summary').filter({hasText:'Daily task counts'}).press('Enter')
    const counts=operations.getByRole('region',{name:'Daily task counts'})
    await counts.locator('tbody tr').first().waitFor()
    // Only days with tasks are listed, and the heading says how many of the 30 they are.
    const busyDays=await counts.locator('tbody tr').count()
    await operations.getByText(busyDays+' of 30 days had tasks',{exact:true}).waitFor()
    assert.ok(busyDays>0 && busyDays<30)
    await operations.locator('summary').filter({hasText:'Daily task counts'}).press('Enter')
    const upcoming=operations.getByRole('region',{name:'Due next'})
    assert.equal(await upcoming.getByRole('listitem').count(),5)
    const next=upcoming.getByRole('listitem').first().getByRole('link')
    assert.ok((await operations.locator('.recharts-surface').first().boundingBox()).y < (await next.boundingBox()).y)
    const upcomingTitle=await next.locator('strong').innerText()
    await next.click()
    await page.getByRole('heading',{level:1,name:upcomingTitle,exact:true}).waitFor()
    await checkPage('owner-operations-task')
    for(const source of ['ads','ga4','search_console']){
      await page.goto(root+'/listening/google?source='+source)
      await page.getByRole('region',{name:'Headline metrics'}).waitFor()
      await page.getByRole('region',{name:'Source and freshness'}).getByText(/Demo /).first().waitFor()
      await page.locator('.recharts-surface').first().waitFor()
      await checkPage('owner-'+source)
    }
    assert.deepEqual(errors,[])
  }else if(mode==='compat'){
    await session('team1.1')
    for(const suffix of ['/settings/integrations','/operations/time']){
      await page.goto(root+suffix)
      const main=page.locator('#workspace-main')
      await main.getByRole('heading',{name:suffix.endsWith('time')?'Time tracker':'Google reporting',exact:true}).first().waitFor()
      const body=await main.innerText()
      console.log(suffix,body.split('\n').filter(t=>/Google settings|Google reports (enabled|disabled)|Time permissions|Add manual entry|could not load|database update/.test(t)))
      await page.screenshot({path:output+suffix.replaceAll('/','-')+'.png'})
      results.push(body)
    }
    assert.doesNotMatch(results.join(' '),/Google settings could not be loaded|Time permissions could not load/)
    assert.match(results[0],/Google reports (enabled|disabled)/)
    assert.match(results[1],/Add manual entry/)
  }else if(mode==='dashboard'){
    // All twelve positions in demo.people include two comparable admins, a
    // viewer, and an individually restricted member. Use the same browser.
    await page.setViewportSize({width:768,height:900})
    const other='/w/741d64bb-e117-4fab-85ee-89e6090924c4'
    let adminSections
    for(let position=1;position<=12;position++){
      await session('team1.'+position)
      await page.goto(root)
      const slots=page.locator('[data-dashboard-section]')
      await slots.first().waitFor()
      const ids=await slots.evaluateAll(nodes=>nodes.map(node=>node.dataset.dashboardSection))
      assert.equal(ids.length,new Set(ids).size)
      if(ids.includes('member-progress')) assert.equal(ids[0],'member-progress')
      if(ids.includes('task-review')) assert.deepEqual(ids.slice(0,2),['work-queue','task-review'])
      if(ids.includes('assigned-projects') && ids.includes('client-accounts')) {
        assert.equal(ids.indexOf('assigned-projects'),ids.indexOf('client-accounts')+1)
      }
      assert.equal(await page.locator('details[data-dashboard-section]').count(),0)
      assert.equal(await slots.locator(':scope > [data-slot=card-header]:visible').count(),ids.length)
      if(position===2)adminSections=ids
      if(position===3)assert.deepEqual(ids,adminSections)
      if(position>7)assert.equal(ids.includes('team-performance'),false)
      assert.doesNotMatch(await page.locator('main').innerText(),/could not load|couldn’t load/i)
      console.log('Visible sections',position,ids.join(','))
    }
    await session('platform')
    for(const [url,name,excluded] of [[root,'Strada Properties','B Auto'],[other,'B Auto','Strada Properties']]){
      await page.goto(url)
      await page.locator('[data-dashboard-section]').first().waitFor()
      const work=await page.locator('#workspace-main').innerText()
      assert.ok(!work.includes(excluded))
      console.log('Platform workspace',name,new URL(page.url()).pathname)
      assert.equal(new URL(page.url()).pathname,url)
    }
    await session('team1.2')
    await page.goto(other)
    assert.equal(await page.locator('[data-dashboard-section]').count(),0)
    assert.doesNotMatch(await page.locator('main').innerText(),/B Auto|Fleet leasing/)
    await page.context().clearCookies()
    await page.goto('/login')
    await page.getByLabel('Email').fill('team1.1@portal.example.test')
    await page.getByLabel('Password',{exact:true}).fill(process.env.DEMO_PASSWORD)
    await page.getByRole('button',{name:'Sign in',exact:true}).click()
    await page.waitForURL(root)
    for(const [actor,path,count] of [['team1.1',root,7],['team1.8',root,4],['team1.9',root,3],['team1.9',root+'/operations',1]]){
      await session(actor)
      await page.goto(path)
      const sections=page.locator('[data-dashboard-section]')
      await sections.first().waitFor()
      const ids=await sections.evaluateAll(nodes=>nodes.map(n=>n.dataset.dashboardSection))
      assert.equal(ids.length,count)
      // Sections that only show how things stand now have no dates. A page with one dated section has only the menu of the page.
      const dated=ids.filter(id=>!['personal-totals','work-queue'].includes(id))
      const whole=page.getByRole('button',{name:/^Dates: /})
      const own=path!==root
      const parts=own || dated.length>1 ? dated.map(id=>['range-'+id,page.locator('#dashboard-'+id).getByRole('button',{name:/ dates(:|$)/})]) : [['range',whole]]
      assert.equal(await whole.count(),own ? 0 : 1)
      assert.equal(await sections.getByRole('button',{name:/ dates(:|$)/}).count(),own || dated.length>1 ? dated.length : 0)
      const choose=async(menu,name)=>{
        await menu.click()
        await page.getByRole('menuitemradio',{name,exact:true}).click()
      }
      const settled=async()=>{
        await page.waitForFunction(()=>!document.querySelector('[data-dashboard-loading],.pending-line[data-pending],[data-dashboard-section]>[aria-busy=true]'))
        assert.doesNotMatch(await page.locator('#workspace-main').innerText(),/could not (be )?load|couldn’t load|unavailable in your workspace/i)
      }
      const [[key,menu],...others]=parts
      const kept=url=>others.every(([name])=>url.searchParams.get(name)==='last7')
      for(const [index,[name,button]] of parts.entries()){
        const start=performance.now()
        await choose(button,'Last 7 days')
        await page.waitForURL(url=>parts.slice(0,index+1).every(([done])=>url.searchParams.get(done)==='last7'))
        await settled()
        console.log(actor,name,Math.round(performance.now()-start))
      }
      await page.reload()
      await settled()
      assert.equal(await sections.getByRole('button',{name:/^Reset /}).count(),own || dated.length<2 ? 0 : dated.length)
      await page.setViewportSize({width:320,height:760})
      if(actor==='team1.1'){
        for(const [label,value] of [['Today','today'],['Yesterday','yesterday'],['This week','week'],
          ['This month','month'],['Last 30 days','last30'],['Previous month','previousMonth']]){
          await choose(menu,label)
          await page.waitForURL(url=>url.searchParams.get(key)===value && kept(url))
          await settled()
        }
      }
      await choose(menu,'Custom range…')
      const range=page.getByRole('form',{name:/custom range$/})
      const from=range.getByLabel('From',{exact:true}),through=range.getByLabel('Through',{exact:true}),apply=range.getByRole('button',{name:'Apply',exact:true})
      await from.fill('2025-01-01')
      await through.fill('2024-12-31')
      await range.getByText('The end date must be on or after the start date.').waitFor()
      assert.ok(await apply.isDisabled())
      await through.fill('2026-01-20')
      await range.getByText(/^Choose up to (93|366) days\.$/).waitFor()
      assert.ok(await apply.isDisabled())
      await through.fill('2025-01-15')
      await apply.click()
      await page.waitForURL(url=>url.searchParams.get(key)==='custom:2025-01-01:2025-01-15' && kept(url))
      await settled()
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),320)
      await page.screenshot({path:output+'/'+ids[0]+'-custom.png'})
      if(!own){
        await choose(whole,'This month')
        await page.waitForURL(url=>![...url.searchParams.keys()].some(name=>name.startsWith('range')))
        await settled()
        assert.equal(await sections.getByRole('button',{name:/^Reset /}).count(),0)
      }
      await page.setViewportSize({width:1440,height:900})
    }
  }else if(mode==='people'){
    const teams=[
      [wid,'Nassar'],['741d64bb-e117-4fab-85ee-89e6090924c4','Fikry'],
      ['3bc8c748-998a-47b5-879c-aefb95fdddf8','Zein'],['04d6ef76-c075-4d3c-84d3-fe3de36aaef9','Rashed'],
    ]
    for(const [index,[workspace,family]] of teams.entries()){
      const path='/w/'+workspace
      const supervisor={
        5:'Hazem '+family+' — Managing director',6:'Yara '+family+' — Department head',
        7:'Bassem '+family+' — Marketing manager',8:'Amr '+family+' — Team lead',
      }
      for(let staff=1;staff<=12;staff++){
        const actor='team'+(index+1)+'.'+staff
        await session(actor)
        const label=staff>=5 && staff<=10?supervisor[Math.min(8,staff)]:'No supervisor assigned'
        for(const route of ['/profile','/operations/time']){
          const response=await page.goto(path+route)
          const denied=staff===10 && route==='/operations/time'
          assert.equal(response.status(),denied?404:200,actor+route)
          if(denied)continue
          const main=page.locator('#workspace-main')
          await main.getByText(label,{exact:true}).first().waitFor().catch(async error=>{
            console.error(actor,route,(await main.innerText()).slice(0,350))
            throw error
          })
          if(route==='/operations/time'){
            const manual=main.getByRole('button',{name:'Add manual entry'})
            assert.equal(await manual.count(),[4,11,12].includes(staff)?0:1,actor)
          }
        }
        console.log(actor,label)
      }
    }
    await session('team1.8')
    await page.goto(root+'/profile')
    await page.getByText('Amr Nassar — Team lead',{exact:true}).first().waitFor()
    await page.goto('/w/'+teams[3][0]+'/profile')
    await page.getByText('No supervisor assigned',{exact:true}).first().waitFor()
    assert.equal(await page.getByText(/Amr Nassar/).count(),0)
    console.log('Same actor changed workspaces without retaining a supervisor')
  }else if(mode==='roles'){
    assert.equal(process.env.PGDATABASE,'baseline_realistic')
    const rolePath=root+'/settings/roles'
    const choose=async(label,option)=>{
      const field=page.getByRole('combobox',{name:label,exact:true})
      await field.click()
      await page.getByRole('option',{name:option,exact:true}).click()
    }
    await page.setViewportSize({width:390,height:780})
    await page.goto(rolePath+'?role=member')
    await page.getByRole('heading',{name:'Section access',exact:true}).waitFor()
    await choose('Time tracker access level','View')
    await choose('Campaigns visibility','Block access')
    await page.getByRole('button',{name:'Save permissions',exact:true}).click()
    await page.waitForURL(url=>url.pathname===rolePath && url.searchParams.get('notice')==='saved')
    await page.goto(rolePath+'?role=member')
    const timeLevel=page.getByRole('combobox',{name:'Time tracker access level',exact:true})
    assert.equal((await timeLevel.innerText()).trim(),'View')
    await page.getByRole('combobox',{name:'Campaigns visibility',exact:true}).getByText('Block access').waitFor()
    await page.locator('form[aria-labelledby="builtin-permissions-title"]').screenshot({path:output+'/builtin-mobile.png'})
    await session('team1.9')
    await page.goto(root+'/operations/time')
    await page.getByText('Your access allows viewing time, without personal logging.').waitFor()
    assert.equal(await page.getByRole('button',{name:'Add manual entry'}).count(),0)
    assert.equal((await page.goto(root+'/operations/campaigns')).status(),404)

    await session('platform')
    await page.goto(rolePath+'?role=member')
    await page.getByRole('button',{name:'Restore defaults',exact:true}).click()
    await page.getByRole('button',{name:'Save permissions',exact:true}).click()
    await page.waitForURL(url=>url.pathname===rolePath && url.searchParams.get('notice')==='saved')
    await session('team1.9')
    await page.goto(root+'/operations/time')
    await page.getByRole('button',{name:'Add manual entry'}).waitFor()
    assert.equal((await page.goto(root+'/operations/campaigns')).status(),200)
    console.log('Built-in section policy persisted, restricted direct access, and restored defaults')

    await session('team1.1')
    await page.goto(rolePath+'?role=member')
    await page.getByText('Only a Super Admin can change section access for a built-in role.').waitFor()
    assert.equal(await page.getByRole('button',{name:'Save permissions',exact:true}).count(),0)
    await page.setViewportSize({width:1280,height:900})
    await page.goto(rolePath+'?role=new')
    await page.getByLabel('Role name',{exact:true}).fill('Scoped reviewer fixture')
    await choose('Role capability ceiling','Editor')
    await choose('Time tracker visibility','Allow access')
    await choose('Time tracker access level','View')
    await choose('Projects visibility','Allow access')
    await page.getByRole('button',{name:'Create role',exact:true}).click()
    await page.waitForURL(url=>url.pathname===rolePath && url.searchParams.get('notice')==='saved')
    await page.getByRole('link',{name:'Edit Scoped reviewer fixture',exact:true}).click()
    await page.getByRole('heading',{name:'Edit Scoped reviewer fixture',exact:true}).waitFor()
    assert.equal((await timeLevel.innerText()).trim(),'View')
    await page.getByRole('combobox',{name:'Projects visibility',exact:true}).getByText('Allow access').waitFor()
    await page.getByRole('combobox',{name:'Integrations visibility',exact:true}).getByText('Reserved for built-in roles').waitFor()
    await page.screenshot({path:output+'/custom-desktop.png'})
    await choose('Time tracker visibility','Block access')
    await page.getByRole('button',{name:'Save role',exact:true}).click()
    await page.waitForURL(url=>url.pathname===rolePath && url.searchParams.get('notice')==='saved')
    await page.getByRole('link',{name:'Edit Scoped reviewer fixture',exact:true}).click()
    await page.getByRole('combobox',{name:'Time tracker visibility',exact:true}).getByText('Block access').waitFor()
    console.log('Owner custom role creation, edit and reload preserved Section access')
  }else if(mode==='groups'){
    // The disposable clone uses a fresh password, distinct from the preview.
    assert.equal(process.env.PGDATABASE,'baseline_realistic')
    await page.goto('/platform/users?workspace='+wid)
    await page.getByRole('link',{name:/Permission groups for Mona/}).click()
    const groups=page.getByRole('form',{name:'Member permission groups'})
    const creative=groups.getByRole('checkbox',{name:/Creative reviewers/})
    const editor=groups.getByRole('checkbox',{name:/Campaign editors/})
    const save=groups.getByRole('button',{name:'Save group assignments'})
    await creative.waitFor()
    const staffPath=page.url()
    assert.ok(staffPath.includes(root+'/settings/team'))
    assert.ok(await editor.isChecked() && !await creative.isChecked())
    const preview=async()=>{
      await groups.getByRole('button',{name:'Preview permissions'}).click()
      const effective=groups.getByRole('list',{name:'Effective permissions'})
      await effective.getByText('Role and individual settings',{exact:true}).first().waitFor()
      await effective.getByText('Permission groups',{exact:true}).first().waitFor()
      await save.waitFor()
    }
    await creative.check()
    await preview()
    await page.screenshot({path:output+'/group-preview.png'})
    assert.ok(await creative.isChecked() && await editor.isChecked(),'Preview lost an assignment')
    await save.click()
    await save.waitFor({state:'hidden'})
    await page.reload()
    await creative.waitFor()
    assert.ok(await creative.isChecked() && await editor.isChecked())
    console.log('Platform multi-group assignment retained after reload')
    await session('team1.1')
    await page.goto(staffPath)
    await creative.uncheck()
    await preview()
    assert.ok(!await creative.isChecked() && await editor.isChecked(),'Preview restored a removed group')
    await save.click()
    await save.waitFor({state:'hidden'})
    await page.reload()
    await creative.waitFor()
    assert.ok(await editor.isChecked() && !await creative.isChecked())
    console.log('Owner restored the single assignment')
    await page.goto(root+'/settings/roles')
    const catalog=page.locator('#permission-groups')
    await catalog.getByRole('button',{name:'Edit Creative reviewers'}).click()
    const dialog=page.getByRole('dialog')
    await dialog.getByText(/Saving changes affects/).waitFor()
    await page.keyboard.press('Escape')
    assert.equal(await catalog.getByRole('button',{name:/Archive/}).count(),0)
    await catalog.getByRole('button',{name:'Create group'}).click()
    await dialog.getByLabel('Group name').fill('Temporary reviewers')
    await dialog.getByLabel('Purpose').fill('Read project details')
    await dialog.getByRole('combobox',{name:'Projects',exact:true}).click()
    await page.getByRole('option',{name:'View',exact:true}).click()
    await dialog.getByRole('combobox',{name:'Time tracker',exact:true}).click()
    await page.getByRole('option',{name:'Block',exact:true}).click()
    await dialog.getByRole('button',{name:'Save group'}).click()
    const archive=catalog.getByRole('button',{name:'Archive Temporary reviewers'})
    await archive.waitFor()
    const bookmark=root+'/operations/time?scope=mine'
    for(const block of [true,false]){
      await session('team1.1')
      await page.goto(staffPath)
      const temporary=groups.getByRole('checkbox',{name:/Temporary reviewers/})
      await temporary.setChecked(block)
      await preview()
      if(block) await groups.getByText('Group block',{exact:true}).waitFor()
      await save.click()
      await save.waitFor({state:'hidden'})
      await session('team1.9')
      const response=await page.goto(bookmark)
      assert.equal(response.status(),block?404:200)
      assert.equal((await page.request.get(root+'/operations/time/export?scope=mine')).status(),block?404:200)
      if(!block) await page.getByRole('button',{name:'Add manual entry'}).waitFor()
      console.log(block?'Bookmarked Time and CSV denied':'Bookmarked Time and CSV restored')
    }
    await session('team1.1')
    await page.goto(root+'/settings/roles')
    await archive.click()
    const alert=page.getByRole('alertdialog')
    await alert.getByText(/Pending invitations/).waitFor()
    await page.keyboard.press('Escape')
    await alert.waitFor({state:'hidden'})
    await archive.click()
    await alert.getByRole('button',{name:'Archive',exact:true}).click()
    await catalog.getByRole('listitem').filter({hasText:'Temporary reviewers'}).getByText('Archived').waitFor()
    assert.equal(await archive.count(),0)
    console.log('Editor warning, create, archive cancel and confirm verified')
    await session('platform')
    await page.goto('/platform?invitationQuery=invite1.2')
    const list=page.locator('#pending-invitations')
    await list.getByRole('button',{name:'Resend invitation to invite1.2@portal.example.test'}).click()
    await list.getByText('Email delivery is unavailable. The previous link is unchanged.').waitFor()
    await list.getByRole('button',{name:'Delete invitation for invite1.2@portal.example.test'}).click()
    await alert.getByRole('button',{name:'Delete invitation',exact:true}).click()
    await list.getByText(/Invitation deleted/).waitFor()
    await page.goto('/platform?invitationQuery=invite1.2')
    await list.getByText('No invitations match these filters.').waitFor()
    console.log('Disabled mail left the existing link intact. Confirmed cancellation removed the directory entry')
  }else if(mode==='exports'){
    const csv=async(actor,scope,count)=>{
      await session(actor)
      const response=await page.request.get(root+'/operations/time/export?period=all&scope='+scope,{maxRedirects:0})
      if(count===null){
        assert.equal(response.status(),404)
        console.log(actor,scope,'denied')
        return
      }
      assert.equal(response.status(),200,actor+' '+scope)
      assert.match(response.headers()['cache-control'],/no-store/)
      const [header,...records]=(await response.text()).trimEnd().split('\r\n')
      assert.match(header,/Seconds/)
      assert.equal(records.length,count,actor+' '+scope)
      console.log(actor,scope,count)
      return records
    }
    const mine=await csv('team1.9','mine',200)
    assert.deepEqual(await csv('team1.9','visible',200),mine)
    assert.deepEqual(await csv('team1.9','review',200),mine)
    assert.deepEqual(await csv('team1.9','direct',200),mine)
    await csv('team1.10','visible',null)
    await csv('team2.9','mine',null)
    await csv('team1.12','visible',0)
    await csv('team1.1','visible',400)
    await csv('team1.6','direct',0)
    await csv('team1.7','direct',400)
  }else if(mode==='stress'){
    await session('team1.1')
    await page.goto(root+'/operations/campaigns')
    await page.getByRole('button',{name:'Add campaign',exact:true}).first().click()
    const dialog=page.getByRole('dialog')
    await dialog.getByRole('button',{name:'Next projects'}).click()
    await dialog.getByText('Project choices · Page 2').waitFor()
    await dialog.getByRole('combobox',{name:'Project',exact:true}).click()
    await page.getByRole('option').first().waitFor()
    assert.equal(await page.getByRole('option').count(),5)
    await page.getByRole('option').last().click()
    const selection=await dialog.locator('form').evaluate(f=>new FormData(f).get('project_id'))
    assert.ok(selection)
    await dialog.getByRole('searchbox').fill('Launch')
    await dialog.getByRole('button',{name:'Find',exact:true}).click()
    await dialog.getByText('Project choices · Page 1').waitFor()
    assert.equal(await dialog.locator('form').evaluate(f=>new FormData(f).get('project_id')),selection)
    console.log('105 projects with retained final selection')
    await page.goto(root+'/operations/time?taskPage=3&display=hours')
    await page.getByRole('navigation',{name:'Task choices'}).getByText('3',{exact:true}).waitFor()
    await page.getByRole('button',{name:'Add manual entry'}).click()
    await dialog.getByRole('combobox',{name:'Task',exact:true}).click()
    await page.getByRole('option').first().waitFor()
    assert.equal(await page.getByRole('option').count(),101)
    console.log('400 tasks, final 100 plus workspace time')
  }else if(mode==='controls'){
    await page.goto('/platform')
    const list=page.locator('#pending-invitations')
    await list.getByRole('heading',{name:'Pending invitations'}).waitFor()
    await list.getByRole('link',{name:'Next'}).click()
    await page.waitForURL(/invitationPage=2/)
    assert.equal(await list.locator('li').count(),9)
    await list.getByRole('combobox',{name:'Status',exact:true}).click()
    await page.getByRole('option',{name:'Expired',exact:true}).click()
    await list.getByRole('button',{name:'Filter invitations'}).click()
    await page.waitForURL(/invitationStatus=expired/)
    assert.equal(await list.locator('li').count(),8)
    assert.equal(await list.getByRole('button',{name:/Delete invitation for/}).count(),8)
    assert.equal(await list.getByRole('button',{name:/Resend invitation to/}).count(),8)
    await list.getByRole('combobox',{name:'Status',exact:true}).click()
    await page.getByRole('option',{name:'Delivery failed',exact:true}).click()
    await list.getByRole('button',{name:'Filter invitations'}).click()
    await page.waitForURL(/invitationStatus=failed/)
    await list.getByText('invite1.2@portal.example.test',{exact:true}).waitFor()
    assert.equal(await list.locator('li').count(),4)
    assert.equal(await list.getByRole('button',{name:/Resend invitation to/}).count(),4)
    const remove=list.getByRole('button',{name:'Delete invitation for invite1.2@portal.example.test'})
    await remove.focus()
    await page.keyboard.press('Enter')
    const dialog=page.getByRole('alertdialog')
    await dialog.waitFor()
    await page.keyboard.press('Escape')
    await dialog.waitFor({state:'hidden'})
    assert.ok(await remove.evaluate(x=>document.activeElement===x))
    await list.getByRole('combobox',{name:'Workspace',exact:true}).click()
    await page.getByRole('option',{name:'Demo · Strada Properties',exact:true}).click()
    await list.getByRole('searchbox').fill('invite1.2')
    await list.getByRole('button',{name:'Filter invitations'}).click()
    await page.waitForURL(url=>url.searchParams.get('invitationWorkspace')===wid)
    assert.equal(await list.locator('li').count(),1)
    await page.goto('/platform/users?workspace='+wid)
    const access=page.getByRole('link',{name:/Permission groups for Mona/})
    await access.click()
    const groups=page.getByRole('form',{name:'Member permission groups'})
    await groups.getByRole('checkbox',{name:/Creative reviewers/}).check()
    await groups.getByRole('button',{name:'Preview permissions'}).click()
    await groups.getByRole('list',{name:'Effective permissions'}).waitFor()
    await groups.getByRole('button',{name:'Save group assignments'}).waitFor()
    await page.goto(root+'/settings/roles')
    await page.getByRole('button',{name:'Create group'}).click()
    await page.getByLabel('Group name').waitFor()
    await page.keyboard.press('Escape')
    for(const n of [1,2,3,4,5,6,7,8,9,10,11,12]){
      await session('team1.'+n)
      const r=await page.goto(root+'/operations/time')
      const heading=await page.locator('h1').first().innerText()
      const manual=page.getByRole('button',{name:/Add manual entry/i})
      if(![4,10,11,12].includes(n))await manual.waitFor()
      const label=await manual.count()
      console.log(n,r.status(),heading,label)
      assert.equal(heading,n===10?'Page unavailable':'Time tracker')
      assert.equal(label,[4,10,11,12].includes(n)?0:1)
      if(n===12)await page.getByText(/Ask a manager to assign/).waitFor()
      if(n===9)await page.getByText(/Amr Nassar/).first().waitFor()
    }
  }else if(mode==='perf'){
    for(const path of ['/platform',root,root+'/operations/projects',root+'/operations/time','/api/notifications']){
      const times=[]
      for(let n=0;n<23;n++){
        const start=performance.now()
        const resp=await fetch(baseURL+path,{headers:{cookie},redirect:'manual'})
        const body=await resp.text()
        assert.equal(resp.status,200,path+' '+resp.status)
        assert.ok(!body.includes('NEXT_HTTP_ERROR_FALLBACK'))
        if(n>=3)times.push(performance.now()-start)
      }
      times.sort((a,b)=>a-b)
      console.log(path,times[9].toFixed(1),times[18].toFixed(1))
      results.push({path,times})
      writeFileSync(output+'/timings.json',JSON.stringify(results))
    }
  }else{
    await page.addInitScript(axe.source)
    for(const path of mode==='probe'?['/platform',root]:routes)await inspect(path)
    assert.deepEqual(results.filter(x=>x.errors.length || x.overflow.length || x.violations.length).map(x=>x.key),[])
  }
}finally{await browser.close()}
