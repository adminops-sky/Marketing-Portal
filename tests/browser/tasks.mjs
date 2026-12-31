// Tasks against the database of the test site, so the real functions and row rules decide who adds, gives, finishes and reads one.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { demoApi, demoId, demoPage as signIn, demoSeed, demoWorkspace, fits } from './supabase-fixture.mjs'

const base='/w/'+demoWorkspace, tasks=base+'/operations/tasks', open=id=>tasks+'?task='+id, unique=text=>text+' '+randomUUID().slice(0,8)
const person=n=>demoId('person',1,n)
/** A day in Cairo, `days` from now. */
const day=days=>new Date(Date.now()+days*86400000).toLocaleDateString('en-CA',{timeZone:'Africa/Cairo'})
const owner=await demoApi(1)
/** A new task the way the website saves it. */
async function add(title,change={},n=1,company=1) {
  const api=n===1 && company===1 ? owner : await demoApi(n,company)
  await api.insert('tasks',{title,created_by:demoId('person',company,n),assignee:demoId('person',company,n),...change})
  return (await api.rows('tasks?select=id&title=eq.'+encodeURIComponent(title)))[0].id
}
const saved=async title=>(await owner.rows('tasks?select=status,assignee,lead_id,deal_id,project_id,client_account_id,campaign_id,priority,due_on,due_time&title=eq.'+encodeURIComponent(title)))[0]
const drawer=(page,name)=>page.getByRole('dialog',{name}), title=(page,name)=>page.getByRole('heading',{level:1,name,exact:true}).waitFor()
const facts=page=>page.getByRole('complementary',{name:'Task details'}), row=(page,name)=>page.getByRole('table',{name:'Task list'}).getByRole('row').filter({hasText:name})
const choose=async (page,scope,field,option)=>{
  await scope.getByRole('combobox',{name:field,exact:true}).click()
  await page.getByRole('option',{name:option,exact:true}).click()
}
const move=async (page,scope,name,status)=>{
  await scope.getByRole('button',{name:'Move task '+name}).click()
  await page.getByRole('menuitem',{name:status,exact:true}).click()
}
const moves=async (page,scope,name)=>{
  await scope.getByRole('button',{name:'Move task '+name}).click()
  await page.getByRole('menuitem').first().waitFor()
  const offered=await page.getByRole('menuitem').evaluateAll(items=>items.map(item=>item.getAttribute('aria-label')))
  await page.keyboard.press('Escape')
  return offered
}
/** The whole answer of the server, with the data for the scripts of the page. */
const html=async (page,address)=>(await page.request.get(address)).text()

test('a Member adds a task without any link, changes it and finishes it alone',async t=>{
  const name=unique('Order paper'), better=unique('Order thick paper'), page=await signIn(t,12), form=drawer(page,'Add task')
  await page.goto(tasks)
  await page.getByRole('button',{name:'Add task',exact:true}).first().click()
  await form.getByLabel('Task title').fill(name)
  assert.equal(await form.getByLabel('Assignee').count(),0,'the task is theirs, so nobody asks')
  await form.getByRole('combobox',{name:'Link task to'}).filter({hasText:'Nothing'}).waitFor()
  // A time needs a date.
  assert.ok(await form.getByLabel('Due time (optional)').isDisabled())
  await form.getByRole('button',{name:'Add task',exact:true}).click()
  await form.getByText('Task added',{exact:true}).waitFor()
  await page.keyboard.press('Escape')
  await form.waitFor({state:'detached'})
  assert.deepEqual(await saved(name),{status:'todo',assignee:person(12),lead_id:null,deal_id:null,project_id:null,client_account_id:null,campaign_id:null,priority:'normal',due_on:null,due_time:null})

  await page.goto(tasks+'?q='+encodeURIComponent(name))
  assert.equal(await row(page,name).getByText(/Client|Project/).count(),0,'no word for a link that is not there')
  await row(page,name).getByRole('link',{name,exact:true}).click()
  await title(page,name)
  await page.getByRole('button',{name:'Edit task',exact:true}).click()
  const edit=drawer(page,'Edit task')
  // The search in the address no longer finds the new title, and the page of the task stays all the same.
  assert.ok(new URL(page.url()).searchParams.has('q'))
  await edit.getByLabel('Task title').fill(better)
  await choose(page,edit,'Priority','High')
  // The owner moves the date while the form is open. The form saves only what changed in it.
  await owner.rpc('change_task',{task:new URL(page.url()).searchParams.get('task'),change:{due_on:day(9)}})
  await edit.getByRole('button',{name:'Save task',exact:true}).click()
  await edit.getByText('Task saved',{exact:true}).waitFor()
  await page.keyboard.press('Escape')
  await edit.waitFor({state:'detached'})
  await title(page,better)
  const {priority,due_on}=await saved(better)
  assert.deepEqual([priority,due_on],['high',day(9)])

  await move(page,facts(page),better,'In progress')
  await facts(page).getByText('In progress',{exact:true}).waitFor()
  assert.deepEqual(await moves(page,facts(page),better),['In review','Completed','To do','Cancelled'])
  await move(page,facts(page),better,'Completed')
  await facts(page).getByText('Completed',{exact:true}).waitFor()
  // What is finished stays as it is.
  assert.equal(await page.getByRole('button',{name:'Edit task',exact:true}).count(),0)
  assert.equal((await saved(better)).status,'done')
})

test('two people change one task at the same time, and nobody loses an answer',async t=>{
  const name=unique('Book the hall'), better=unique('Book the big hall'), id=await add(name,{description:'first line\nsecond line',due_on:day(4)},12), page=await signIn(t,12,{width:375})
  const now=async()=>(await owner.rows('tasks?select=title,description,priority,due_on,due_time&id=eq.'+id))[0], change=next=>owner.rpc('change_task',{task:id,change:next})
  await page.goto(open(id))
  await page.getByRole('button',{name:'Edit task',exact:true}).click()
  const edit=drawer(page,'Edit task'), save=async()=>{
    const answer=page.waitForResponse(response=>response.request().method()==='POST' && response.url().includes(id))
    await edit.getByRole('button',{name:'Save task',exact:true}).click()
    await answer
    await edit.getByText('Task saved',{exact:true}).waitFor()
  }
  await edit.getByLabel('Task title').fill(better)
  await change({description:'the owner wrote this\non two lines',priority:'high',due_time:'10:00'})
  await save()
  assert.deepEqual(await now(),{title:better,description:'the owner wrote this\non two lines',priority:'high',due_on:day(4),due_time:'10:00:00'})
  // The same open form once more. The date goes away with the calendar, because a phone shows no keyboard for it, and the time goes with it.
  await change({priority:'low',description:'one more time\non two lines'})
  await edit.getByRole('button',{name:'Open calendar for due date'}).click()
  await page.getByRole('button',{name:'Clear',exact:true}).click()
  assert.equal(await edit.getByLabel('Due date',{exact:true}).inputValue(),'')
  await save()
  assert.deepEqual(await now(),{title:better,description:'one more time\non two lines',priority:'low',due_on:null,due_time:null})
})

test('a task from somebody else goes to the review, and its text belongs to who gave it',async t=>{
  const name=unique('Send the photos'), id=await add(name,{assignee:person(12)}), page=await signIn(t,12)
  await page.goto(open(id))
  await title(page,name)
  assert.equal(await page.getByRole('button',{name:'Edit task',exact:true}).count(),0)
  await move(page,facts(page),name,'In progress')
  await facts(page).getByText('In progress',{exact:true}).waitFor()
  assert.deepEqual(await moves(page,facts(page),name),['In review','To do'])
  // The request of the button, by hand.
  const {rpc}=await demoApi(12)
  await assert.rejects(rpc('move_task',{tid:id,new_status:'done'}),/42501/)
  await assert.rejects(rpc('change_task',{task:id,change:{title:'Mine now'}}),/42501/)
})

test('somebody who leads only through a CRM team gives, checks and rates the work of the team',async t=>{
  // In company 3, person 9 is a Member. Here they lead a sales team with person 8.
  const boss=await demoApi(1,3), group=(await boss.rpc('crm_settings')).teams[0].name, staff=n=>demoId('person',3,n), list='/w/'+demoId('ws',3)+'/operations/tasks'
  for (const [n,code] of [[9,'team_leader'],[8,'sales_agent']])
    await boss.rpc('crm_update',{expected:(await boss.rpc('crm_settings')).revision,change:{kind:'member',id:staff(n),code,teams:[group]}})
  const name=unique('Call the hotel'), page=await signIn(t,9,{company:3}), form=drawer(page,'Add task')
  const [{display_name:colleague}]=await boss.rows('workspace_members?select=display_name&workspace_id=eq.'+demoId('ws',3)+'&user_id=eq.'+staff(8))
  await page.goto(list)
  await page.getByRole('link',{name:'Team tasks',exact:true}).waitFor()
  await page.getByRole('button',{name:'Add task',exact:true}).first().click()
  await form.getByLabel('Task title').fill(name)
  await form.getByLabel('Assignee',{exact:true}).click()
  assert.equal(await page.getByRole('option',{name:/Unassigned/}).count(),0,'only a Team lead and above leave a task without a person')
  await page.getByRole('option',{name:new RegExp(colleague)}).click()
  await form.getByRole('button',{name:'Add task',exact:true}).click()
  await form.getByText('Task added',{exact:true}).waitFor()
  await page.keyboard.press('Escape')
  const [{id}]=await boss.rows('tasks?select=id&title=eq.'+encodeURIComponent(name)), rep=await demoApi(8,3)
  await rep.rpc('move_task',{tid:id,new_status:'doing'})
  await rep.rpc('move_task',{tid:id,new_status:'review'})
  await page.goto(list+'?q='+encodeURIComponent(name))
  assert.equal(await row(page,name).getByRole('button',{name:/^Delete/}).count(),0)
  await row(page,name).getByRole('button',{name:'Review task for '+name}).click()
  const review=drawer(page,'Review task')
  // The text goes along when the decision changes, and comes back.
  const decide=name=>review.getByRole('group',{name:'Review decision'}).getByRole('button',{name,exact:true}).click()
  await review.getByLabel('Feedback (optional)').fill('The date is missing')
  await decide('Request changes')
  assert.equal(await review.getByLabel('Changes needed').inputValue(),'The date is missing')
  await decide('Approve')
  assert.equal(await review.getByLabel('Feedback (optional)').inputValue(),'The date is missing')
  await review.getByRole('radio',{name:/4/}).check({force:true})
  await review.getByRole('button',{name:'Approve with rating',exact:true}).click()
  await review.getByText('Review saved',{exact:true}).waitFor()
  assert.deepEqual(await boss.rows('tasks?select=status,review_rating&id=eq.'+id),[{status:'approved',review_rating:4}])
  // Saved feedback is not a reason for changes.
  await decide('Request changes')
  assert.equal(await review.getByLabel('Changes needed').inputValue(),'')

  // They set targets for the people below them. Their own target and the one of the team come from above.
  const month=day(0).slice(0,8)+'01', aim=target=>({cmd:{kind:'save',period:'month',on:month,measure:'calls',amount:'7',...target}})
  for (const target of [{owner:staff(9)},{owner:staff(8)},{team:group}]) await boss.rpc('crm_targets',aim(target))
  await page.goto('/w/'+demoId('ws',3)+'/crm/targets?period=month')
  await page.getByText('Your own target comes from your manager, and so does the target of your team.').waitFor()
  assert.deepEqual(await page.getByRole('button',{name:/^Delete target/}).evaluateAll(all=>all.map(one=>one.getAttribute('aria-label'))),['Delete target '+colleague+' Calls'])
  await page.getByRole('combobox',{name:'For',exact:true}).click()
  await page.getByRole('option').first().waitFor()
  assert.deepEqual(await page.getByRole('option').allTextContents(),[colleague])
  await page.keyboard.press('Escape')
  for (const target of [{owner:staff(9)},{team:group}]) await assert.rejects((await demoApi(9,3)).rpc('crm_targets',aim(target)),/42501/)
})

test('a task about a lead starts on the lead, and says "Private lead" to who may not open it',async t=>{
  const [{lead_id:lead,deal_id:deal}]=await owner.rows('tasks?select=lead_id,deal_id&id=eq.'+demoId('work',1,1))
  const {contact:{name:customer},deals}=await owner.rpc('crm_record',{lead,purpose:'read'}), dealName=deals.find(({id})=>id===deal).name
  const name=unique('Prepare the visit'), page=await signIn(t,7), record=page.getByRole('dialog').filter({hasText:customer}), form=drawer(page,'Add task')
  await page.goto(base+'/crm/leads?lead='+lead)
  await record.getByRole('tab',{name:/^Tasks/}).click()
  for (const heading of ['Follow-ups and meetings','Tasks']) await record.getByRole('heading',{name:heading,exact:true}).waitFor()
  await record.getByRole('link',{name:'Send the price list before the visit'}).waitFor()
  await record.getByRole('tab',{name:/^Deals/}).click()
  await record.getByRole('link',{name:'Add task for '+dealName}).click()
  await form.getByText(customer,{exact:true}).waitFor()
  assert.equal(await form.getByLabel('Task title').inputValue(),'','more people read a task than may read its lead')
  await form.getByLabel('Task title').fill(name)
  // To person 9, who is in another sales team and cannot open this lead.
  await form.getByLabel('Assignee',{exact:true}).click()
  const [{display_name:other}]=await owner.rows('workspace_members?select=display_name&workspace_id=eq.'+demoWorkspace+'&user_id=eq.'+person(9))
  await page.getByRole('option',{name:new RegExp(other)}).click()
  await form.getByRole('button',{name:'Add task',exact:true}).click()
  await page.waitForURL(url=>url.pathname.endsWith('/crm/leads') && url.searchParams.get('lead')===lead)
  const made=await saved(name), [{id}]=await owner.rows('tasks?select=id&title=eq.'+encodeURIComponent(name))
  assert.deepEqual([made.lead_id,made.deal_id,made.assignee],[lead,deal,person(9)])

  await page.goto(open(id))
  assert.equal(await facts(page).getByRole('link',{name:customer,exact:true}).getAttribute('href'),base+'/crm/leads?lead='+lead)
  await facts(page).getByText(dealName,{exact:true}).waitFor()
  // Who knows the name reads that others can read the comments.
  await page.getByText(/^Everyone who can open this task reads this\./).waitFor()
  // Person 9 does the work and person 4 is the MD: both read the task, and neither gets the name or a number that belongs to it.
  const find='?q='+encodeURIComponent(name)
  for (const n of [9,4]) {
    const reader=await signIn(t,n)
    await reader.goto(open(id))
    await title(reader,name)
    await facts(reader).getByText('Private lead',{exact:true}).waitFor()
    for (const address of [tasks+find,tasks+find+'&layout=board',open(id)]) {
      const answer=await html(reader,address)
      assert.ok(answer.includes(name) && answer.includes('Private lead'),n+' reads the task at '+address)
      for (const hidden of [customer,dealName+'<',lead,deal]) assert.ok(!answer.includes(hidden),`${n} gets ${hidden} at ${address}`)
    }
  }
  // Without the right to open the lead, the form says so and links nothing.
  const stranger=await signIn(t,9)
  await stranger.goto(tasks+'?create=1&lead='+lead)
  await drawer(stranger,'Add task').getByText(/The task will not be linked to it\.$/).waitFor()
  assert.equal(await drawer(stranger,'Add task').locator('[name=lead_id]').count(),0)
})

test('people talk about a task on the task, with files, and a Viewer only reads',async t=>{
  const name=unique('Print the flyers'), words=unique('The second page\nis missing'), id=await add(name,{assignee:person(12)}), page=await signIn(t,12)
  await page.goto(open(id))
  const comments=page.getByRole('region',{name:'Comments',exact:true}), files=page.getByRole('region',{name:'Files',exact:true}), box=comments.getByLabel('Add a comment')
  await comments.getByText('No comments yet.',{exact:true}).waitFor()
  await box.fill(words)
  await comments.getByRole('button',{name:'Add comment',exact:true}).click()
  await comments.getByRole('listitem').getByText(words).waitFor()
  assert.equal(await box.inputValue(),'')
  assert.ok(await box.evaluate(field=>field===document.activeElement),'the next comment can follow at once')
  await files.locator('input[type=file]').setInputFiles({name:'Flyer.pdf',mimeType:'application/pdf',buffer:Buffer.from('not a pdf at all')})
  await files.getByRole('alert').waitFor()
  await files.locator('input[type=file]').setInputFiles({name:'Flyer.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4\n%%EOF\n')})
  const file=await files.getByRole('link',{name:'Flyer.pdf'}).getAttribute('href'), status=async who=>(await who.request.get(file,{maxRedirects:0})).status()
  assert.equal(await status(page),302)
  // Person 11 is a Viewer in the department of person 12.
  const viewer=await signIn(t,11), panel=viewer.getByRole('region',{name:'Comments',exact:true})
  await viewer.goto(open(id))
  await panel.getByRole('listitem').getByText(words).waitFor()
  assert.equal(await panel.getByRole('textbox').count()+await panel.getByRole('button').count()+await viewer.locator('input[type=file]').count(),0)
  assert.equal(await status(viewer),302)
  // Person 7 leads another department and cannot open the task, so neither its file.
  const stranger=await signIn(t,7)
  await stranger.goto(open(id))
  await title(stranger,'Page unavailable')
  assert.equal(await status(stranger),404)

  // The owner stands above the person of the task and may remove what somebody else wrote.
  const boss=await signIn(t,1), theirs=boss.getByRole('region',{name:'Comments',exact:true})
  await boss.goto(tasks+'?q='+encodeURIComponent(name)+'&sort=title&task='+id)
  await theirs.getByRole('button',{name:/^Remove the comment of /}).click()
  await boss.getByRole('alertdialog').getByRole('button',{name:'Remove comment',exact:true}).click()
  await theirs.getByText('No comments yet.',{exact:true}).waitFor()
  assert.ok(await theirs.getByLabel('Add a comment').evaluate(field=>field===document.activeElement),'the keyboard stays with the comments')

  // Deleting the task leaves its page for the same list, and the file is gone with it.
  await boss.getByRole('button',{name:'Delete '+name}).or(facts(boss).getByRole('button',{name:/^Delete/})).first().click()
  await boss.getByRole('alertdialog').getByText(/Comments and files are deleted too\. Saved time entries are kept\./).waitFor()
  await boss.getByRole('alertdialog').getByRole('button',{name:/^Delete/}).click()
  await boss.waitForURL(url=>url.pathname===tasks && !url.searchParams.has('task') && url.searchParams.get('q')===name && url.searchParams.get('sort')==='title')
  await boss.getByText('Task deleted',{exact:false}).first().waitFor()
  assert.equal(await status(page),404)
})

test('the risk, the time and the page Today speak about the same tasks',async t=>{
  const tag=unique('risk'), late='Late '+tag, soon='Soon '+tag, calm='Calm '+tag
  await Promise.all([add(late,{due_on:day(-2),assignee:person(7)}),add(soon,{due_on:day(1),due_time:'14:30',assignee:person(7)}),add(calm,{due_on:day(20),assignee:person(7)})])
  const page=await signIn(t,7), names=()=>page.getByRole('table',{name:'Task list'}).getByRole('link',{name:new RegExp(tag)}).allInnerTexts()
  await page.goto(tasks+'?mine=1&q='+tag.slice(-8))
  await row(page,late).getByText('Late',{exact:true}).waitFor()
  await row(page,soon).getByText('Due tomorrow, not started',{exact:true}).waitFor()
  await row(page,soon).getByText(/2:30 PM/).waitFor()
  assert.equal(await row(page,calm).getByText(/risk$/).count(),0)
  assert.deepEqual(await names(),[late,soon,calm],'by date')
  await page.getByRole('link',{name:'Risk',exact:true}).click()
  await page.waitForURL(url=>url.searchParams.get('sort')==='-risk')
  await page.getByRole('columnheader',{name:'Risk'}).and(page.locator('[aria-sort=descending]')).waitFor()
  await row(page,late).waitFor()
  assert.deepEqual(await names(),[late,soon,calm],'the highest risk first')

  // A card opens its task.
  await page.goto(tasks+'?mine=1&layout=board&q='+tag.slice(-8))
  await page.getByRole('region',{name:'Task board'}).getByRole('link',{name:soon,exact:true}).click()
  await title(page,soon)

  await page.goto(base+'/crm/today')
  const line=page.getByRole('link',{name:/^\d+ of your tasks (is|are) late or due today$/}), count=Number((await line.innerText()).split(' ')[0])
  assert.ok(count>=1)
  await line.click()
  await page.waitForURL(url=>url.pathname===tasks && url.searchParams.get('mine')==='1' && url.searchParams.get('state')==='open')
  await row(page,late).waitFor()
})

test('the Overview shows late work that nobody has',async t=>{
  // Later than everything else, so it is the first of "Due next". Afterwards it leaves the numbers again.
  const name=unique('Nobody has this'), id=await add(name,{assignee:null,due_on:day(-400)}), page=await signIn(t,1)
  t.after(()=>owner.rpc('move_task',{tid:id,new_status:'cancelled'}))
  await page.goto(base)
  await page.getByRole('region',{name:'Due next',exact:true}).getByRole('link').filter({hasText:name}).getByText('Unassigned',{exact:true}).waitFor()
})

test('the pages of a task fit a phone',async t=>{
  const page=await signIn(t,7,{width:375}), id=demoId('work',1,1)
  for (const [address,ready] of [[tasks,'Tasks'],[open(id),'Send the price list before the visit'],[tasks+'?create=1','Tasks']]) {
    await page.goto(address)
    if (address.includes('create')) await drawer(page,'Add task').getByLabel('Task title').waitFor()
    else await title(page,ready)
    await fits(page,address)
  }
})

test('who may not add or change tasks reads why, and not that somebody else was faster',async t=>{
  const name=unique('Blocked task'), blocked='You are not allowed to do this. Ask an Owner to check your permissions.', page=await signIn(t,12)
  const form=drawer(page,'Add task'), edit=drawer(page,'Edit task'), add=form.getByRole('button',{name:'Add task',exact:true})
  const block=changes=>owner.rpc('save_staff_function_access',{member:person(12),overrides:{},levels:{},changes})
  t.after(()=>block({'tasks.insert':false,'tasks.update':false}))
  await page.goto(tasks)
  await page.getByRole('button',{name:'Add task',exact:true}).first().click()
  await form.getByLabel('Task title').fill(name)
  await block({'tasks.insert':true})
  await add.click()
  await form.getByText(blocked,{exact:true}).waitFor()
  await block({'tasks.insert':false})
  await add.click()
  await form.getByText('Task added',{exact:true}).waitFor()

  const [{id}]=await owner.rows('tasks?select=id&title=eq.'+encodeURIComponent(name))
  await page.goto(open(id))
  await page.getByRole('button',{name:'Edit task',exact:true}).click()
  await edit.getByLabel('Task title').fill(name+' changed')
  await block({'tasks.update':true})
  await edit.getByRole('button',{name:'Save task',exact:true}).click()
  await edit.getByText(blocked,{exact:true}).waitFor()
  assert.equal((await saved(name)).status,'todo','nothing was saved')
})

test('a timer that was paused yesterday goes on in an entry of today, and a corrected note keeps its hours',async t=>{
  const name=unique('Cut the film'), note=unique('First cut'), better=unique('Second cut'), task=await add(name,{},12), me=await demoApi(12), page=await signIn(t,12)
  const hours=()=>me.rows('time_entries?select=state,elapsed_seconds,started_at,ended_at,note&task_id=eq.'+task+'&order=started_at')
  await demoSeed('time_entries',{workspace_id:demoWorkspace,user_id:person(12),task_id:task,note,state:'paused',elapsed_seconds:7200,started_at:new Date(Date.now()-26*3600000).toISOString()})
  await page.goto(base+'/operations/time')
  const timers=page.getByRole('region',{name:'Task timers'}), line=timers.getByRole('listitem').filter({hasText:name})
  await line.getByRole('button',{name:'Resume '+name,exact:true}).click()
  await timers.getByText('Your earlier time is saved. The timer goes on in another entry.',{exact:true}).waitFor()
  await line.getByRole('button',{name:'Pause '+name,exact:true}).waitFor()
  assert.equal(await line.count(),1,'the new entry takes the place of the old one')
  const [first,second]=await hours()
  assert.deepEqual([first.state,first.elapsed_seconds,second.state,second.elapsed_seconds,second.note],['stopped',7200,'running',0,note])

  await page.getByRole('button',{name:'Entry details for '+note,exact:true}).click()
  const form=drawer(page,note)
  await form.getByText('Edit entry',{exact:true}).click()
  await form.getByText(/^This entry ended on /).waitFor()
  await form.getByLabel('Work note').fill(better)
  await form.getByRole('button',{name:'Save corrections',exact:true}).click()
  await page.waitForURL(url=>['saved','overlap'].includes(url.searchParams.get('timeNotice')))
  assert.deepEqual((await hours())[0],{...first,note:better},'only the note changed')
})

test('the time log shows the photo or the first letter beside each name',async t=>{
  const note=unique('Paint the stand'), page=await signIn(t,1), now=Date.now()
  const [{display_name:who}]=await owner.rows('workspace_members?select=display_name&workspace_id=eq.'+demoWorkspace+'&user_id=eq.'+person(12))
  await demoSeed('time_entries',{workspace_id:demoWorkspace,user_id:person(12),note,state:'stopped',elapsed_seconds:600,
    started_at:new Date(now-600000).toISOString(),ended_at:new Date(now).toISOString()})
  await page.goto(base+'/operations/time')
  const line=page.getByRole('table',{name:'Time entries',exact:true}).getByRole('row').filter({hasText:note})
  assert.equal(await line.locator('[data-initial]').getAttribute('data-initial'),who[0].toUpperCase())
})
