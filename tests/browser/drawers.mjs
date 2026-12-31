// What a person typed in a drawer, against the database of the test site: it is never lost without a question.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { demoApi, demoPage as signIn, demoWorkspace } from './supabase-fixture.mjs'

const base='/w/'+demoWorkspace, unique=text=>text+' '+randomUUID().slice(0,8)
const drawer=page=>page.getByRole('dialog'), question=(page,name='Leave without saving?')=>page.getByRole('alertdialog',{name})
const beside=page=>page.mouse.click(5,400)
/** Closed without a question. A question hides the drawer from roles, so this looks at the elements themselves. */
const closed=async page=>{
  await page.locator('[data-slot=sheet-content]').waitFor({state:'detached'})
  assert.equal(await question(page).count(),0)
}
/** Every request of this page that changes something fails, as without a connection. */
const offline=async (page,off)=>off ? page.route('**'+new URL(page.url()).pathname+'**',route=>route.request().method()==='POST' ? route.abort() : route.fallback()) : page.unrouteAll()
const pick=async (page,field,option)=>{
  await drawer(page).getByRole('combobox',{name:field,exact:true}).click()
  await (option ? page.getByRole('option',{name:option}) : page.getByRole('option')).first().click()
}
const answer=async (page,button,name)=>{
  await question(page,name).getByRole('button',{name:button,exact:true}).click()
  await question(page,name).waitFor({state:'hidden'})
}

test('a drawer asks before it closes over something typed, and only then',async t=>{
  const page=await signIn(t,1), title=unique('Call the printer'), field=drawer(page).getByLabel('Task title')
  await page.goto(base+'/operations/projects')
  await page.evaluate(address=>window.next.router.push(address),base+'/operations/tasks')
  const open=()=>page.getByRole('button',{name:'Add task',exact:true}).first().click()
  // Nothing typed, nothing to ask.
  await open()
  await field.waitFor()
  await beside(page)
  await closed(page)

  await open()
  await field.fill(title)
  for (const close of [()=>beside(page),()=>page.keyboard.press('Escape'),()=>drawer(page).getByRole('button',{name:'Close',exact:true}).click(),()=>page.evaluate(()=>history.back())]) {
    await close()
    await answer(page,'Keep editing')
    assert.equal(await field.inputValue(),title)
  }
  // The keyboard is back in the drawer after the question.
  assert.ok(await drawer(page).evaluate(box=>box.contains(document.activeElement)))
  // A link to another place in the same drawer leaves nothing.
  await drawer(page).locator('form').evaluate(form=>form.insertAdjacentHTML('afterend','<a href="#part">Part of this page</a>'))
  await drawer(page).getByRole('link',{name:'Part of this page'}).click()
  assert.equal(await question(page).count(),0)
  await beside(page)
  await answer(page,'Leave without saving')
  await closed(page)
  await open()
  assert.equal(await field.inputValue(),'','what was left is gone')
  // A choice from a list counts too, also when it is the only change.
  for (const list of ['Priority','Assignee']) {
    await drawer(page).getByRole('combobox',{name:list,exact:true}).click()
    await page.getByRole('option').last().click()
    await beside(page)
    await answer(page,'Leave without saving')
    await closed(page)
    await open()
  }

  // One answer to Back counts once. Only the query changes here, so the page stays, the drawer closes, and it asks again the next time.
  await beside(page)
  await closed(page)
  await page.evaluate(address=>window.next.router.push(address),base+'/operations/tasks?mine=1')
  await page.waitForURL(url=>url.searchParams.has('mine'))
  await page.evaluate(address=>window.next.router.push(address),base+'/operations/tasks?mine=1&state=open')
  await page.waitForURL(url=>url.searchParams.has('state'))
  await open()
  await field.fill(title)
  await page.evaluate(()=>history.back())
  await answer(page,'Leave without saving')
  await page.waitForURL(url=>!url.searchParams.has('state'))
  await closed(page)
  await open()
  await field.fill(title+' again')
  await page.evaluate(()=>history.back())
  await answer(page,'Keep editing')
  assert.ok(page.url().includes('mine=1'))

  // A task that was not saved keeps its text and still asks. A saved one asks nothing.
  await field.fill(title)
  await offline(page,true)
  await drawer(page).getByRole('button',{name:'Add task',exact:true}).click()
  await drawer(page).getByText(/^We couldn’t confirm that your change was saved/).waitFor()
  await beside(page)
  await answer(page,'Keep editing')
  await offline(page,false)
  // While it is being saved, the drawer waits for the answer instead of calling the text lost.
  let send
  await page.route('**/operations/tasks**',async route=>{ if (route.request().method()==='POST') await new Promise(done=>{ send=done });await route.fallback() })
  await drawer(page).getByRole('button',{name:'Add task',exact:true}).click()
  await drawer(page).getByRole('button',{name:'Adding task…'}).waitFor()
  await beside(page)
  await page.waitForTimeout(300)
  assert.ok(await field.isVisible())
  assert.equal(await question(page).count(),0)
  send()
  await drawer(page).getByText('Task added',{exact:true}).waitFor()
  await beside(page)
  await closed(page)
})

test('the drawer of a record waits while its form is being saved',async t=>{
  const page=await signIn(t,1), form=page.getByRole('dialog',{name:'New lead'}), name=unique('Slow lead')
  await page.goto(base+'/crm/leads')
  await page.evaluate(address=>window.next.router.push(address),base+'/crm/leads?state=open')
  await page.waitForURL(url=>url.searchParams.has('state'))
  await page.getByRole('button',{name:'New lead',exact:true}).click()
  await form.getByLabel('Full Name').fill(name)
  await form.getByLabel('Interested in').fill('Printing')
  await beside(page)
  await answer(page,'Keep editing')
  let send
  await page.route('**/crm/leads**',async route=>{ if (route.request().method()==='POST') await new Promise(done=>{ send=done });await route.fallback() })
  await form.getByRole('button',{name:'Create lead'}).click()
  await form.getByRole('button',{name:'Saving…'}).waitFor()
  await page.keyboard.press('Escape')
  await beside(page)
  await page.evaluate(()=>history.back())
  await page.waitForTimeout(300)
  assert.equal(await question(page).count(),0)
  assert.ok(await form.isVisible())
  assert.ok(page.url().includes('state=open'))
  send()
  await drawer(page).getByRole('heading',{name}).waitFor()
  await beside(page)
  await closed(page)
})

test('a drawer that opened from another drawer asks for itself',async t=>{
  const page=await signIn(t,1), inner=page.getByRole('dialog',{name:'Add category'}), field=inner.getByLabel('Category name')
  await page.goto(base+'/listening/signals')
  await page.getByRole('button',{name:'Topics and labels',exact:true}).or(page.getByRole('link',{name:'Topics and labels',exact:true})).first().click()
  const outer=page.getByRole('dialog',{name:'Topics and labels'})
  await outer.getByRole('tab',{name:/categor/i}).click()
  await outer.getByRole('button',{name:'Add category',exact:true}).click()
  await field.fill('Offers')
  await page.keyboard.press('Escape')
  await answer(page,'Keep editing')
  // Another press may ask again, but it never closes over the text.
  await beside(page)
  await page.waitForTimeout(400)
  if (await question(page).count()) await answer(page,'Keep editing')
  assert.equal(await field.inputValue(),'Offers')
  await page.keyboard.press('Escape')
  await answer(page,'Leave without saving')
  await inner.waitFor({state:'detached'})
  await outer.getByRole('button',{name:'Add category',exact:true}).waitFor()
})

test('a refused form keeps its text and still asks, and an emptied one does not',async t=>{
  const page=await signIn(t,1), name=unique('Printing'), group=drawer(page).getByLabel('Group name')
  await page.goto(base+'/settings/roles')
  const open=()=>page.getByRole('button',{name:'Create group',exact:true}).click()
  await open()
  await group.fill(name)
  await group.fill('')
  await beside(page)
  await closed(page)

  // An empty choice from a list counts, because it is a choice.
  await open()
  await pick(page,'Tasks','View')
  await pick(page,'Tasks','Inherit')
  await beside(page)
  await answer(page,'Leave without saving')
  await closed(page)

  await open()
  await group.fill(name)
  await pick(page,'Tasks','View')
  await offline(page,true)
  await drawer(page).getByRole('button',{name:'Save group',exact:true}).click()
  await drawer(page).getByRole('alert').waitFor()
  await beside(page)
  await answer(page,'Leave without saving')
  await closed(page)
  await open()
  assert.equal(await group.inputValue(),'','the drawer starts empty again')

  // React empties a form after its action, but not one that was refused.
  await page.goto(base+'/settings/team/departments')
  await page.getByRole('button',{name:'Add department',exact:true}).click()
  const department=drawer(page).getByLabel('Department name')
  await department.fill(name)
  await drawer(page).getByLabel('Department code').fill('PRNT')
  await offline(page,true)
  await drawer(page).getByRole('button',{name:'Add department',exact:true}).click()
  await drawer(page).getByRole('alert').waitFor()
  assert.equal(await department.inputValue(),name)
  await beside(page)
  await answer(page,'Leave without saving')
  await closed(page)

  // A preview after a refusal takes the message away, not the text.
  await page.goto(base+'/settings/notifications')
  await page.getByRole('button',{name:'Enable topic controls',exact:true}).click()
  t.after(async()=>{
    const other=await signIn(t,1)
    await other.goto(base+'/settings/notifications')
    await other.getByRole('button',{name:'Pause topic controls',exact:true}).click()
    await other.getByRole('button',{name:'Enable topic controls',exact:true}).waitFor()
  })
  await page.getByRole('button',{name:'Add topic',exact:true}).click()
  const topic=drawer(page).getByLabel('Topic name')
  await topic.fill(name)
  await drawer(page).locator('summary').first().click()
  await drawer(page).getByRole('checkbox').nth(1).check()
  await offline(page,true)
  await drawer(page).getByRole('button',{name:'Create topic',exact:true}).click()
  await drawer(page).getByRole('alert').waitFor()
  await offline(page,false)
  await drawer(page).getByRole('button',{name:'Preview matches',exact:true}).click()
  await drawer(page).getByRole('status',{name:'Topic preview'}).waitFor()
  assert.equal(await drawer(page).getByRole('alert').count(),0)
  // Back only takes the note about the topic controls away, so the drawer closes by itself.
  await page.evaluate(()=>history.back())
  await answer(page,'Leave without saving')
  await page.waitForURL(url=>!url.searchParams.has('saved'))
  await closed(page)
})

test('sending one form asks first when another form in the drawer has something typed',async t=>{
  const page=await signIn(t,1), owner=await demoApi(1), more='Go on without saving?', active=()=>owner.rpc('signal_ai_provider',{wid:demoWorkspace})
  t.after(()=>owner.rpc('set_signal_ai_provider',{wid:demoWorkspace,provider_name:'gemini'}))
  await page.goto(base+'/settings/integrations?setup=ai')
  const openai=drawer(page).getByRole('group').filter({hasText:'OpenAI GPT'}), key=openai.locator('input[type=password]'), set=drawer(page).getByRole('button',{name:'Set provider'})
  // The changed menu belongs to the form that is sent, so there is nothing to ask.
  await pick(page,'Active provider','Keyword rules only')
  await set.click()
  await drawer(page).getByRole('status').filter({hasText:'Classification provider updated.'}).waitFor()
  assert.equal(await active(),'off')

  await openai.locator('summary').first().click()
  await key.fill('typed-and-not-saved')
  await pick(page,'Active provider','Gemini')
  await set.click()
  await answer(page,'Keep editing',more)
  assert.equal(await key.inputValue(),'typed-and-not-saved')
  assert.equal(await active(),'off','nothing was sent')
  await set.click()
  await answer(page,'Go on without saving',more)
  // The answer builds the page again, which is why it asked.
  await page.waitForFunction(()=>![...document.querySelectorAll('[data-slot=sheet-content] input[type=password]')].some(field=>field.value))
  assert.equal(await active(),'gemini')
  await beside(page)
  await closed(page)
})

test('only people who may see won money get the money of all deals together',async t=>{
  const everyone={section:'crmDeals',filter:{},page_index:0}
  for (const [n,sees] of [[7,false],[6,true],[8,true]]) {
    const {listing}=await (await demoApi(n)).rpc('crm_find',everyone), page=await signIn(t,n)
    assert.equal(listing.deals.totals.some(row=>row.amount>0),sees,'the database for person '+n)
    await page.goto(base+'/crm/deals')
    const stages=page.getByRole('navigation',{name:'Deal stages'})
    await stages.getByRole('link',{name:/^All deals/}).waitFor()
    assert.equal(/EGP/.test(await stages.innerText()),sees,'person '+n)
    // The amount of one deal stays, because a win needs it.
    await page.getByRole('table',{name:'Deals'}).getByText(/^EGP /).first().waitFor()
    await page.goto(base+'/crm/deals?as=board')
    const board=page.getByRole('region',{name:'Deal stages'})
    await board.getByRole('article').getByText(/^EGP /).first().waitFor()
    assert.equal(/EGP/.test((await board.locator('section > p:first-child').allInnerTexts()).join('')),sees,'the board of person '+n)
  }
})

test('a form that the server refuses stays open with its answers and says why',async t=>{
  const page=await signIn(t,1), owner=await demoApi(1), name=unique('Spring'), form=drawer(page), field=label=>form.getByLabel(label,{exact:true})
  const send=button=>form.getByRole('button',{name:button,exact:true}).click(), saved=()=>page.waitForURL(url=>url.searchParams.get('notice')==='saved')
  const refused=async (button,why)=>{ await send(button);await form.getByText(why,{exact:true}).waitFor() }
  const leave=async()=>{ await beside(page);await answer(page,'Leave without saving');await closed(page) }

  await page.goto(base+'/operations/projects')
  await page.getByRole('button',{name:'Create project',exact:true}).click()
  await field('Description').fill('Posters and a film')
  await field('Project name').fill(' ')
  await refused('Create project','Enter a project name.')
  assert.equal(await field('Description').inputValue(),'Posters and a film')
  await field('Project name').fill(name)
  await send('Create project')
  await saved()
  assert.deepEqual(await owner.rows('projects?select=description&name=eq.'+encodeURIComponent(name)),[{description:'Posters and a film'}])

  const late='The end date cannot be before the start date.', campaign=()=>owner.rows('campaigns?select=objective,starts_on,ends_on&name=eq.'+encodeURIComponent(name))
  await page.goto(base+'/operations/campaigns?q='+encodeURIComponent(name))
  await page.getByRole('button',{name:'Add campaign',exact:true}).click()
  await pick(page,'Project')
  await field('Campaign name').fill(name)
  await field('Start date').fill('2027-03-10')
  await field('End date').fill('2027-03-01')
  await field('Objective').fill('More visits')
  await refused('Add campaign',late)
  assert.deepEqual([await field('Campaign name').inputValue(),await field('Start date').inputValue(),await field('Objective').inputValue()],[name,'2027-03-10','More visits'])
  await field('End date').fill('2027-03-31')
  await send('Add campaign')
  await saved()
  assert.deepEqual(await campaign(),[{objective:'More visits',starts_on:'2027-03-10',ends_on:'2027-03-31'}])
  await page.goto(base+'/operations/campaigns?q='+encodeURIComponent(name))
  await page.getByRole('button',{name:'Edit campaign '+name,exact:true}).click()
  await field('End date').fill('2027-03-02')
  await refused('Save campaign',late)
  await field('End date').fill('2027-04-30')
  await send('Save campaign')
  await saved()
  assert.equal((await campaign())[0].ends_on,'2027-04-30')

  // Every workspace starts with this group.
  await page.goto(base+'/operations/accounts?manageGroups=1')
  await page.getByRole('button',{name:'Create group',exact:true}).click()
  await field('Group name').fill('external client')
  await refused('Create group','A matching record already exists. Open it or use a different name or reference.')
  assert.equal(await field('Group name').inputValue(),'external client')
  await leave()

  await page.goto(base+'/operations/time')
  await page.getByRole('button',{name:/^(Set|Edit) target for /}).first().click()
  const monday=form.getByRole('checkbox',{name:'Monday'})
  await monday.waitFor()
  for (const day of await form.getByRole('checkbox').all()) await day.uncheck()
  await monday.check()
  await field('Target hours').fill('30')
  await refused('Save weekly target','Select working days and allow up to 24 hours for each day.')
  assert.ok(await monday.isChecked())
  assert.equal(await field('Target hours').inputValue(),'30')
  await leave()
})

test('a refused time entry keeps its answers, and one without a task needs a note',async t=>{
  const page=await signIn(t,9), form=drawer(page), field=label=>form.getByLabel(label,{exact:true}), note=unique('Printing')
  const day=new Date(Date.now()-9*86400000).toLocaleDateString('en-CA',{timeZone:'Africa/Cairo'}), save=()=>form.getByRole('button',{name:'Save time entry',exact:true}).click()
  await page.goto(base+'/operations/time')
  await page.getByRole('button',{name:'Add manual entry',exact:true}).click()
  assert.ok(await field('Work note').evaluate(input=>input.validity.valueMissing))
  await pick(page,'Client')
  const client=await form.getByRole('combobox',{name:'Client',exact:true}).innerText()
  await field('Work note').fill(note)
  await field('Date').fill(day)
  await field('Start time').fill('10:00')
  await field('End time').fill('09:00')
  await save()
  await form.getByText(/The end must be after the start on the same day/).waitFor()
  assert.deepEqual([await field('Work note').inputValue(),await field('Date').inputValue(),await form.getByRole('combobox',{name:'Client',exact:true}).innerText()],[note,day,client])
  await field('End time').fill('11:00')
  await save()
  await page.waitForURL(url=>['saved','overlap'].includes(url.searchParams.get('timeNotice')))
  assert.deepEqual(await (await demoApi(9)).rows('time_entries?select=elapsed_seconds&note=eq.'+encodeURIComponent(note)),[{elapsed_seconds:3600}])
})

test('a result of the search asks before a drawer with something typed is left',async t=>{
  const page=await signIn(t,1), title=unique('Call the printer'), field=drawer(page).getByLabel('Task title'), search=page.getByRole('dialog',{name:'Search Marketing Portal'})
  // The shortcut does nothing in a text field, so the keyboard is on a list.
  const choose=async (name='Clients')=>{
    await drawer(page).getByRole('combobox',{name:'Priority',exact:true}).focus()
    await page.keyboard.press('Control+k')
    await search.getByRole('combobox',{name:'Search features or records'}).fill(name)
    await search.getByRole('option',{name:name+' Feature'}).click()
  }
  const open=()=>page.getByRole('button',{name:'Add task',exact:true}).first().click()
  await page.goto(base+'/operations/tasks')
  await open()
  await field.fill(title)
  // The page itself is a result too. The drawer closes, because its text was given up.
  await choose('Tasks')
  await answer(page,'Leave without saving')
  await closed(page)
  await open()
  await field.fill(title)
  await choose()
  await answer(page,'Keep editing')
  assert.equal(await field.inputValue(),title)
  assert.ok(await drawer(page).evaluate(box=>box.contains(document.activeElement)),'the keyboard is back in the drawer')
  assert.ok(new URL(page.url()).pathname.endsWith('/operations/tasks'))
  await choose()
  await answer(page,'Leave without saving')
  await page.waitForURL(url=>url.pathname.endsWith('/operations/accounts'))
})

test('assigning a lead asks before the reason is lost, and saves it',async t=>{
  const page=await signIn(t,1), owner=await demoApi(1), name=unique('Lead'), form=drawer(page), reason=form.getByLabel('Reason'), person=form.getByRole('combobox',{name:'Owner',exact:true})
  await owner.rpc('crm_command',{token:randomUUID(),cmd:{kind:'create',name,phone:'+2011'+String(Math.floor(Math.random()*1e8)).padStart(8,'0'),interest:'Monthly retainer',source:'Manual'}})
  await page.goto(base+'/crm/leads?q='+encodeURIComponent(name))
  const open=()=>page.getByRole('button',{name:'Change the owner of '+name,exact:true}).click()
  // Back only takes the filter away, so the drawer closes by itself.
  await page.evaluate(address=>window.next.router.push(address),page.url()+'&state=open')
  await page.waitForURL(url=>url.searchParams.has('state'))
  await open()
  await reason.fill('Balance the work')
  await page.evaluate(()=>history.back())
  await answer(page,'Leave without saving')
  await page.waitForURL(url=>!url.searchParams.has('state'))
  await closed(page)
  await open()
  await reason.fill('Balance the work')
  await beside(page)
  await answer(page,'Keep editing')
  assert.equal(await reason.inputValue(),'Balance the work')
  await beside(page)
  await answer(page,'Leave without saving')
  await closed(page)

  await open()
  assert.equal(await reason.inputValue(),'')
  // Only somebody who takes leads can get one.
  const now=await person.innerText(), {members}=await owner.rpc('crm_settings'), next=members.find(({name,code})=>code==='sales_agent' && name!==now).name
  await person.click()
  await page.getByRole('option',{name:next,exact:true}).click()
  await reason.fill('Balance the work')
  // While it is being saved nothing is asked. The drawer waits and closes with the answer.
  let send
  await page.route('**/crm/leads**',async route=>{ if (route.request().method()==='POST') await new Promise(done=>{ send=done });await route.fallback() })
  await form.getByRole('button',{name:'Assign',exact:true}).click()
  await form.getByRole('button',{name:'Saving…'}).waitFor()
  await beside(page)
  await page.waitForTimeout(300)
  assert.equal(await question(page).count(),0)
  assert.ok(await reason.isVisible())
  send()
  await page.locator('[data-sonner-toast]').filter({hasText:'1 lead assigned.'}).waitFor()
  await closed(page)
})

test('a phrase that is not added yet stays when another topic is chosen',async t=>{
  const page=await signIn(t,1), sheet=page.getByRole('dialog',{name:'Topics and labels'}), field=sheet.getByLabel('New phrase'), phrase=unique('night market')
  const choose=async which=>{
    await sheet.getByRole('combobox',{name:'Topic',exact:true}).click()
    await page.getByRole('option')[which]().click()
  }
  await page.goto(base+'/listening/signals')
  await page.getByRole('button',{name:'Topics and labels',exact:true}).or(page.getByRole('link',{name:'Topics and labels',exact:true})).first().click()
  await choose('first')
  await field.fill(phrase)
  await choose('last')
  assert.equal(await field.inputValue(),phrase)
  await sheet.getByRole('button',{name:'Add phrase',exact:true}).click()
  await sheet.getByText('Phrase added',{exact:true}).waitFor()
  // An edit belongs to its topic.
  await sheet.getByRole('button',{name:'Edit phrase '+phrase,exact:true}).click()
  await choose('first')
  assert.equal(await field.inputValue(),'')
  await choose('last')
  await sheet.getByRole('button',{name:'Delete phrase '+phrase,exact:true}).click()
  await page.getByRole('alertdialog').getByRole('button',{name:'Delete',exact:true}).click()
  await sheet.getByText('Phrase deleted',{exact:true}).waitFor()
})
