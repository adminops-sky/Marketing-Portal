// npm run dev:test: the portal on http://localhost:3226 with invented data and no hosted service.
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { readFileSync, readdirSync, watch } from 'node:fs'
import { storageEnv } from './storage.mjs'

const password=process.env.PORTAL_LOCAL_PASSWORD || 'local-test-password'
const secret=randomBytes(32).toString('hex')
// Next also reads .env files. Naming their keys here with no value keeps hosted keys out of this process.
const names=readdirSync('.').filter(file=>file.startsWith('.env') && file!=='.env.example')
  .flatMap(file=>[...readFileSync(file,'utf8').matchAll(/^\s*(?:export\s+)?([A-Za-z_]\w*)\s*=/gm)].map(match=>match[1]))
const env={PATH:process.env.PATH,HOME:process.env.HOME,TMPDIR:process.env.TMPDIR,TERM:process.env.TERM,...Object.fromEntries(names.map(name=>[name,''])),
  // The two data providers answer from providers.mjs. A file address, because the path of the project can hold a space.
  NODE_OPTIONS:'--import='+new URL('providers.mjs',import.meta.url),NEXT_TELEMETRY_DISABLED:'1',NODE_ENV:'development',APP_URL:'http://localhost:3226',PORTAL_LOCAL_PORT:'54338',PORTAL_LOCAL_PASSWORD:password,
  NEXT_PUBLIC_SUPABASE_URL:'http://127.0.0.1:54338',NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:'local-publishable-key',SUPABASE_SERVICE_ROLE_KEY:secret,...storageEnv(54338)}
const run=(...args)=>spawn(process.execPath,args,{env,stdio:'inherit'})
let stopping=false, web, data, timer
function stop(code) {
  if (stopping) return
  stopping=true
  data?.kill()
  web?.kill()
  process.exitCode=code
}
function load() {
  if (stopping) return
  const child=data=run('tests/local/server.mjs')
  child.on('exit',code=>{
    if (stopping || child!==data) return
    // A half-written migration must not close the website.
    if (web) console.log('\nThe test data did not load. Fix the file named above and save it to try again.\n')
    else stop(code ?? 0)
  })
}
for (const event of ['SIGINT','SIGTERM']) process.on(event,()=>stop(0))
load()
while (!stopping && !await fetch('http://127.0.0.1:54338/health').then(response=>response.ok,()=>false)) await new Promise(done=>setTimeout(done,300))
if (!stopping) {
  web=run('node_modules/next/dist/bin/next','dev','-H','127.0.0.1','-p','3226')
  web.on('exit',code=>stop(code ?? 0))
  console.log(`\nOpen http://localhost:3226/login\nEmail: team1.2@portal.example.test (administrator)\nPassword: ${password}\n`)
}

// The data server reads its files once, when it starts. Without this, new code would ask an old database and its pages would fail.
function reload() {
  if (stopping || !data) return
  console.log('\nThe database files changed. Loading the test data again.\n')
  const old=data
  data=undefined
  if (old.exitCode===null && old.signalCode===null) old.once('exit',load).kill()
  else load()
}
// Watch folders only: on macOS a watched file also reports that it was read, and every load reads demo.sql.
for (const [path,only] of [['supabase/migrations'],['tests/seed'],['tests/local','demo.sql']])
  watch(path,{persistent:false},(_,file)=>{ if (only && file!==only) return; clearTimeout(timer); timer=setTimeout(reload,1000) })
