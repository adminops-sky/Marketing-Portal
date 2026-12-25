// Local Auth double with real PostgREST. Requires the fixture cluster and a fresh, per-run password.
import assert from 'node:assert/strict'
import { spawn, execFileSync } from 'node:child_process'
import { createHmac, randomBytes } from 'node:crypto'
import { createServer, request } from 'node:http'
import { readFileSync } from 'node:fs'
import { parseEnv } from 'node:util'

const {PGDATABASE:db, PGHOST:socket, PGPORT:port, DEMO_PASSWORD:password}=process.env
assert.match(db,/^(portal_demo|baseline)_(minimal|realistic|stress)$/)
assert.match(socket,/^\/[a-zA-Z0-9_/-]+$/)
assert.match(port,/^\d+$/)
assert.ok(password?.length>=24)
const operatorPassword=db==='portal_demo_realistic' && process.argv[2]
  ? parseEnv(readFileSync(process.argv[2],'utf8')).DEMO_PASSWORD : undefined
if (operatorPassword && (operatorPassword.length<8 || operatorPassword.length>128 || operatorPassword===password)) {
  throw new Error('Use a separate local operator password of 8 to 128 characters.')
}
const users=JSON.parse(execFileSync('psql',['-XAt','-v','ON_ERROR_STOP=1','-c',`
  select json_agg(row_to_json(u)) from (
    select a.id,a.email,a.created_at,a.email_confirmed_at,a.raw_user_meta_data user_metadata,s.id session_id,
      a.id=demo.ident('local-admin',0) as local_operator
    from auth.users a join auth.sessions s on s.user_id=a.id
    where ((a.email like '%@portal.example.test' and a.id<>demo.ident('local-admin',0)) or (
        a.id=demo.ident('local-admin',0) and s.id=demo.ident('local-admin-session',0)
        and exists(select from private.platform_administrators where user_id=a.id)
      )) and current_setting('listen_addresses')='' and inet_server_addr() is null
      and exists(select from demo.manifest where seeded_at is not null and root=current_setting('data_directory'))
  ) u`],{encoding:'utf8'}))
assert.equal(users.filter(user=>user.email.endsWith('@portal.example.test')).length,49)
assert.ok(users.length<=50)
const secret=randomBytes(32).toString('hex')
const rest=spawn(process.env.POSTGREST_BIN??'postgrest',[],{stdio:'inherit',env:{
  PATH:process.env.PATH,DYLD_LIBRARY_PATH:execFileSync('pg_config',['--libdir'],{encoding:'utf8'}).trim(),
  PGRST_DB_URI:'postgres://authenticator@/'+db+'?host='+socket+'&port='+port,
  PGRST_SERVER_HOST:'127.0.0.1',PGRST_SERVER_PORT:'55472',PGRST_DB_ANON_ROLE:'anon',PGRST_JWT_SECRET:secret,
}})
const sessions=new Map()
function login({session_id,local_operator,...person}) {
  const user={...person,aud:'authenticated',role:'authenticated',app_metadata:{}}
  const iat=Math.floor(Date.now()/1000)
  const body=[{alg:'HS256',typ:'JWT'},{sub:user.id,email:user.email,role:user.role,aud:user.aud,session_id,iat,
    exp:iat+3600,user_metadata:user.user_metadata}].map(x=>Buffer.from(JSON.stringify(x)).toString('base64url')).join('.')
  const access_token=body+'.'+createHmac('sha256',secret).update(body).digest('base64url')
  sessions.set('Bearer '+access_token,user)
  return {access_token,token_type:'bearer',expires_in:3600,refresh_token:randomBytes(32).toString('hex'),user}
}
const server=createServer(async(req,res)=>{
  const send=(data,status=200)=>res.writeHead(status,{'content-type':'application/json','cache-control':'no-store'}).end(JSON.stringify(data))
  const token=req.headers.authorization
  if(req.url==='/auth/v1/token?grant_type=password' && req.method==='POST'){
    let raw=''
    for await (const chunk of req) {raw+=chunk;if(raw.length>4096)return send({},413)}
    let form
    try {form=JSON.parse(raw)} catch {return send({},400)}
    const user=users.find(x=>x.email===form.email)
    const expected=user?.local_operator && operatorPassword ? operatorPassword : password
    return user && form.password===expected ? send(login(user)) : send({},401)
  }
  if(req.url==='/auth/v1/logout' || req.url.startsWith('/auth/v1/logout?')){sessions.delete(token);return send({})}
  if(!sessions.has(token))return send({},401)
  if(req.url==='/auth/v1/user')return send(sessions.get(token))
  if(!req.url.startsWith('/rest/v1/'))return send({},404)
  const upstream=request({hostname:'127.0.0.1',port:55472,method:req.method,path:req.url.slice(8),headers:req.headers},r=>{
    if(r.statusCode>=400)console.warn(req.url.split('?')[0],r.statusCode)
    res.writeHead(r.statusCode,r.headers)
    r.pipe(res)
  })
  upstream.on('error',()=>send({},502))
  req.pipe(upstream)
})
server.listen(54328,'127.0.0.1')
rest.on('exit',code=>{server.close();process.exitCode=code??0})
process.on('exit',()=>rest.kill())
for(const event of ['SIGINT','SIGTERM'])process.on(event,()=>{server.close();rest.kill()})
