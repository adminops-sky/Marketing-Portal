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

  // One answer to Back counts once. Only the query changes here, so the drawer stays and asks again the next time.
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
  if (!await field.isVisible()) await open()
  await field.fill(title+' again')
  await page.evaluate(()=>history.back())
  await answer(page,'Keep editing')
  assert.ok(page.url().includes('mine=1'))

  // A task that was not saved keeps its text and still asks. A saved one asks nothing.
  await field.fill(title)
  await pick(page,'Project')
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
  await beside(page)
  await answer(page,'Leave without saving')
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
    const sums=listing.deals.totals.filter(row=>row.amount>0)
    assert.ok(sums.length,'person '+n+' has deals with an amount')
    const answer=await page.goto(base+'/crm/deals'), text=await answer.text()
    const stages=page.getByRole('navigation',{name:'Deal stages'})
    await stages.getByRole('link',{name:/^All deals/}).waitFor()
    assert.equal(/EGP/.test(await stages.innerText()),sees,'person '+n)
    // Also not in the data for the scripts of the page. One deal can have the amount of its whole stage, so only bigger sums count.
    const single=new Set(listing.deals.rows.map(row=>row.amount)), hidden=sums.filter(row=>!single.has(row.amount))
    if (!sees) for (const {amount} of hidden) assert.ok(!text.includes('"amount\\":'+amount) && !text.includes('"amount":'+amount),'the sum '+amount+' is not sent')
    // The amount of one deal stays, because a win needs it.
    await page.getByRole('table',{name:'Deals'}).getByText(/^EGP /).first().waitFor()
    await page.goto(base+'/crm/deals?as=board')
    const board=page.getByRole('region',{name:'Deal stages'})
    await board.getByRole('article').getByText(/^EGP /).first().waitFor()
    assert.equal(/EGP/.test((await board.locator('section > p:first-child').allInnerTexts()).join('')),sees,'the board of person '+n)
  }
})
