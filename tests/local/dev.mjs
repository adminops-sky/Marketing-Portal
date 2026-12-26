// npm run dev:test: the portal on http://localhost:3226 with invented data and no hosted service.
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'

const password=process.env.PORTAL_LOCAL_PASSWORD || 'local-test-password'
const secret=randomBytes(32).toString('hex')
// Next also reads .env files. Naming their keys here with no value keeps hosted keys out of this process.
const names=readdirSync('.').filter(file=>file.startsWith('.env') && file!=='.env.example')
  .flatMap(file=>[...readFileSync(file,'utf8').matchAll(/^\s*(?:export\s+)?([A-Za-z_]\w*)\s*=/gm)].map(match=>match[1]))
const env={PATH:process.env.PATH,HOME:process.env.HOME,TMPDIR:process.env.TMPDIR,TERM:process.env.TERM,...Object.fromEntries(names.map(name=>[name,''])),
  NEXT_TELEMETRY_DISABLED:'1',NODE_ENV:'development',APP_URL:'http://localhost:3226',PORTAL_LOCAL_PORT:'54338',PORTAL_LOCAL_PASSWORD:password,
  NEXT_PUBLIC_SUPABASE_URL:'http://127.0.0.1:54338',NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:'local-publishable-key',SUPABASE_SERVICE_ROLE_KEY:secret}
const run=(...args)=>{
  const child=spawn(process.execPath,args,{env,stdio:'inherit'})
  child.on('exit',code=>stop(code ?? 0))
  return child
}
const children=[]
let stopping=false
function stop(code) {
  if (stopping) return
  stopping=true
  for (const child of children) child.kill()
  process.exitCode=code
}
for (const event of ['SIGINT','SIGTERM']) process.on(event,()=>stop(0))
children.push(run('tests/local/server.mjs'))
while (!stopping && !await fetch('http://127.0.0.1:54338/health').then(response=>response.ok,()=>false)) await new Promise(done=>setTimeout(done,300))
if (!stopping) {
  children.push(run('node_modules/next/dist/bin/next','dev','-H','127.0.0.1','-p','3226'))
  console.log(`\nOpen http://localhost:3226/login\nEmail: team1.2@portal.example.test (administrator)\nPassword: ${password}\n`)
}
