// Exercise the browser and actual SQL together without using a hosted account.
import { readdir, readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm'

async function createDesk(wid,actor) {
  const db = new PGlite({extensions:{pgcrypto,pg_trgm}})
  await db.exec(await readFile('tests/sql/bootstrap.sql','utf8'))
  for (const file of (await readdir('supabase/migrations')).filter(f=>f.endsWith('.sql')).sort()) {
    await db.exec('begin;\n'+await readFile('supabase/migrations/'+file,'utf8')+'\ncommit;')
  }
  await db.query("insert into auth.users(id,email,email_confirmed_at) values($1,'admin@roles.test',now())",[actor])
  await db.query("update private.account_approvals set approved_at=now() where user_id=$1",[actor])
  await db.query("insert into public.organizations(id,name) values($1,'Fixture')",[wid])
  await db.query("insert into public.workspaces(id,organization_id,name) values($1,$1,'Demo')",[wid])
  await db.query("insert into public.workspace_members(workspace_id,user_id,role,display_name) values($1,$2,'admin','Test administrator')",[wid,actor])
  await db.query("select set_config('request.jwt.claim.sub',$1,false)",[actor])
  await db.exec('set role authenticated')
  return db
}
const databases=new Map()
export async function crmFixture(name,body,actor) {
  if (!databases.has(body.wid)) databases.set(body.wid,createDesk(body.wid,actor))
  const db = await databases.get(body.wid)
  const args = new Map([
    ['crm_recycle',['cmd']],['crm_meta_status',[]],['crm_ai',['cmd']],
    ['crm_export_leads',['ids']],['crm_report',['filter','download']],['crm_targets',['cmd']],['crm_automation',['cmd']],
    ['crm_social',['cmd']],['crm_wa',['cmd']],['crm_staff_alerts',['cmd']],
    ['crm_intake',['cmd']],['crm_context',[]],['crm_settings',[]],['crm_find',['section','filter','page_index']],['crm_saved',['cmd']],['crm_workflow_options',[]],
    ['crm_record',['lead','purpose']],['crm_file',['cmd']],['crm_phone',['kind','record']],['crm_phone_log',['page_index','page_size']],['crm_change_log',['page_index','page_size']],['crm_command',['token','cmd']],['crm_update',['expected','change']],
  ]).get(name)
  if (!args) throw Error('Unsupported CRM fixture operation')
  const values = [body.wid,...args.map(k=>body[k] ?? (k==='month' ? '' : k==='download' ? false : undefined))]
  const result = await db.query('select public.'+name+'('+values.map((_,i)=>'$'+(i+1)).join(',')+') as data',values)
  return result.rows[0].data
}

// The one CRM table the portal reads directly, under its row rules.
export async function crmLeadNumbers(wid) {
  const db=await databases.get(wid)
  return db ? (await db.query('select id,number from public.crm_lead_records where workspace_id=$1 and deleted_at is null',[wid])).rows : []
}

// Only the fixture server's isolated service session can invoke these three RPCs.
export async function crmWorkerFixture(name,body) {
  const args=new Map([
    ['crm_meta_manage',['wid','actor','cmd']],
    ['crm_channel_bindings',['accounts','verifier']],
    ['crm_social_receive',['wid','kind','acct','payload']],
  ]).get(name)
  if (!args) throw Error('Unsupported CRM worker operation')
  const rows=[]
  for (const [wid,session] of databases) {
    if (body.wid && wid!==body.wid) continue
    const db=await session
    const data=await db.transaction(async tx=>{
      await tx.exec('set local role service_role')
      const result=await tx.query('select public.'+name+'('+args.map((_,i)=>'$'+(i+1)).join(',')+') as data',args.map(k=>body[k]))
      return result.rows[0].data
    })
    if (name!=='crm_channel_bindings') return data
    rows.push(...data)
  }
  return rows
}
