// Market Intelligence against the database of the test site. Posts arrive through the functions of the worker, and searches get the invented answers of tests/local/providers.mjs.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { demoApi, demoId, demoPage as signIn, demoWorker, demoWorkspace, fits } from './supabase-fixture.mjs'

const base='/w/'+demoWorkspace, market=base+'/listening/', tasks=base+'/operations/tasks', at=client=>base+'/operations/accounts?account='+client
const person=n=>demoId('person',1,n), unique=text=>text+' '+randomUUID().slice(0,8)
// A person may start 12 collections in a minute. The owner changes and searches a lot, so an admin collects.
const owner=await demoApi(1), admin=await demoApi(2)
const named=async (table,name)=>(await owner.rows(table+'?select=id&name=eq.'+encodeURIComponent(name)))[0].id
/** `people` are assigned by hand. Without them and a manager only Owners, Admins and the MD open the client. */
async function addClient(name,{manager,people=[]}={}) {
  const client=await owner.rpc('save_client',{client:null,seen:null,change:{group:'ext',name,...(manager && {manager:person(manager)})}})
  for (const n of people) await owner.rpc('set_time_account_assignment',{account:client,member:person(n),is_assigned:true})
  return client
}
async function addProject(client,name=unique('Project')) {
  await owner.insert('projects',{name,brand:'',description:'',client_id:client})
  return named('projects',name)
}
/** The client's own page, if `change` says nothing else. */
async function addSource(project,change) {
  const name=unique('Page')
  await owner.insert('sources',{project_id:project,name,platform:'instagram',reference:randomUUID().replaceAll('-',''),provider:'creatorcrawl',listening_purpose:'owned',brand_name:'Brand',...change})
  return {id:await named('sources',name),name}
}
const post=(content,more)=>({external_id:randomUUID(),content,search_text:content.toLowerCase(),url:'https://www.instagram.com/p/'+randomUUID().slice(0,8)+'/',published_at:new Date(Date.now()-3600000).toISOString(),
  sentiment:'neutral',topic:'other',segment:'unassigned',summary:'Short',classification_method:'gemini-flash',...more})
const complaint=(content,more)=>post(content,{sentiment:'negative',topic:'service',alert_type:'complaint',...more})
/** An admin approves the source, and the worker saves the first page from the provider. */
async function collect({id},posts) {
  const [{run_id:rid}]=await admin.rpc('save_source_review',{sid:id,decision:'approved',rights:'Invented records'})
  assert.equal((await demoWorker('claim_web_collection_page',{wid:demoWorkspace,target_id:rid})).length,1,'the worker gets the run')
  assert.equal(await demoWorker('finish_collection_page',{rid,result:'complete',charged:1,evidence:posts,continuation:null}),posts.length)
}
/** A client whose own page brought these posts. */
async function follow(name,people,posts) {
  const client=await addClient(name,people), project=await addProject(client)
  await collect(await addSource(project),posts)
  return {client,project}
}
const choose=async (page,scope,field,option)=>{
  await scope.getByRole('combobox',{name:field,exact:true}).click()
  await page.getByRole('option',{name:option,exact:true}).click()
}
/** The page itself. While it arrives, a hidden copy of its parts can stand outside of this. */
const content=page=>page.getByLabel('Workspace content')
const matching=(page,count)=>content(page).getByText(count+(count===1 ? ' matching signal' : ' matching signals'),{exact:true}).waitFor()
const missing=page=>page.getByRole('heading',{level:1,name:'Page unavailable'}).waitFor()
const row=(page,text)=>page.getByRole('article').filter({hasText:text})
/** Chooses a review status in a row or on the page of a post. */
async function review(page,scope,status) {
  await scope.getByRole('button',{name:/^Pending\. Change the status of /}).click()
  await page.getByRole('menuitem',{name:status,exact:true}).click()
}

test('a source belongs to a client: the project decides, and a role decides who adds one',async t=>{
  const name=unique('Sources'), empty=unique('Without project'), second=unique('Second project'), word='شقق القاهرة '+randomUUID().slice(0,8)
  const client=await addClient(name,{manager:6,people:[5]})
  await addClient(empty,{manager:6})
  await addProject(client)
  const project=await addProject(client,second)

  const open=async page=>{
    const form=content(page).locator('details').filter({hasText:'Add source'}).first()
    await page.goto(market+'sources')
    await form.locator('summary').click()
    return form
  }
  const page=await signIn(t,6), form=await open(page), save=form.getByRole('button',{name:'Add source'}), search=form.getByLabel('Search word')
  const add=async reference=>{
    await choose(page,form,'Client',name)
    await choose(page,form,'Project',second)
    await choose(page,form,'Purpose','Market: groups and words')
    await choose(page,form,'Platform','TikTok search')
    await search.fill(reference)
    await form.getByLabel('Source name',{exact:true}).fill(word)
    await save.click()
  }
  await choose(page,form,'Client',empty)
  await form.getByText(empty+' has no project yet. Add one first.',{exact:true}).waitFor()
  assert.equal(await form.getByRole('link',{name:'Add one first'}).getAttribute('href'),base+'/operations/projects')
  assert.equal(await save.count(),0)
  await add('@someone')
  assert.ok(await search.evaluate(input=>input.validity.patternMismatch))
  // The server refuses it too, for whoever goes around the browser.
  await search.evaluate(input=>input.removeAttribute('pattern'))
  await save.click()
  await form.getByText('Enter a search word of 2 to 80 letters, without the @ sign.',{exact:true}).waitFor()
  assert.deepEqual(await owner.rows('sources?select=id&name=eq.'+encodeURIComponent(word)),[])
  // A refused form keeps every answer, so only the wrong one is typed again.
  assert.equal(await form.getByLabel('Source name',{exact:true}).inputValue(),word)
  await search.fill(word)
  await save.click()
  await page.waitForURL(url=>url.searchParams.get('notice')==='saved')
  const card=row(page,word)
  await card.getByText('Client '+name+' · Market: groups and words',{exact:true}).waitFor()
  await card.getByText('review required',{exact:true}).waitFor()
  assert.deepEqual(await owner.rows('sources?select=project_id,time_account_id,platform,reference,provider&name=eq.'+encodeURIComponent(word)),
    [{project_id:project,time_account_id:client,platform:'tiktok_search',reference:word,provider:'creatorcrawl'}])

  // A department head, for a client they work for. The own page of a client is the first choice.
  const head=await signIn(t,5), page5=unique('Page of the head'), fields=await open(head)
  await choose(head,fields,'Client',name)
  await choose(head,fields,'Project',second)
  await fields.getByLabel('Brand name').fill('Brand')
  const reference=fields.getByLabel('Public handle, Page reference or numeric group ID')
  await reference.fill('https://www.instagram.com/somepage')
  await fields.getByLabel('Source name',{exact:true}).fill(page5)
  await fields.getByRole('button',{name:'Add source'}).click()
  await fields.getByText('Enter the handle from the link of the page or profile, such as somepage, not the whole link. Only English letters, numbers, dots and underscores.',{exact:true}).waitFor()
  assert.equal(await fields.getByLabel('Brand name').inputValue(),'Brand')
  await reference.fill(randomUUID().replaceAll('-',''))
  await fields.getByRole('button',{name:'Add source'}).click()
  await head.waitForURL(url=>url.searchParams.get('notice')==='saved')
  await row(head,page5).getByText('Client '+name+' · Client’s own page or name',{exact:true}).waitFor()

  // The account manager of a client reads its sources, but a member adds none.
  const theirs=await addClient(unique('Member'),{manager:12}), work=await addProject(theirs), member=await signIn(t,12)
  const {name:shown}=await addSource(work)
  await member.goto(market+'sources')
  await row(member,shown).waitFor()
  assert.equal(await member.getByText('Add source').count(),0)
  await assert.rejects((await demoApi(12)).insert('sources',{project_id:work,name:'Mine',platform:'instagram',reference:'mine',provider:'creatorcrawl',listening_purpose:'owned',brand_name:'Brand'}),/42501/)
})

test('an account manager with the role Member hears of complaints and reviews them, and a colleague without the client learns nothing',async t=>{
  const name=unique('Complaints'), text=unique('The lift is broken'), theirs=unique('Client of the colleague'), colleague=await demoApi(8)
  await follow(theirs,{people:[8]},[complaint('Not for person 12')])
  const counted=async ()=>(await colleague.rpc('listening_breakdown')).reduce((sum,{records})=>sum+records,0), before=await counted()
  const {client}=await follow(name,{manager:12},[complaint(text+' one'),complaint(text+' two'),post(text+' three',{sentiment:'inquiry'})])

  const page=await signIn(t,12), heading=content(page).locator('.page-heading'), totals=page.getByRole('region',{name:'Totals'})
  await page.goto(at(client))
  await heading.getByText('New complaint, not reviewed yet',{exact:true}).waitFor()
  await totals.getByRole('link',{name:'2 complaints to review'}).waitFor()
  await page.getByRole('button',{name:/^Notifications/}).click()
  // One notice for two complaints.
  const notice=page.getByRole('list',{name:'Latest notifications'}).getByRole('link',{name:'New complaints about '+name})
  await notice.first().waitFor()
  assert.equal(await notice.count(),1)
  await notice.click()
  await page.waitForURL(url=>url.pathname===market+'signals' && url.searchParams.get('client')===client && url.searchParams.get('flag')==='waiting')
  await matching(page,2)
  await review(page,row(page,text+' one'),'Reviewed')
  await matching(page,1)
  await row(page,text+' one').waitFor({state:'detached'})

  await page.goto(at(client)+'&tab=feedback')
  await totals.getByRole('link',{name:'1 complaint to review'}).waitFor()
  await review(page,row(page,text+' two'),'Resolved')
  await heading.getByText('New complaint, not reviewed yet',{exact:true}).waitFor({state:'detached'})
  await heading.getByText('Good',{exact:true}).waitFor()
  assert.equal(await totals.getByRole('link',{name:/to review$/}).count(),0)

  // Person 8 has Market Intelligence and other clients.
  const other=await signIn(t,8), [{id}]=await owner.rows('signals?select=id&content=eq.'+encodeURIComponent(text+' one'))
  await other.goto(base)
  await other.getByRole('button',{name:/^Notifications/}).click()
  await other.getByRole('list',{name:'Latest notifications'}).getByRole('link',{name:'New complaints about '+theirs}).waitFor()
  assert.equal(await other.getByRole('list',{name:'Latest notifications'}).getByText(name).count(),0)
  await other.goto(market+'signals?client='+client)
  await matching(other,0)
  await other.goto(market+'signals?id='+id)
  await content(other).getByText('This signal is no longer here',{exact:true}).waitFor()
  await other.goto(at(client))
  await missing(other)
  for (const address of [base,base+'/notifications',base+'/operations/accounts?size=100',market.slice(0,-1),market+'signals?order=recent&size=100',market+'sources?size=100',market+'watch']) {
    const answer=await other.request.get(address), html=await answer.text()
    assert.equal(answer.status(),200,address)
    assert.ok(!html.includes(name) && !html.includes(text),address)
  }
  assert.equal(await counted(),before)
  await assert.rejects(colleague.rpc('client_page',{client}),/42501/)
})

test('each number of the client page opens a list with the same count',async t=>{
  const buy={sentiment:'inquiry',segment:'purchase intent',topic:'price'}, page=await signIn(t,6), text=unique('Number')
  const {client,project}=await follow(unique('Numbers'),{manager:6},[post(text+' 1',buy),post(text+' 2',buy),post(text+' 3',{sentiment:'inquiry'}),post(text+' 4'),complaint(text+' 5'),
    // Too old for an alert, so it does not wait for a review.
    complaint(text+' 6',{published_at:new Date(Date.now()-20*86400000).toISOString()})])
  // What strangers write in a group is a post of the client, but not a complaint to review. A competitor's posts are neither.
  await collect(await addSource(project,{platform:'facebook_group',reference:String(Date.now()),listening_purpose:'community',brand_name:''}),[complaint(text+' 7')])
  await collect(await addSource(project,{listening_purpose:'competitor'}),[complaint(text+' 8'),post(text+' 9',buy)])

  await page.goto(at(client))
  await page.getByRole('region',{name:'Totals'}).getByRole('link',{name:'New posts 7',exact:true}).click()
  await page.waitForURL(url=>url.searchParams.get('tab')==='feedback')
  await page.getByRole('navigation',{name:'Post pages'}).getByText('Showing 1 - 7 of 7',{exact:true}).waitFor()
  for (const [link,count] of [['Posts 7',7],['Questions 3',3],['People who want to buy 2',2],['Complaints to review 1',1]]) {
    await page.goto(at(client)+'&tab=feedback')
    await page.getByRole('region',{name:'Feedback numbers'}).getByRole('link',{name:link,exact:true}).click()
    await page.waitForURL(url=>url.pathname===market+'signals')
    await matching(page,count)
  }
})

test('each number of the Listening overview opens a list with the same count',async t=>{
  const {project}=await follow(unique('Overview'),{manager:12},[post('A',{sentiment:'inquiry',topic:'price'}),post('B',{topic:'price'}),complaint('C')])
  // Posts of a competitor are in no list of the overview, so they must not count either.
  await collect(await addSource(project,{listening_purpose:'competitor'}),[complaint('D')])
  const page=await signIn(t,12), overview=market.slice(0,-1), number=text=>Number(text.match(/[\d,]+/)[0].replace(',',''))
  await page.goto(overview)
  const tile=content(page).getByRole('link',{name:/collected in the last 30 days/}), rows=content(page).locator('section').filter({has:page.getByRole('heading',{name:/^(Topic clusters|Sentiment)$/})}).getByRole('listitem').getByRole('link')
  const links=[[await tile.getAttribute('href'),number(await tile.innerText())]]
  for (const link of await rows.all()) links.push([await link.getAttribute('href'),number(await link.innerText())])
  assert.ok(links.length>=5,'the tile, and two rows or more in each panel')
  for (const [address,count] of links) {
    await page.goto(address)
    await matching(page,count)
  }
})

test('a post becomes a task: filled in and saved once, with the link only for who may have it',async t=>{
  const name=unique('Task client'), text=unique('Nobody calls back'), title='Answer a complaint '+unique('task'), bad=complaint(text)
  const {client}=await follow(name,{manager:9,people:[6]},[bad])
  const [{id}]=await owner.rows('signals?select=id&content=eq.'+encodeURIComponent(text))
  const page=await signIn(t,6), form=page.getByRole('dialog',{name:'Add task'})
  await page.goto(market+'signals?client='+client)
  await row(page,text).getByRole('link',{name:/^Create task for /}).click()
  await form.waitFor()
  const field=form.getByLabel('Task title')
  assert.equal(await field.inputValue(),'Answer a complaint')
  await form.getByRole('combobox',{name:'Priority'}).filter({hasText:'High'}).waitFor()
  assert.equal(await form.getByLabel('Assignee',{exact:true}).inputValue(),(await owner.rows('workspace_members?select=display_name&workspace_id=eq.'+demoWorkspace+'&user_id=eq.'+person(9)))[0].display_name)
  await form.getByText(text,{exact:true}).waitFor()
  await field.fill(title)
  await form.getByRole('button',{name:'Add task'}).click()
  await page.getByText('Task added.',{exact:true}).waitFor()
  await page.waitForURL(url=>url.pathname===tasks && !url.searchParams.has('create'))
  await form.waitFor({state:'hidden'})
  const made=await owner.rows('tasks?select=id,signal_id,assignee,priority&title=eq.'+encodeURIComponent(title))
  assert.deepEqual(made,[{id:made[0].id,signal_id:id,assignee:person(9),priority:'high'}])
  await page.goto(market+'signals?id='+id)
  const facts=page.getByRole('complementary',{name:'Signal details'})
  await facts.getByRole('button',{name:/^Investigate\. Change the status of /}).waitFor()
  await facts.getByText(name,{exact:true}).waitFor()
  assert.equal(await facts.getByRole('link',{name:'Task: '+title}).getAttribute('href'),tasks+'?task='+made[0].id)

  const list=tasks+'?q='+encodeURIComponent(title), open='Open the post'
  const assignee=await signIn(t,9)
  await assignee.goto(list)
  assert.equal(await assignee.getByRole('link',{name:open}).getAttribute('href'),bad.url)
  await assignee.getByRole('link',{name:title,exact:true}).click()
  await assignee.getByRole('heading',{level:1,name:title}).waitFor()
  assert.equal(await assignee.getByRole('complementary',{name:'Task details'}).getByRole('link',{name:open}).getAttribute('href'),bad.url)

  // The team lead reads the task of the department without working for the client. The Viewer is in another department.
  const lead=await signIn(t,7)
  await lead.goto(list)
  await lead.getByRole('link',{name:title,exact:true}).click()
  await lead.getByRole('heading',{level:1,name:title}).waitFor()
  for (const address of [list,tasks+'?task='+made[0].id]) {
    const html=await (await lead.request.get(address)).text()
    assert.ok(html.includes(title),address)
    for (const hidden of [open,bad.url,name,text]) assert.ok(!html.includes(hidden),hidden+' at '+address)
  }
  const viewer=await signIn(t,11)
  await viewer.goto(list)
  await viewer.getByText('Follow the tasks of your department.').waitFor()
  assert.equal(await viewer.getByRole('link',{name:title,exact:true}).count(),0)
})

test('a business found by its ads becomes a lead once, and only some people may search',async t=>{
  const word=unique('restaurants'), corner='https://www.facebook.com/990000000000001'
  // The account manager of a client gets Market Intelligence. As a sales agent of West, person 9 does not see the leads of East.
  await addClient(unique('Seller'),{manager:9})
  const opens=async n=>{
    const page=await signIn(t,n), asked=[]
    page.on('request',request=>asked.push(request.url()))
    await page.goto(market+'sources')
    await page.getByRole('link',{name:'Find businesses',exact:true}).click()
    await page.getByRole('heading',{level:1,name:'Find businesses'}).waitFor()
    const field=page.getByLabel('Market word'), found=page.getByRole('region',{name:'Businesses found'})
    return {page,asked,found,business:name=>found.getByRole('listitem').filter({has:page.getByRole('heading',{name,exact:true})}),
      search:async word=>{ await field.fill(word);await page.getByRole('button',{name:'Search, 1 credit'}).click() }}
  }
  const one=await opens(1), bakery=one.business('Corner Bakery')
  await one.page.getByText('Type a market word',{exact:true}).waitFor()
  for (const [problem,text] of [['refused','ScrapeCreators refused the key. Ask an Owner or Admin to check it.'],['no credits','ScrapeCreators has no credits left. An Owner or Admin must buy more.'],
    ['pause','ScrapeCreators asked for a pause. Try again in a minute.'],['broken','ScrapeCreators did not answer. The search may have used a credit.']]) {
    await one.search(problem)
    await one.page.getByRole('alert').getByText(text,{exact:true}).waitFor()
    assert.equal(await one.page.getByLabel('Market word').inputValue(),problem)
  }
  await one.search('nothing')
  await one.found.getByText('No active ads for this word in Egypt',{exact:true}).waitFor()

  await one.search(word)
  await one.found.getByText('4 businesses from 6 ads',{exact:true}).waitFor()
  await bakery.getByText(/^3 ads, running since /).waitFor()
  assert.equal(await bakery.getByRole('link',{name:'Open page of Corner Bakery'}).getAttribute('href'),corner)
  await one.page.getByRole('button',{name:'More results, 1 credit'}).click()
  await one.found.getByText('5 businesses from 8 ads',{exact:true}).waitFor()
  await one.found.getByText('No more businesses for this word.',{exact:true}).waitFor()
  await bakery.getByText(/^4 ads, running since /).waitFor()
  // A person and a deleted page were in the answer of the provider.
  assert.equal(await one.found.getByText(/A person who cooks|Closed Diner/).count(),0)
  await bakery.getByRole('button',{name:'Add as lead, Corner Bakery'}).click()
  await bakery.getByText('Added, open lead',{exact:true}).waitFor()
  const lead=await bakery.getByRole('link',{name:'open lead'}).getAttribute('href')
  assert.equal(new URL(one.page.url()).search,'')
  assert.ok(!one.asked.some(address=>address.includes(word.slice(-8))),'the word is in no address')

  await one.page.goto(lead)
  const record=one.page.getByRole('dialog').filter({hasText:'Corner Bakery'})
  await record.getByRole('tab',{name:'Details'}).click()
  await record.getByText(word,{exact:true}).first().waitFor()
  assert.equal(await record.getByRole('link',{name:'Open page'}).first().getAttribute('href'),corner)

  for (const [n,sees] of [[6,true],[9,false]]) {
    const {found,business,search}=await opens(n), again=business('Corner Bakery')
    await search(word)
    await found.getByText('4 businesses from 6 ads',{exact:true}).waitFor()
    await again.getByText(sees ? 'Already a lead, open it' : 'Already a lead',{exact:true}).waitFor()
    assert.deepEqual(await again.getByRole('link',{name:'open it'}).evaluateAll(links=>links.map(link=>link.getAttribute('href'))),sees ? [lead] : [])
    assert.equal(await again.getByRole('button').count(),0)
  }
  // The managing director reads Market Intelligence but adds no lead. The head of Digital has no role in the CRM.
  for (const n of [4,5]) {
    const page=await signIn(t,n)
    await page.goto(market+'sources')
    await page.getByRole('link',{name:'Signals',exact:true}).first().waitFor()
    assert.equal(await page.getByRole('link',{name:'Find businesses'}).count(),0)
    assert.equal((await page.goto(market+'businesses')).status(),404)
    await missing(page)
  }
})

test('the setup of Find businesses keeps your own words in the browser, and AI suggests more',async t=>{
  const drawer=page=>page.getByRole('dialog',{name:'Set up Find businesses'}), mine=page=>page.getByRole('group',{name:'Your words'}).getByRole('button')
  const ask=async (page,about)=>{
    await page.goto(market+'businesses')
    await page.getByRole('button',{name:'Set up',exact:true}).click()
    const suggest=drawer(page).getByRole('button',{name:'Suggest words with AI'})
    assert.ok(await suggest.isDisabled(),'AI needs a description first')
    await drawer(page).getByLabel('Businesses you look for').fill(about)
    await suggest.click()
  }
  // Nobody saved an AI key yet. Only a person who can save one gets the way there.
  const lead=await signIn(t,6), page=await signIn(t,1)
  await ask(lead,'Family restaurants that deliver')
  await drawer(lead).getByRole('alert').getByText('Ask an Owner or Admin to save an AI key.',{exact:true}).waitFor()
  assert.equal(await drawer(lead).getByRole('alert').getByRole('link').count(),0)
  await ask(page,'Family restaurants that deliver')
  assert.equal(await drawer(page).getByRole('link',{name:'Open Integrations'}).getAttribute('href'),base+'/settings/integrations?setup=ai')

  await admin.rpc('save_workspace_credential',{wid:demoWorkspace,provider_name:'gemini',app_identifier:null,secret_value:'invented-key'})
  t.after(()=>admin.rpc('remove_workspace_credential',{wid:demoWorkspace,provider_name:'gemini'}))
  await drawer(page).getByRole('button',{name:'Suggest words with AI'}).click()
  // What a person does while the AI thinks stays.
  const about='Family restaurants that deliver, also in Giza', add=async word=>{
    await drawer(page).getByLabel('Add a word').fill(word)
    await drawer(page).getByRole('button',{name:'Add',exact:true}).click()
  }
  await drawer(page).getByRole('button',{name:'Asking'}).waitFor()
  await drawer(page).getByLabel('Businesses you look for').fill(about)
  await add('catering')
  await drawer(page).getByText('4 words added. Remove the ones you do not want.',{exact:true}).waitFor()
  await drawer(page).getByRole('button',{name:'Remove family meals'}).click()
  await add('Free Delivery')
  await add('  ')
  assert.equal(await drawer(page).getByLabel('Businesses you look for').inputValue(),about)
  const words=['catering','توصيل مجاني','مطعم عائلي','free delivery'], sent=[]
  // A word that is typed but not added waits in the field.
  await drawer(page).getByLabel('Add a word').fill('bakery')
  await page.mouse.click(5,400)
  await drawer(page).waitFor({state:'hidden'})
  assert.deepEqual(await mine(page).allInnerTexts(),words)
  await page.getByRole('button',{name:'Set up',exact:true}).click()
  assert.equal(await drawer(page).getByLabel('Add a word').inputValue(),'bakery')
  await page.keyboard.press('Escape')
  await drawer(page).waitFor({state:'hidden'})
  // A word fills the field and waits, because a search costs a credit.
  page.on('request',request=>request.method()==='POST' && request.postData()?.includes('free delivery') && sent.push(request.url()))
  await mine(page).filter({hasText:'free delivery'}).click()
  assert.equal(await page.getByLabel('Market word').inputValue(),'free delivery')
  await page.reload()
  await mine(page).first().waitFor()
  assert.deepEqual(await mine(page).allInnerTexts(),words)
  assert.deepEqual(sent,[])
  // The next person on the same computer starts with their own setup.
  await lead.evaluate(saved=>saved.forEach(([key,value])=>localStorage.setItem(key,value)),await page.evaluate(()=>Object.entries(localStorage)))
  await lead.reload()
  await lead.getByRole('button',{name:'Set up',exact:true}).click()
  await drawer(lead).getByText('No words yet. Add your own, or let AI suggest some.',{exact:true}).waitFor()
  assert.equal(await drawer(lead).getByLabel('Businesses you look for').inputValue(),'Family restaurants that deliver')
})

test('Deep search reads page after page over your words and countries, up to a limit, and keeps what it found',async t=>{
  const page=await signIn(t,1), drawer=page.getByRole('dialog',{name:'Set up Find businesses'}), panel=page.getByRole('region',{name:'Deep search'}), found=page.getByRole('region',{name:'Businesses found'})
  const says=text=>panel.getByRole('status').getByText(text,{exact:true}).waitFor(), countries=()=>drawer.getByRole('button',{name:/^Remove /}).evaluateAll(list=>list.map(button=>button.getAttribute('aria-label')))
  await page.goto(market+'businesses')
  await page.getByRole('button',{name:'Set up',exact:true}).click()
  await drawer.getByRole('button',{name:'Remove Egypt'}).waitFor()
  assert.deepEqual(await countries(),['Remove Egypt','Remove Saudi Arabia','Remove United Arab Emirates'])
  await choose(page,drawer,'Add a country','Kuwait')
  for (const name of ['Saudi Arabia','United Arab Emirates']) await drawer.getByRole('button',{name:'Remove '+name}).click()
  assert.deepEqual(await countries(),['Remove Egypt','Remove Kuwait'])
  for (const word of ['cafes','bakery']) {
    await drawer.getByLabel('Add a word').fill(word)
    await drawer.getByRole('button',{name:'Add',exact:true}).click()
  }
  await page.keyboard.press('Escape')
  await drawer.waitFor({state:'hidden'})
  await page.reload()
  await page.getByRole('group',{name:'Your words'}).getByRole('button',{name:'bakery'}).waitFor()
  await page.getByRole('combobox',{name:'Country',exact:true}).click()
  await page.getByRole('option',{name:'Kuwait'}).waitFor()
  assert.deepEqual(await page.getByRole('option').allInnerTexts(),['Egypt','Kuwait','All countries'])
  await page.keyboard.press('Escape')

  // Two words in two countries are four lists of two pages. All of them find the same businesses and ads.
  await page.getByRole('checkbox',{name:'Deep search'}).check()
  await choose(page,page,'Words','All my words (2)')
  await choose(page,page,'Countries','All my countries (2)')
  assert.ok(await page.getByLabel('Market word').isDisabled())
  const most=page.getByLabel('Credits to use at most')
  assert.equal(await most.inputValue(),'50')
  await most.fill('5')
  await page.getByRole('button',{name:'Search, up to 5 credits'}).click()
  await says('Read 5 of about 8 pages, 5 credits used. This run used its credits.')
  await found.getByText('5 businesses from 8 ads',{exact:true}).waitFor()
  assert.match(await found.getByRole('link',{name:'See ads of Corner Bakery'}).getAttribute('href'),/country=EG&/)
  await panel.getByRole('button',{name:'Continue, up to 5 credits'}).click()
  await says('Read 8 pages, 8 credits used.')
  await found.getByText('No more businesses for this search.',{exact:true}).waitFor()
  await found.getByText('5 businesses from 8 ads',{exact:true}).waitFor()
  assert.equal(await panel.getByRole('button').count(),0)

  // An error ends the run and keeps the place. The page that failed is asked for again only when a person goes on.
  await choose(page,page,'Words','This word')
  await choose(page,page,'Countries','This country')
  const word=page.getByLabel('Market word'), start=page.getByRole('button',{name:'Search, up to 5 credits'})
  await word.fill('breaks later')
  await start.click()
  await says('Read 1 of about 2 pages, 2 credits used.')
  await panel.getByRole('alert').getByText('ScrapeCreators did not answer. The search may have used a credit.',{exact:true}).waitFor()
  await found.getByText('4 businesses from 6 ads',{exact:true}).waitFor()
  await panel.getByRole('button',{name:'Continue, up to 5 credits'}).click()
  await says('Read 1 of about 2 pages, 3 credits used.')
  await found.getByText('4 businesses from 6 ads',{exact:true}).waitFor()

  await word.fill('slow')
  await start.click()
  await panel.getByText(/^Read \d of about \d pages, \d credits? used\. Keep this page open\.$/).waitFor()
  await panel.getByRole('button',{name:'Stop',exact:true}).click()
  await panel.getByText(/^Read \d of about \d pages, \d credits used\. Stopped\.$/).waitFor()
  await panel.getByRole('button',{name:'Continue, up to 5 credits'}).waitFor()

  // Without Deep search one press reads one page. A list that is too long says where it ends.
  await page.getByRole('checkbox',{name:'Deep search'}).uncheck()
  await word.fill('too long')
  await page.getByRole('button',{name:'Search, 1 credit'}).click()
  await found.getByText('A search ends near 1,500 ads for one word in one country. Another word or country finds more.',{exact:true}).waitFor()
  assert.equal(await panel.count(),0)
  assert.equal(await page.getByRole('button',{name:/^(More results|Continue)/}).count(),0)
})

test('dismissing an alert on Crisis watch closes it for one client only',async t=>{
  // Dismissing reaches back in time, so the alert that has to stay is the older one.
  const [stays,goes]=[unique('First alert'),unique('Second alert')], clients=[]
  for (const name of [stays,goes]) clients.push((await follow(name,{},[complaint(unique('Late again'))])).client)
  const page=await signIn(t,1), alert=name=>page.getByRole('table',{name:'Crisis alerts',exact:true}).getByRole('row').filter({hasText:name})
  await page.goto(market+'watch')
  await alert(stays).waitFor()
  await alert(goes).getByRole('button',{name:'Dismiss complaint alert for '+goes+', service'}).click()
  const ask=page.getByRole('alertdialog')
  await ask.getByText('This closes the alert of '+goes+' only.').waitFor()
  await ask.getByRole('button',{name:'Dismiss alert'}).click()
  await alert(goes).waitFor({state:'detached'})
  await alert(stays).waitFor()
  assert.deepEqual((await owner.rpc('listening_flags')).filter(flag=>clients.includes(flag.client_id)).map(flag=>flag.client_name),[stays])
  await page.goto(market+'watch?client='+clients[1])
  await content(page).getByText('No unresolved alerts for this client',{exact:true}).waitFor()
})

test('Find businesses, Signals and the Feedback tab fit a phone, with every control in reach',async t=>{
  const name='مجموعة الساحل للاستثمار العقاري والتطوير '+unique('Mediterranean hospitality and residences')
  const {client}=await follow(name,{},[complaint('https://example.test/'+'long-address-'.repeat(12)),post('كلام طويل '.repeat(60),{sentiment:'inquiry',segment:'purchase intent'})])
  const page=await signIn(t,3,{width:375})
  /** A control that is off the screen, or under something else, after it was scrolled into view. */
  const usable=async what=>{
    await fits(page,what)
    assert.deepEqual(await page.evaluate(()=>[...document.querySelectorAll('main :is(a[href],button,input,textarea,summary,[role=combobox])')].flatMap(node=>{
      if (!node.checkVisibility({visibilityProperty:true,opacityProperty:true}) || node.closest('[aria-hidden=true]') || node.type==='hidden') return []
      node.scrollIntoView({block:'center',inline:'nearest'})
      const {left,right,top,bottom}=node.getClientRects()[0], hit=document.elementFromPoint((left+right)/2,(top+bottom)/2)
      return right-left<2 || (left>=0 && right<=innerWidth && hit && (node.contains(hit) || hit.contains(node))) ? [] : [node.outerHTML.slice(0,160)]
    })),[],what)
  }
  await page.goto(market+'businesses')
  await page.getByLabel('Market word').fill('cafes')
  await page.getByRole('button',{name:'Search, 1 credit'}).click()
  await page.getByText('4 businesses from 6 ads',{exact:true}).waitFor()
  await usable('Find businesses')
  await page.getByRole('checkbox',{name:'Deep search'}).check()
  await page.getByLabel('Credits to use at most').fill('1')
  await page.getByRole('button',{name:'Search, up to 1 credit'}).click()
  await page.getByRole('button',{name:'Continue, up to 1 credit'}).waitFor()
  for (const width of [375,320]) {
    await page.setViewportSize({width,height:900})
    await usable('Deep search at '+width)
  }
  await page.getByRole('button',{name:'Set up',exact:true}).click()
  await page.getByRole('dialog',{name:'Set up Find businesses'}).getByRole('combobox',{name:'Add a country'}).waitFor()
  await fits(page,'the setup')
  await page.setViewportSize({width:375,height:900})
  await page.goto(market+'signals?client='+client+'&period=30d')
  await matching(page,2)
  await usable('Signals')
  await page.goto(at(client)+'&tab=feedback')
  await page.getByRole('navigation',{name:'Post pages'}).getByText('Showing 1 - 2 of 2',{exact:true}).waitFor()
  await usable('the Feedback tab')
})

test('a report says that its period is too long and keeps its answers',async t=>{
  const page=await signIn(t,1), name=unique('Winter'), form=page.locator('form').filter({has:page.getByLabel('Report name')}), last=form.getByLabel('To date, inclusive',{exact:true})
  await page.goto(market+'reports')
  const head=content(page).getByText('Create report',{exact:true}), save=form.getByRole('button',{name:'Save snapshot'})
  await head.waitFor()
  if (!await form.isVisible()) await head.click()
  await form.getByLabel('Report name').fill(name)
  await form.getByLabel('From date',{exact:true}).fill('2026-01-01')
  await last.fill('2026-04-30')
  await save.click()
  await form.getByText('A report covers 1 to 93 days. Check both dates.',{exact:true}).waitFor()
  assert.equal(await form.getByLabel('Report name').inputValue(),name)
  await last.fill('2026-01-31')
  await save.click()
  await page.waitForURL(url=>url.searchParams.get('notice')==='saved')
  assert.deepEqual(await owner.rows('reports?select=period_start,period_end&title=eq.'+encodeURIComponent(name)),[{period_start:'2026-01-01',period_end:'2026-01-31'}])
})
