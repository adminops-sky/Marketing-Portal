// Run against a fresh clone. Never mutate the seed database or send real mail.
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'

const { PGHOST, PGPORT, PGUSER, PATH } = process.env
assert.match(PGHOST ?? '', /^\/[^,]+$/)
assert.match(PGPORT ?? '', /^\d+$/)
const env = { PGHOST, PGPORT, PGUSER, PATH }
const template = process.argv[2] ?? 'portal_demo_realistic'
assert.match(template, /^portal_demo_(realistic|native\d*)$/)
const db = 'portal_race_' + randomUUID().replaceAll('-', '')
const options = { env, timeout: 30000, encoding: 'utf8' }
const args = ['-XqAt', '-v', 'ON_ERROR_STOP=1', '-v', 'VERBOSITY=verbose', '-d']
function sql(input, name = db) {
  return execFileSync('psql', [...args, name], { ...options, input }).trim()
}
assert.equal(sql(`select current_setting('listen_addresses')='' and inet_server_addr() is null
  and exists (select from demo.manifest where profile='realistic'
    and seeded_at is not null and root=current_setting('data_directory'))`, template), 't')

// Keep session A open after the mutation. Release it only after PostgreSQL
// confirms B is waiting on A, or after B finishes non-blocking SKIP LOCKED.
function session(name) {
  const child = spawn('psql', [...args, db], { env: { ...env, PGAPPNAME: name }, timeout: 30000 })
  let output = '', error = ''
  child.stderr.on('data', data => { error += data })
  child.stdout.on('data', data => { output += data })
  child.stdin.write("begin; set local statement_timeout='15s'; set local idle_in_transaction_session_timeout='20s';\n")
  const done = new Promise((resolve, reject) => {
    child.on('error', reject)
    child.on('close', code => resolve({ code, output: output.trim(), error }))
  })
  return { input: child.stdin, done, ready: () => output.endsWith('READY\n'), exited: () => child.exitCode != null }
}

async function until(condition, session) {
  const deadline = Date.now() + 10000
  while (!condition()) {
    if (session.exited()) throw Error((await session.done).error || 'Expected lock wait was missing')
    assert.ok(Date.now() < deadline, 'Timed out waiting for session barrier')
    await wait(20)
  }
}

async function overlap(first, second, { skip = false, rollback = false, errorCode } = {}) {
  const a = session('race-a')
  let b
  try {
    a.input.write(first + ';\n\\echo READY\n')
    await until(a.ready, a)
    b = session('race-b')
    b.input.end(second + ';\ncommit;\n')
    if (skip) await b.done
    else await until(() => sql(`select exists(
      select from pg_stat_activity a, pg_stat_activity b where a.datname=current_database()
        and b.datname=a.datname and a.application_name='race-a' and b.application_name='race-b'
        and a.pid=any(pg_blocking_pids(b.pid)))`) === 't', b)
    a.input.end(rollback ? 'rollback;\n' : 'commit;\n')
    const [left, right] = await Promise.all([a.done, b.done])
    assert.equal(left.code, 0, left.error)
    assert.equal(right.code, errorCode ? 3 : 0, right.error)
    if (errorCode) assert.ok(right.error.includes(errorCode + ':'), right.error)
    return [left.output.replace(/READY$/, '').trim(), right.output]
  } finally {
    if (!a.input.writableEnded) a.input.end('rollback;\n')
    await Promise.all([a.done, b?.done])
  }
}

execFileSync('createdb', ['-T', template, db], options)
try {
  await checks()
} finally {
  // Only the unique database created by this run, after the template check.
  execFileSync('dropdb', [db], options)
}

async function checks() {
  const [wid, owner, member, analyst, platform, task, review] = sql(
    "select demo.ident('ws',1),demo.ident('person',1,1),demo.ident('person',1,9),demo.ident('person',1,8),demo.ident('platform',0),demo.ident('task',1,2),demo.ident('task',1,3)"
  ).split('|').map(value => "'" + value + "'")
  const as = user => 'set local role authenticated; set local request.jwt.claim.sub=' + user + '; '
  const worker = 'set local role service_role; '
  const rpc = statement => sql('begin; ' + statement + '; commit;')
  const event = sql(`insert into private.portal_notification_events(workspace_id,area,action)
    values(${wid},'staff','updated') returning id`)
  assert.match(event,/^\d+$/)
  const mark = as(owner) + `select public.set_portal_notification_state(${event},null,true)`
  await overlap(mark,mark)
  const markers = `select count(*),bool_and(user_id=${owner})
    from private.portal_notification_reads where event_id=${event}`
  assert.equal(sql(markers),'1|t')
  assert.equal(sql(`select count(*) from private.portal_notification_recipients
    where event_id=${event} and user_id=${platform}`),'1')
  rpc(as(platform) + `select public.set_portal_notification_state(${event},null,false)`)
  assert.equal(sql(markers),'1|t')
  console.log('PASS two tabs marking read create one marker and leave another recipient independent')

  const taskWhere = ` where workspace_id=${wid} and id=${review}`
  const reassign = as(owner) + `select public.assign_workspace_task(${wid},${review},${member})`
  const approve = as(owner) + `select public.review_workspace_task(${wid},${review},${analyst},5,'Reviewed',false)`
  await overlap(reassign, approve, { rollback: true })
  assert.equal(sql('select status,review_rating from public.tasks' + taskWhere), 'approved|5')
  console.log('PASS rolled-back reassignment preserves original reviewer input')
  await overlap(reassign, approve, { errorCode: 'PT409' })
  assert.equal(sql('select assignee,review_rating from public.tasks' + taskWhere), member.slice(1,-1) + '|')
  console.log('PASS stale review rejected after concurrent reassignment')

  const start = as(member) + `select public.change_live_timer(${wid},'start',null,${task},'','task',null)->>'id'`
  const [timer, repeated] = await overlap(start, start)
  assert.match(timer, /^[0-9a-f-]{36}$/)
  assert.equal(timer, repeated)
  const logs = ' from public.time_entries where user_id=' + member + ' and task_id=' + task
  assert.equal(sql("select count(*)" + logs + " and state='running'"), '1')
  console.log('PASS simultaneous starts reuse one live timer')
  const stop = as(member) + `select public.change_live_timer(${wid},'stop','${timer}',null,'','task',null) is null`
  const [stopped] = await overlap(stop, stop, { errorCode: 'PT409' })
  assert.equal(stopped, 't')
  assert.equal(sql('select count(*)' + logs + " and state='stopped' and ended_at is not null and id='" + timer + "'"), '1')
  console.log('PASS simultaneous stops reject stale timer state')

  const revoke = `select pg_advisory_xact_lock(hashtextextended(${member}::text,5));
    insert into private.workspace_feature_overrides(workspace_id,user_id,settings,updated_by)
    values(${wid},${member},'{"time":false}',${owner})
    on conflict(workspace_id,user_id) do update set settings=excluded.settings`
  await overlap(revoke, start, { errorCode: '42501' })
  assert.equal(sql('select count(*)' + logs + " and state='running'"), '0')
  console.log('PASS permission revoked while waiting prevents timer restart')

  const issue = (email, send = true) => as(owner) + `select public.issue_staff_invitation(${wid},'${email}','member','DG','Demo Staff','',null,${send})`
  const mail = 'race@portal.example.test'
  const [code] = await overlap(issue(mail), issue(mail.toUpperCase()), { errorCode: 'PT429' })
  assert.match(code, /^[a-f0-9]{64}$/)
  const invites = ` from private.workspace_invites where workspace_id=${wid} and email='${mail}'`
  assert.equal(sql('select count(*)' + invites), '1')
  console.log('PASS duplicate email submission produces one invitation')

  const enqueue = as(owner) + `select public.enqueue_staff_invitation_delivery(${wid},'${code}',repeat('Z',123))`
  assert.equal(rpc(enqueue), 't')
  // Other seed deliveries are unrelated to this worker probe.
  sql(`update private.staff_invitation_deliveries set due_at=now()+interval '2 days'
    where due_at is not null and invitation_id<>(select invitation_id${invites})`)
  const claim = worker + 'select id,lease,attempts from public.claim_staff_invitation_deliveries()'
  const [job, skipped] = await overlap(claim, claim, { skip: true })
  assert.equal(skipped, '')
  const [id, lease, attempt] = job.split('|')
  assert.equal(attempt, '1')
  assert.equal(rpc(claim), '')
  console.log('PASS second worker skips locked delivery and respects active lease')
  const expire = () => sql(`update private.staff_invitation_deliveries set due_at=now()-interval '1 second' where id='${id}'`)
  const complete = (token, result, delay = 'null') => worker +
    `select public.complete_staff_invitation_delivery('${id}','${token}','${result}',${delay})`
  expire()
  const [claimed, lease2, attempts] = rpc(claim).split('|')
  assert.equal(claimed, id)
  assert.notEqual(lease2, lease)
  assert.equal(attempts, '2')
  assert.equal(rpc(complete(lease, 'accepted')), 'f')
  assert.equal(rpc(complete(lease2, 'rate_limited', 120)), 't')
  assert.equal(rpc(claim), '')
  console.log('PASS expired lease is reclaimed, stale completion rejected and rate-limit delay observed')
  expire()
  const [retry, lease3, count] = rpc(claim).split('|')
  assert.equal(retry, id)
  assert.equal(count, '3')
  const accept = complete(lease3, 'accepted')
  assert.deepEqual(await overlap(accept, accept), ['t', 'f'])
  assert.equal(sql(`select status, lease is null, sealed_code is null, due_at is null
    from private.staff_invitation_deliveries where id='${id}'`), 'accepted|t|t|t')
  console.log('PASS competing settlements commit once and clear sealed delivery')

  const manage = (target, op) => {
    const expiry = sql(`select expires_at from private.workspace_invites where invitation_id='${target}'`)
    return as(platform) + `select public.manage_pending_invitation(${wid},'${target}','${expiry}','${op}')`
  }
  const target = sql("select demo.ident('invite',1,1)")
  const [rotated] = await overlap(manage(target, 'resend'), manage(target, 'cancel'), { errorCode: 'PT409' })
  assert.match(rotated, /^[a-f0-9]{64}$/)
  assert.equal(sql(`select cancelled_at is null and digest=sha256(convert_to('${rotated}','UTF8'))
    from private.workspace_invites where invitation_id='${target}'`), 't')
  console.log('PASS racing cancellation cannot consume a renewed invitation')

  // Enroll existing verified users from a second workspace without changing
  // their existing memberships. These accounts exist only in this clone.
  function verified(n) {
    const actor = sql(`select demo.ident('person',2,${n})`)
    const token = rpc(issue(`team2.${n}@portal.example.test`, false))
    const invite = sql(`select invitation_id from private.workspace_invites where digest=sha256(convert_to('${token}','UTF8'))`)
    return {
      accept: (value = token) => as(`'${actor}'`) + `select public.redeem_workspace_invite('${value}')`,
      manage: action => manage(invite, action),
      memberships: () => sql(`select count(*) filter (where workspace_id=${wid} and role='member'),
        count(*) filter (where workspace_id=demo.ident('ws',2)) from public.workspace_members where user_id='${actor}'`),
    }
  }
  const first = verified(9)
  const [fresh] = await overlap(first.manage('resend'), first.accept(), { errorCode: '42501' })
  assert.equal(first.memberships(), '0|1')
  const [joined] = await overlap(first.accept(fresh), first.manage('cancel'), { errorCode: 'PT410' })
  assert.equal(joined, wid.slice(1,-1))
  assert.equal(first.memberships(), '1|1')
  console.log('PASS rotated link blocks stale acceptance, fresh acceptance survives a concurrent deletion')

  const second = verified(10)
  await overlap(second.manage('cancel'), second.accept(), { errorCode: '42501' })
  assert.equal(second.memberships(), '0|1')
  console.log('PASS prior cancellation prevents concurrent acceptance without removing unrelated access')
  const third = verified(12)
  await overlap(third.accept(), third.accept(), { errorCode: '42501' })
  assert.equal(third.memberships(), '1|1')
  console.log('PASS concurrent redemption produces a single new membership')

  const viewer = as(owner) + `select public.update_staff_access(${wid},${analyst},'viewer',null)`
  const give = as(platform) + `insert into public.tasks(workspace_id,title,created_by,assignee) values(${wid},'Race task',${platform},${analyst})`
  await overlap(viewer, give, { errorCode: '23514' })
  assert.equal(sql(`select count(*) from public.tasks where workspace_id=${wid} and title='Race task'`), '0')
  console.log('PASS a new task waits for a role change and is refused for the new Viewer')
}
