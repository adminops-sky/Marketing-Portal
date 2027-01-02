// The Clients pages against the database of the test site, so the real functions and row rules decide what each person gets.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { demoApi, demoId, demoPage as signIn, demoWorkspace, fits } from './supabase-fixture.mjs'

const base='/w/'+demoWorkspace, list=base+'/operations/accounts', at=client=>list+'?account='+client
const unique=text=>text+' '+randomUUID().slice(0,8)
/** A day in Cairo, `days` from now. */
const day=days=>new Date(Date.now()+days*86400000).toLocaleDateString('en-CA',{timeZone:'Africa/Cairo'})

const owner=await demoApi(1)
const addClient=(change,{rpc}=owner)=>rpc('save_client',{client:null,seen:null,change:{group:'ext',...change}})
const read=(client,{rpc}=owner)=>rpc('client_page',{client})
const title=(page,name)=>page.getByRole('heading',{level:1,name,exact:true}).waitFor()
const choose=async (page,scope,field,option)=>{
  await scope.getByRole('combobox',{name:field,exact:true}).click()
  await page.getByRole('option',{name:option,exact:true}).click()
}
/** A lead with a phone number, and with a won deal when `won` is set. */
async function addLead(client,won,name=unique('Lead')) {
  const send=cmd=>owner.rpc('crm_command',{token:randomUUID(),cmd})
  const phone='+2011'+String(Math.floor(Math.random()*1e8)).padStart(8,'0')
  const {id}=await send({kind:'create',name,phone,interest:'Monthly retainer',source:'Manual',client})
  if (!won) return {id,name,phone}
  const lead=()=>owner.rpc('crm_record',{lead:id,purpose:'read'})
  await send({kind:'deal',id,name:'Retainer',value:'900',currency:'USD'})
  const [deal]=(await lead()).deals
  await send({kind:'deal',id,deal:deal.id,stage:'won'})
  return {id,name,phone,deal:deal.id,lead}
}

test('the list filters by health and opens a client',async t=>{
  const tag=unique('list'), risk='Risk '+tag, calm='Calm '+tag, page=await signIn(t,1)
  const [client]=await Promise.all([addClient({name:risk,contractEnd:day(5)}),addClient({name:calm})])
  await page.goto(list+'?q='+tag)
  const filters=page.getByRole('search',{name:'Client filters'}), table=page.getByRole('table',{name:'Clients',exact:true}), row=name=>table.getByRole('row').filter({hasText:name})
  await row(risk).getByText('At risk',{exact:true}).waitFor()
  await row(calm).getByText('Good',{exact:true}).waitFor()
  await choose(page,filters,'Health','At risk')
  await filters.getByRole('button',{name:'Apply filters'}).click()
  await page.waitForURL(url=>url.searchParams.get('health')==='risk')
  await row(calm).waitFor({state:'detached'})
  await row(risk).getByRole('link',{name:risk,exact:true}).click()
  await page.waitForURL(url=>url.searchParams.get('account')===client)
  await title(page,risk)
  await page.locator('.page-heading').getByText(/^The contract ends /).waitFor()
  await page.getByRole('link',{name:'Back to clients'}).click()
  await page.waitForURL(url=>!url.searchParams.has('account') && url.searchParams.get('health')==='risk')
})

test('the fee is in the page of the owner and nowhere in what other people receive',async t=>{
  const name=unique('Fee'), everyone=list+'?size=100', client=await addClient({name,manager:demoId('person',1,6),fee:{amount:'73519',currency:'EGP'}})
  // Person 9 is also a sales agent. Person 12 has no role in the CRM.
  for (const n of [9,12]) await owner.rpc('set_time_account_assignment',{account:client,member:demoId('person',1,n),is_assigned:true})
  const money=/73,?519|Monthly fee|"fee\\?"/
  for (const [n,addresses] of [[1,[at(client)]],[6,[everyone,at(client),at(client)+'&tab=people']],[9,[everyone,at(client),at(client)+'&tab=people',base+'/crm/leads?client='+client]],[12,[everyone,at(client)]]]) {
    const page=await signIn(t,n)
    for (const address of addresses) {
      // The whole answer of the server, with the data for the scripts of the page.
      const html=await (await page.request.get(address)).text()
      assert.ok(html.includes(name),'person '+n+' gets '+address)
      assert.equal(money.test(html),n===1,'person '+n+' at '+address)
    }
    await page.goto(at(client))
    await title(page,name)
    const details=page.getByRole('complementary',{name:'Client details'})
    await details.getByText('Account manager',{exact:true}).waitFor()
    assert.equal(await details.getByText('Monthly fee',{exact:true}).count(),n===1 ? 1 : 0)
    if (n===1) await details.getByText(/73,519/).waitFor()
    if (n===6) {
      await page.getByRole('button',{name:'Edit client'}).click()
      const form=page.getByRole('dialog',{name:'Edit client'})
      await form.getByLabel('Notes').waitFor()
      assert.equal(await form.getByLabel('Monthly fee').count(),0)
      assert.doesNotMatch(await page.content(),money)
    }
    await page.context().browser().close()
  }
})

test('the edit form sends only what changed, and a second save with an old version keeps the typed text',async t=>{
  const name=unique('Edit'), east=(await read(demoId('client',1,1))).teams.find(team=>team.name==='East').id
  const client=await addClient({name,manager:demoId('person',1,6),contractStart:day(-10),contractEnd:day(200),notes:'Old notes',teams:[{id:east,leads:true}],
    contacts:[{name:'Heba',job:'Owner',email:'heba@example.test',phone:'+201000007001'},{name:'سامي',job:'',email:'',phone:''}],fee:{amount:'1500.5',currency:'EGP'}})
  const before=await read(client), page=await signIn(t,1)
  await page.goto(at(client))
  const edit=page.getByRole('button',{name:'Edit client'}), form=page.getByRole('dialog',{name:'Edit client'}), notes=form.getByLabel('Notes')
  await edit.click()
  await notes.fill('New notes')
  const sent=page.waitForRequest(request=>request.method()==='POST' && !!request.headers()['next-action'])
  await form.getByRole('button',{name:'Save client'}).click()
  assert.deepEqual(JSON.parse((await sent).postData()),[demoWorkspace,client,before.version,{notes:'New notes'}])
  await form.waitFor({state:'hidden'})
  await page.getByText('New notes',{exact:true}).waitFor()
  const saved=await read(client)
  assert.deepEqual(saved,{...before,notes:'New notes',version:saved.version})

  await edit.click()
  await notes.fill('Typed by me')
  // The managing director saves the same client first.
  await (await demoApi(4)).rpc('save_client',{client,seen:saved.version,change:{notes:'From someone else',status:'paused'}})
  await form.getByRole('button',{name:'Save client'}).click()
  await form.getByRole('alert').getByText('Someone else changed this client. Reload to see it.',{exact:true}).waitFor()
  assert.equal(await notes.inputValue(),'Typed by me')
  const {notes:kept,status}=await read(client)
  assert.deepEqual({kept,status},{kept:'From someone else',status:'paused'})
  await form.getByRole('button',{name:'Reload',exact:true}).click()
  await page.getByRole('alertdialog').getByRole('button',{name:'Leave without saving'}).click()
  await page.getByText('From someone else',{exact:true}).waitFor()
})

test('a client that a person cannot open looks the same as one that does not exist',async t=>{
  const name=unique('Hidden'), client=await addClient({name}), page=await signIn(t,12), seen=[]
  for (const id of [client,randomUUID()]) {
    assert.ok(!(await (await page.request.get(at(id))).text()).includes(name))
    await page.goto(at(id))
    await title(page,'Page unavailable')
    seen.push(await page.locator('main').innerText())
  }
  assert.equal(seen[0],seen[1])
  assert.ok(!seen[0].includes(name))
})

test('each number on the client page opens a list with the same count',async t=>{
  const name=unique('Count'), manager=demoId('person',1,6), boss=await demoApi(6), page=await signIn(t,1)
  const client=await addClient({name,manager})
  await addLead(client)
  await addLead(client)
  await addLead(client,true)
  await owner.insert('projects',{name:unique('Project'),brand:'',description:'',client_id:client})
  const [project]=(await read(client)).projects
  const task={description:'',priority:'normal',assignee:manager,created_by:demoId('person',1,1)}
  await owner.insert('tasks',{...task,title:'Late task',client_account_id:client,due_on:day(-1)})
  await owner.insert('tasks',{...task,title:'Task of the project',project_id:project.id,due_on:day(4)})
  // A finished task is not in the number, so the list behind it leaves it out too.
  await owner.insert('tasks',{...task,title:'Finished task',client_account_id:client,due_on:day(-3)})
  const every=await owner.rpc('tasks_with_logged_time',{department:null,person:null,task:null,period_code:'all',status_filter:'all',min_seconds:null,max_seconds:null,exclusive_max:false})
  const finished=every.find(row=>row.client_account_id===client && row.title==='Finished task').id
  for (const new_status of ['doing','done']) await owner.rpc('move_task',{tid:finished,new_status})
  for (const [start_local,end_local] of [['09:00','10:30'],['11:00','12:00']])
    await boss.rpc('log_account_cairo_time',{account:client,tid:null,entry_note:'Plan',kind:'meeting',work_date:day(-1),start_local,end_local,editing:null})
  await page.goto(at(client)+'&tab=files')
  await page.getByText('Upload a file',{exact:true}).click()
  await page.getByLabel('Client file',{exact:true}).setInputFiles({name:'Brand guide.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF')})
  await page.getByRole('button',{name:'Upload file'}).click()
  await page.waitForURL(url=>url.searchParams.get('notice')==='saved')

  const totals=page.getByRole('region',{name:'Totals'})
  const follow=async (link,view)=>{
    await page.goto(at(client))
    await totals.getByRole('link',{name:link,exact:true}).click()
    await page.waitForURL(url=>url.pathname===base+view)
  }
  const shown=(pager,count)=>page.getByRole('navigation',{name:pager,exact:true}).getByText('Showing 1 - '+count+' of '+count,{exact:true}).waitFor()
  for (const [link,count] of [['Leads 3',3],['2 open',2],['1 won',1]]) {
    await follow(link,'/crm/leads')
    await shown('Lead pages',count)
  }
  await follow('Open tasks 2','/operations/tasks')
  await shown('Task list pages',2)
  const tasks=page.getByRole('table',{name:'Task list'})
  for (const title of ['Late task','Task of the project']) await tasks.getByRole('link',{name:title,exact:true}).waitFor()
  await follow('Hours 2.5','/operations/time')
  await shown('Time entries pages',2)
  const logged=page.getByRole('figure',{name:'Approved share of logged time'}).locator('div').filter({hasText:'Logged'}).locator('dd')
  assert.equal(await logged.innerText(),'2 h 30 m')
  await follow('Files 1','/operations/accounts')
  await page.getByRole('table',{name:'Files',exact:true}).getByRole('rowheader',{name:'Brand guide.pdf'}).waitFor()
  assert.equal(await page.getByRole('table',{name:'Files',exact:true}).getByRole('rowheader').count(),1)
})

test('a new lead for a client with a team for leads starts with the routing of the workspace',async t=>{
  // The second demo company never saved assignment settings.
  const company=2, wid=demoId('ws',company), {rpc}=await demoApi(1,company), team=unique('Team'), agent=demoId('person',company,8)
  const change=async next=>rpc('crm_update',{expected:(await rpc('crm_settings')).revision,change:next})
  await change({kind:'team',name:team,parent:null})
  await change({kind:'member',id:agent,code:'sales_agent',teams:[team]})
  const {id}=(await rpc('crm_settings')).teams.find(({name})=>name===team), routed=unique('Routed'), plain=unique('Plain')
  await addClient({name:routed,teams:[{id,leads:true}]},{rpc})
  await addClient({name:plain},{rpc})

  const page=await signIn(t,1,{company})
  await page.goto('/w/'+wid+'/crm/leads')
  await page.getByRole('button',{name:'New lead',exact:true}).click()
  const form=page.getByRole('dialog',{name:'New lead'}), says=text=>form.getByRole('combobox',{name:'Owner',exact:true}).filter({hasText:text}).waitFor()
  await says('Rana Fikry')
  await choose(page,form,'Client',routed)
  await says('Use workspace routing')
  await choose(page,form,'Client',plain)
  await says('Rana Fikry')
  await choose(page,form,'Client',routed)
  await says('Use workspace routing')
  await form.getByLabel('Full name').fill(unique('Walk-in'))
  await form.getByLabel('Interested in').fill('Fleet of ten cars')
  await form.getByRole('button',{name:'Create lead'}).click()
  await page.waitForURL(url=>url.searchParams.has('lead'))
  const lead=await rpc('crm_record',{lead:new URL(page.url()).searchParams.get('lead'),purpose:'read'})
  assert.deepEqual([lead.client.name,lead.team,lead.owner_id],[routed,team,agent])
  // The page with these settings says that nothing moves yet.
  await page.goto('/w/'+wid+'/crm/routing')
  await page.getByLabel('Workspace content').getByText(/^These settings are not saved yet\./).waitFor()
})

test('a won deal opens the filled-in form, and then shows its client',async t=>{
  const {id,name,phone,deal,lead}=await addLead(undefined,true), page=await signIn(t,1), address=base+'/crm/leads?lead='+id
  const record=page.getByRole('dialog').filter({hasText:name}), form=page.getByRole('dialog',{name:'New client'})
  const openDeals=async ()=>{ await page.goto(address);await record.getByRole('tab',{name:/^Deals/}).click() }
  await openDeals()
  await record.getByRole('link',{name:'Create client'}).click()
  await form.waitFor()
  const contact=form.getByRole('group',{name:'Contact person 1'})
  assert.equal(await form.getByRole('textbox',{name:'Name',exact:true}).first().inputValue(),name)
  assert.equal(await contact.getByLabel('Name').inputValue(),name)
  assert.equal(await contact.getByLabel('Phone').inputValue(),phone)
  await form.getByRole('combobox',{name:'Currency'}).filter({hasText:'USD'}).waitFor()
  // The address forgets the deal, so a reload does not open the phone number again.
  await page.waitForURL(url=>url.pathname===list && url.search==='?new=1')
  await form.getByRole('button',{name:'Add client'}).click()
  await page.waitForURL(url=>url.searchParams.has('account'))
  await title(page,name)
  const client=new URL(page.url()).searchParams.get('account')
  assert.equal((await lead()).deals.find(item=>item.id===deal).client,client)
  await openDeals()
  assert.equal(await record.getByRole('link',{name,exact:true}).getAttribute('href'),at(client))
  assert.equal(await record.getByRole('link',{name:'Create client'}).count(),0)
})

test('a deal that got a client while the form was open leads to that client',async t=>{
  const {id,deal}=await addLead(undefined,true), page=await signIn(t,1), theirs=unique('Theirs'), form=page.getByRole('dialog',{name:'New client'})
  await page.goto(list+'?deal='+deal+'&lead='+id)
  await page.waitForURL(url=>url.search==='?new=1')
  const client=await addClient({name:theirs,deal},await demoApi(2))
  await form.getByRole('button',{name:'Add client'}).click()
  await form.getByRole('alert').getByText('This deal already has a client.',{exact:true}).waitFor()
  await form.getByRole('link',{name:'Open the client'}).click()
  await page.waitForURL(url=>url.searchParams.get('account')===client)
  await title(page,theirs)
})

test('assigning a person returns to that person, who may also work through a team',async t=>{
  const north=(await read(demoId('client',1,1))).teams.find(team=>team.name==='North').id, client=await addClient({name:unique('People'),teams:[{id:north,leads:false}]})
  const page=await signIn(t,1,{width:375}), people=page.getByRole('table',{name:'Assigned people'})
  await page.goto(at(client)+'&tab=people')
  await page.getByLabel('Workspace content').getByText(/^0 of \d+ people assigned by hand\. \d+ more people work for this client through a team\.$/).waitFor()
  const through=await people.getByText('Through team North',{exact:true}).count()
  assert.equal(through,(await read(client)).people)
  // The managing director gets the same names.
  const director=await signIn(t,4)
  await director.goto(at(client)+'&tab=people')
  await director.getByRole('table',{name:'Assigned people'}).getByText('Through team North',{exact:true}).nth(through-1).waitFor()
  const last=people.getByRole('row').last(), id=await last.getAttribute('id')
  await last.getByRole('button',{name:'Assign',exact:true}).click()
  await page.waitForURL(url=>url.hash==='#'+id)
  await last.getByRole('button',{name:/^Remove /}).waitFor()
  assert.ok(await last.evaluate(row=>{ const {top,bottom}=row.getBoundingClientRect();return top>=0 && bottom<=innerHeight }))
})

test('several clients get a person at once, and a row leads to its people',async t=>{
  const tag=unique('bulk'), names=['First '+tag,'Second '+tag], clients=await Promise.all(names.map(name=>addClient({name}))), person=demoId('person',1,12)
  const [{display_name}]=await owner.rows('workspace_members?select=display_name&workspace_id=eq.'+demoWorkspace+'&user_id=eq.'+person)
  const page=await signIn(t,1), bar=page.getByRole('group',{name:'Selected clients'})
  await page.goto(list+'?q='+tag)
  await page.getByRole('checkbox',{name:'Select this page'}).check()
  await bar.getByText('2 clients selected').waitFor()
  await bar.getByRole('button',{name:'Assign person',exact:true}).click()
  await page.getByRole('menuitem',{name:display_name,exact:true}).click()
  await page.locator('[data-sonner-toast]').filter({hasText:'2 clients updated.'}).waitFor()
  for (const client of clients) assert.equal((await read(client)).people,1)
  await page.getByRole('link',{name:'Assign people to '+names[0],exact:true}).click()
  await page.waitForURL(url=>url.searchParams.get('account')===clients[0] && url.searchParams.get('tab')==='people')
  await page.locator('#person-'+person).getByRole('button',{name:/^Remove /}).waitFor()
  // Who may not assign gets neither.
  const member=await signIn(t,12)
  await member.goto(list+'?q='+tag)
  await member.getByRole('link',{name:names[0],exact:true}).waitFor()
  assert.equal(await member.getByRole('link',{name:/^Assign people to /}).count()+await member.getByRole('checkbox').count(),0)
})

test('Company Portfolio shows a person the accounts of their clients',async t=>{
  // Person 5 opens no client. Person 8 works for the one that has a page, and the TikTok profile has no client.
  const networks=page=>page.getByRole('navigation',{name:'Company platforms'}).getByRole('link')
  const head=await signIn(t,5), analyst=await signIn(t,8), director=await signIn(t,4)
  await Promise.all([head,analyst,director].map(page=>page.goto(base+'/portfolio')))
  await head.getByText('No page or ad account of your clients is connected yet.',{exact:true}).waitFor()
  assert.equal(await networks(head).count(),0)
  await networks(director).filter({hasText:'TikTok'}).waitFor()
  await networks(analyst).first().waitFor()
  assert.equal(await networks(analyst).filter({hasText:'TikTok'}).count(),0)
})

test('Google reports list only the clients that a person can open, and are closed for a Member',async t=>{
  // Person 5 reads the names of clients from the time of their people, but opens none. Person 8 works for some. Person 9 is a Member with clients.
  for (const n of [5,8,9]) {
    const {clients}=await (await demoApi(n)).rpc('client_list'), page=await signIn(t,n)
    assert.equal(clients.length>0,n!==5)
    await page.goto(base+'/listening/google')
    if (n===9) { await title(page,'Page unavailable');continue }
    if (n===5) { await page.getByText('You see the Google reports of the clients you can open.').waitFor();continue }
    await page.getByRole('combobox',{name:'Client',exact:true}).click()
    await page.getByRole('option',{name:clients[0].name,exact:true}).waitFor()
    assert.deepEqual(await page.getByRole('option').allInnerTexts(),clients.filter(({status})=>status!=='ended').map(({name})=>name))
  }
})

test('a Google resource saved for the wrong client goes away with its saved days, after a question',async t=>{
  const company=3, {rows}=await demoApi(1,company), page=await signIn(t,1,{company})
  const [{id,client_id,resource_name}]=await rows('google_report_mappings?select=id,client_id,resource_name&source=eq.ga4')
  const saved=async()=>(await rows('google_report_days?select=report_date&mapping_id=eq.'+id)).length
  const drawer=page.getByRole('dialog',{name:'Google Analytics 4'}), ask=page.getByRole('alertdialog'), remove={name:'Remove from this client',exact:true}
  await page.goto('/w/'+demoId('ws',company)+'/settings/integrations?'+new URLSearchParams({setup:'ga4',googleClient:client_id}))
  await drawer.getByRole('button',remove).click()
  await ask.getByText(resource_name).waitFor()
  await ask.getByRole('button',{name:'Cancel'}).click()
  await ask.waitFor({state:'hidden'})
  assert.ok(await saved()>0,'nothing happens before the answer')
  await drawer.getByRole('button',remove).click()
  await ask.getByRole('button',remove).click()
  await drawer.getByText('The resource and its saved reports were removed from this client.').waitFor()
  assert.equal(await saved(),0)
  assert.equal((await rows('google_report_mappings?select=id&id=eq.'+id)).length,0)
})

test('the list, the page and the forms fit a phone',async t=>{
  const name='مجموعة الساحل للاستثمار العقاري والتطوير '+unique('Mediterranean hospitality and residences'), page=await signIn(t,1,{width:375})
  const client=await addClient({name,contractStart:day(-10),contractEnd:day(3),notes:'https://example.test/'+'long-address-'.repeat(12),fee:{amount:'99999999999999.99',currency:'EGP'},
    contacts:[{name:'Alexandra Papadopoulou-Mohamed',job:'Head of regional marketing',email:'alexandra.papadopoulou-mohamed@mediterranean-hospitality.example.test',phone:'+201000007001'}]})
  await page.goto(list+'?q=Mediterranean')
  await page.getByRole('link',{name,exact:true}).waitFor()
  await fits(page,'the list')
  for (const [tab,panel] of [['overview','Contact people'],['projects','Projects'],['files','Upload a file'],['people','Assigned people']]) {
    await page.goto(at(client)+(tab==='overview' ? '' : '&tab='+tab))
    await page.locator('main section, main details').getByText(panel,{exact:true}).first().waitFor()
    await fits(page,'the tab '+tab)
  }
  await page.getByRole('button',{name:'Edit client'}).click()
  await page.getByRole('dialog',{name:'Edit client'}).getByRole('button',{name:'Save client'}).waitFor()
  await fits(page,'the edit form')
  await page.goto(list+'?new=1')
  await page.getByRole('dialog',{name:'New client'}).getByRole('button',{name:'Add client'}).waitFor()
  await fits(page,'the form for a new client')
})

test('a question about a contact detail is not asked for a contact who is already there',async t=>{
  const company=3, wid=demoId('ws',company), {rpc}=await demoApi(1,company), send=cmd=>rpc('crm_command',{token:randomUUID(),cmd}), known=unique('Known')
  await send({kind:'create',name:known,phone:'+2011'+String(Math.floor(Math.random()*1e8)).padStart(8,'0'),interest:'Fleet',source:'Manual'})
  const settings=async change=>{
    const {config}=await rpc('crm_find',{section:'crmLeads',filter:{size:'10'},page_index:0})
    await send({kind:'configure',config:{...config,fields:change(config.fields)}})
  }
  const branch='branch-'+randomUUID().slice(0,8)
  await settings(fields=>[...fields,{id:branch,section:'Lead Information',label:'Branch',type:'text',target:'lead',when:{field:'city',equals:'Cairo'}}])
  // A published field is archived, never deleted.
  t.after(()=>settings(fields=>fields.map(field=>field.id===branch ? {...field,archived:true} : field)))
  const page=await signIn(t,1,{company})
  await page.goto('/w/'+wid+'/crm/leads')
  await page.getByRole('button',{name:'New lead',exact:true}).click()
  const form=page.getByRole('dialog',{name:'New lead'})
  await form.getByLabel('City').fill('Cairo')
  await form.getByLabel('Branch').fill('Maadi')
  await choose(page,form,'Contact',new RegExp('^'+known))
  await form.getByText('This inquiry will use the selected contact’s existing details.').waitFor()
  assert.equal(await form.getByLabel('Branch').count(),0)
  // Before, the leftover answer was sent without the city, and the inquiry was refused.
  await form.getByLabel('Interested in').fill('Fleet')
  await form.getByRole('button',{name:'Create lead'}).click()
  await page.locator('[data-sonner-toast]').filter({hasText:'The inquiry joined it'}).waitFor()
})

test('"View all" on a stage of the leads board opens the list with every lead of that stage',async t=>{
  const company=3, wid=demoId('ws',company), {rpc}=await demoApi(1,company), source=unique('Fair'), phone='+2012'+String(Math.floor(Math.random()*1e6)).padStart(6,'0')
  const {rows}=await rpc('crm_intake',{cmd:{kind:'import',source,account:'Stand',historical:true,batch:randomUUID(),
    rows:Array.from({length:26},(_,n)=>({ref:'row-'+n,name:source+' '+n,phone:phone+String(n).padStart(2,'0'),interest:'Fleet',stage:'working'}))}})
  assert.deepEqual(rows.filter(row=>row.status!=='inserted'),[])
  const page=await signIn(t,1,{company})
  await page.goto('/w/'+wid+'/crm/leads?as=board&source='+encodeURIComponent(source))
  // A column shows the first 25.
  await page.getByRole('region',{name:'Pipeline stages'}).getByRole('link',{name:'View all 26',exact:true}).click()
  await page.getByRole('navigation',{name:'Lead pages',exact:true}).getByText('Showing 1 - 10 of 26',{exact:true}).waitFor()
})

test('the history names the pipelines, and an own date field opens the calendar of the portal',async t=>{
  const company=3, wid=demoId('ws',company), {rpc}=await demoApi(1,company), send=cmd=>rpc('crm_command',{token:randomUUID(),cmd})
  const born='born-'+randomUUID().slice(0,8), line='line-'+randomUUID().slice(0,8)
  const publish=async change=>{
    const {config}=await rpc('crm_find',{section:'crmLeads',filter:{size:'10'},page_index:0})
    await send({kind:'configure',config:{...config,...change(config)}})
    return config
  }
  const {pipelines:[home]}=await publish(({fields,pipelines})=>({
    fields:[...fields,{id:born,section:'Lead Information',label:'Date of birth',type:'date',target:'lead'}],
    pipelines:[...pipelines,{...pipelines[0],id:line,name:'Second line'}]}))
  let id
  // A published field is archived, never deleted, and a pipeline goes once no lead is in it.
  t.after(async()=>{
    if (id) await send({kind:'pipeline',id,pipeline:home.id})
    await publish(({fields,pipelines})=>({fields:fields.map(field=>field.id===born ? {...field,archived:true} : field),pipelines:pipelines.filter(pipeline=>pipeline.id!==line)}))
  })
  id=(await send({kind:'create',name:unique('Caller'),interest:'Fleet',source:'Manual',pipeline:home.id})).id
  await send({kind:'pipeline',id,pipeline:line})

  const page=await signIn(t,1,{company}), sheet=page.locator('[data-slot=sheet-content]'), picker=page.locator('[data-slot=popover-content]')
  await page.goto('/w/'+wid+'/crm/history')
  await page.getByLabel('Workspace content').getByText('Published',{exact:true}).first().waitFor()
  await page.goto('/w/'+wid+'/crm/leads?lead='+id)
  await sheet.getByRole('tab',{name:'History'}).click()
  await sheet.getByText('Pipeline: Second line',{exact:true}).waitFor()
  await sheet.getByText('Before: '+home.name,{exact:true}).waitFor()

  const field=sheet.getByLabel('Date of birth',{exact:true}), calendar=sheet.getByRole('button',{name:'Open calendar for date of birth'}), edit=sheet.getByRole('button',{name:'Edit details'})
  await sheet.getByRole('tab',{name:'Details'}).click()
  await edit.click()
  await calendar.click()
  await picker.getByRole('combobox',{name:/year/i}).click()
  await page.getByRole('option',{name:'1990',exact:true}).click()
  await picker.locator('td:not([data-outside]) button').filter({hasText:/^15$/}).click()
  const chosen=await field.inputValue()
  assert.match(chosen,/^1990-\d\d-15$/)
  await sheet.getByRole('button',{name:'Save details'}).click()
  await sheet.getByRole('definition').filter({hasText:chosen}).waitFor()
  // A phone has no other way to take the date away.
  await edit.click()
  await calendar.click()
  await picker.getByRole('button',{name:'Clear',exact:true}).click()
  assert.equal(await field.inputValue(),'')
})
